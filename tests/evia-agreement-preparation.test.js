import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { createEviaPreparationRouter } from '../src/api/evia/prepareAgreementRouter.js';
import { verifyEviaCallbackToken } from '../src/api/evia/webhook.js';
import { prepareRentalAgreementSignatories } from '../src/utils/rentalAgreementSignatories.js';

const agreementId = '11111111-1111-4111-8111-111111111111';
const tenantId = 'workspace-a';
const signatories = [
  { name: 'Owner', email: 'owner@example.test', identifier: 'landlord', textMarker: 'Signed by owner:' },
  { name: 'Tenant', email: 'tenant@example.test', identifier: 'tenant', textMarker: 'Signature of renter:' }
];
const documentUrl = '/storage/documents/test.pdf';
const saved = { status: 'review', documenturl: documentUrl, signatories_status: prepareRentalAgreementSignatories(signatories).pending };

async function fixture(t, stampReply = () => Response.json({ requestId: 'test-request', stampsCount: 1 })) {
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
    loadAgreement: async (id, workspace) => id === agreementId && workspace === tenantId ? saved : null,
    env: { NODE_ENV: 'production', PUBLIC_APP_URL: 'https://quixo.example.test', EVIA_WEBHOOK_HMAC_SECRET: 'test-only' },
    fetchImpl: async (url, init) => {
      const target = new URL(url);
      assert.equal(target.origin, 'https://evia.enadocapp.com');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer delegated-fixture');
      assert.equal(init.headers['x-tenant-id'], undefined);
      calls.push({ path: target.pathname, body: JSON.parse(init.body) });
      if (target.pathname.endsWith('/requests')) {return Response.json({ requestId: 'test-request' });}
      if (target.pathname.endsWith('/signatories')) {return Response.json({ signatoryId: 'test-signer-' + calls.length });}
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
    body: JSON.stringify({ documentToken: 'fixture-document', documentUrl, signatories, ...body })
  });
  return { calls, post };
}

test('same-origin preparation confirms both chosen fields on a new request, without dispatching', async t => {
  const { calls, post } = await fixture(t);
  const response = await post({ requestId: 'existing', callbackUrl: 'https://example.invalid', url: 'https://example.invalid' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { requestId: 'test-request' });
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.filter(call => call.path.endsWith('/stamps')).map(call => call.body.Identifier), signatories.map(s => s.textMarker));
  const callback = new URL(calls[0].body.CallbackUrl);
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
  assert.equal(calls.length, 3);
  assert.ok(calls.at(-1).path.endsWith('/stamps'));
});

test('foreign workspace, unauthorized role, signed-out session and changed document or roster cannot prepare fields', async t => {
  const { calls, post } = await fixture(t);
  assert.equal((await post({}, { 'x-tenant-id': 'another-workspace' })).status, 404);
  assert.equal((await post({}, { 'x-test-role': 'rentee' })).status, 403);
  assert.equal((await post({}, { Authorization: '' })).status, 401);
  assert.equal((await post({ documentUrl: 'different.pdf' })).status, 409);
  const changed = signatories.map(s => ({ ...s, name: 'different' }));
  assert.equal((await post({ signatories: changed })).status, 409);
  assert.equal(calls.length, 0);
});
