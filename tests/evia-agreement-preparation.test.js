import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { createEviaPreparationRouter } from '../src/api/evia/prepareAgreementRouter.js';
import { verifyEviaCallbackToken } from '../src/api/evia/webhook.js';
import { prepareRentalAgreementSignatories } from '../src/utils/rentalAgreementSignatories.js';

const agreementId = '11111111-1111-4111-8111-111111111111';
const tenantId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const signatories = [
  { name: 'Owner', email: 'owner@example.test', identifier: 'landlord', textMarker: 'Signed by owner:' },
  { name: 'Tenant', email: 'tenant@example.test', identifier: 'tenant', textMarker: 'Signature of renter:' }
];
const path = 'tenants/' + tenantId + '/agreements/' + agreementId + '/final_agreement_123.pdf';
const documentUrl = 'https://quixo.example.test/storage/files/' + path;
const pdf = Buffer.from('%PDF-1.7\nreviewed test bytes');
const saved = { status: 'review', documenturl: documentUrl, signatories_status: prepareRentalAgreementSignatories(signatories).pending };

async function fixture(t, stampReply = () => Response.json({ requestId: 'test-request', stampsCount: 1 }),
  { record = saved, bytes = pdf, upload, repeatSigner = false } = {}) {
  const reads = [];
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use('/api/evia', createEviaPreparationRouter({
    requireApiSession: (req, res, next) => req.get('Authorization') === 'Bearer quixo-fixture' ? next() : res.sendStatus(401),
    resolveTenantContext: (req, _res, next) => {
      req.tenantId = req.get('x-tenant-id');
      req.user = { id: 'test-user' };
      req.membership = { role: req.get('x-test-role') || 'admin', status: 'active', tenant_id: req.tenantId };
      next();
    },
    loadAgreement: async (id, workspace) => id === agreementId && workspace === tenantId ? record : null,
    readPdf: async key => {reads.push(key); return { body: bytes };},
    env: { NODE_ENV: 'production', PUBLIC_APP_URL: 'https://quixo.example.test', EVIA_WEBHOOK_HMAC_SECRET: 'test-only' },
    fetchImpl: async (url, init) => {
      const target = new URL(url);
      assert.equal(target.origin, 'https://evia.enadocapp.com');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer delegated-fixture');
      assert.equal(init.headers['x-tenant-id'], undefined);
      if (target.pathname.endsWith('/document')) {
        assert.equal(target.pathname, '/_apis/sign/thumbs/api/v2/requests/document');
        assert.deepEqual([...init.body.keys()], ['File']);
        assert.equal(init.headers['Content-Type'], undefined);
        const file = init.body.get('File');
        assert.equal(file.type, 'application/pdf');
        calls.push({ path: target.pathname, body: Buffer.from(await file.arrayBuffer()) });
        return upload ? upload() : Response.json({ DocumentToken: 'server-document' });
      }
      calls.push({ path: target.pathname, body: JSON.parse(init.body) });
      if (target.pathname.endsWith('/requests')) {return Response.json({ requestId: 'test-request' });}
      if (target.pathname.endsWith('/signatories')) {return Response.json({ signatoryId: 'test-signer-' + (repeatSigner ? 1 : calls.length) });}
      if (target.pathname.endsWith('/stamps')) {return stampReply();}
      throw new Error('Unexpected provider operation');
    }
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/evia/agreements/' + agreementId + '/prepare-signatures';
  const post = (body = {}, headers = {}) => fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer quixo-fixture',
      'X-Evia-Access-Token': 'delegated-fixture', 'x-tenant-id': tenantId, ...headers },
    body: JSON.stringify({ documentUrl: record.documenturl, signatories, ...body })
  });
  return { calls, reads, post };
}

test('same-origin preparation confirms both chosen fields on a new request, without dispatching', async t => {
  const { calls, reads, post } = await fixture(t);
  const response = await post({ documentToken: 'spoofed', requestId: 'existing', callbackUrl: 'https://example.invalid', url: 'https://example.invalid' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { requestId: 'test-request' });
  assert.equal(calls.length, 6);
  assert.deepEqual(reads, [path]);
  assert.deepEqual(calls[0].body, pdf);
  assert.deepEqual(calls[1].body.Documents, ['server-document']);
  assert.deepEqual(calls.filter(call => call.path.endsWith('/stamps')).map(call => call.body.Identifier), signatories.map(s => s.textMarker));
  const callback = new URL(calls[1].body.CallbackUrl);
  assert.equal(callback.origin, 'https://quixo.example.test');
  const claims = verifyEviaCallbackToken({ token: callback.searchParams.get('callback_token'), secret: 'test-only' });
  assert.equal(claims.ok, true);
  assert.equal(claims.agreementId, agreementId);
  assert.equal(claims.tenantId, tenantId);
});

test('provider 504 without CORS headers becomes readable JSON, identifying the unconfirmed first field and its request', async t => {
  const { calls, post } = await fixture(t, () => new Response('<html>private gateway diagnostic</html>', { status: 504 }));
  const response = await post();
  assert.equal(response.status, 504);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const error = await response.json();
  assert.equal(error.requestId, 'test-request');
  assert.equal(error.providerStatus, 504);
  assert.match(error.error, /signature field 1.*504.*No invitations were sent/);
  assert.doesNotMatch(JSON.stringify(error), /private gateway|fixture-document|delegated-fixture/);
  assert.equal(calls.length, 4);
  assert.ok(calls.at(-1).path.endsWith('/stamps'));
});

test('foreign workspace, unauthorized role, signed-out session and changed document or roster cannot prepare fields', async t => {
  const { calls, reads, post } = await fixture(t);
  assert.equal((await post({}, { 'x-tenant-id': 'another-workspace' })).status, 404);
  assert.equal((await post({}, { 'x-test-role': 'rentee' })).status, 403);
  assert.equal((await post({}, { Authorization: '' })).status, 401);
  assert.equal((await post({ documentUrl: 'different.pdf' })).status, 409);
  const changed = signatories.map(s => ({ ...s, name: 'different' }));
  assert.equal((await post({ signatories: changed })).status, 409);
  const reused = [signatories[0], { ...signatories[1], textMarker: signatories[0].textMarker }];
  assert.equal((await post({ signatories: reused })).status, 400);
  assert.equal(reads.length, 0);
  assert.equal(calls.length, 0);
});

test('untrusted saved paths never read another PDF or contact Evia', async t => {
  for (const url of [documentUrl.replace(tenantId, agreementId), documentUrl.replace(agreementId, tenantId),
    documentUrl.replace('quixo.example.test', 'other.invalid'), documentUrl.replace('final_', '../final_'),
    documentUrl.replace('final_', '%2fabc/final_'), documentUrl.replace('final_agreement_123.pdf', 'signed/audit_trail.pdf')]) {
    const { reads, calls, post } = await fixture(t, undefined, { record: { ...saved, documenturl: url } });
    assert.equal((await post({ documentToken: 'untrusted' })).status, 409);
    assert.equal(reads.length + calls.length, 0);
  }
});

test('relative paths use the exact storage key and non-PDF bytes stop before upload', async t => {
  const { reads, calls, post } = await fixture(t, undefined, {
    record: { ...saved, documenturl: '/storage/files/' + path }, bytes: Buffer.from('<html>error</html>')
  });
  assert.equal((await post()).status, 409);
  assert.deepEqual(reads, [path]);
  assert.equal(calls.length, 0);
});

test('a linked template requires its uploaded token and cannot initiate a server-side URL fetch', async t => {
  const link = 'https://example.test/linked.pdf';
  const { reads, calls, post } = await fixture(t, undefined, { record: { ...saved, documenturl: link, processedcontent: link } });
  assert.equal((await post()).status, 400);
  assert.equal((await post({ documentToken: 'linked' })).status, 200);
  assert.deepEqual(reads, []);
  assert.deepEqual(calls[0].body.Documents, ['linked']);
});

test('a failed upload or an unrelated GUID never opens a provider draft', async t => {
  for (const upload of [() => Response.json({ trace: agreementId }), () => new Response(agreementId),
    () => Response.json({ documentToken: '   ' }), () => Response.json({ error: 'private' }, { status: 504 })]) {
    const { calls, post } = await fixture(t, undefined, { upload });
    const response = await post();
    assert.ok([502, 504].includes(response.status));
    assert.match((await response.json()).error, /upload.*No invitations/);
    assert.equal(calls.length, 1);
  }
});

test('a repeated signatory ID cannot authorize a second stamp or a send', async t => {
  const { calls, post } = await fixture(t, undefined, { repeatSigner: true });
  assert.equal((await post()).status, 502);
  assert.equal(calls.filter(c => c.path.endsWith('/stamps')).length, 1);
  assert.ok(calls.at(-1).path.endsWith('/signatories'));
});

test('a review with unanswered template fields stops before reading the PDF or reaching Evia', async t => {
  const record = { ...saved, processedcontent: '<p><mark data-agreement-missing="true">[Enter landlord name]</mark></p>' };
  const { calls, reads, post } = await fixture(t, undefined, { record });
  const response = await post();
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /missing agreement details/);
  assert.deepEqual(reads, []);
  assert.deepEqual(calls, []);
});

test('a rehearsal stops before PDF access or an Evia request even with a valid roster', async t => {
  const { calls, reads, post } = await fixture(t, undefined, { record: { ...saved, lease_rehearsal: true } });
  const response = await post({ lease_rehearsal: false });
  assert.equal(response.status, 409);
  assert.deepEqual(reads, []);
  assert.deepEqual(calls, []);
});
