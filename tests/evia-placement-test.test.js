import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createPlacementTestRouter } from '../src/api/evia/placementTestRouter.js';

const requestId = 'aaaaaaaa-1111-2222-3333-444444444444';
const signers = ['bbbbbbbb-1111-2222-3333-444444444444', 'cccccccc-1111-2222-3333-444444444444'];
const ok = () => Response.json({ requestId, stampsCount: 1 });
const confirmation = { confirm: 'placement-only' };

async function setup(t, { firstStamp = ok, upload, storageError, duplicateSigner } = {}) {
  const calls = [];
  let saved, signerIndex = 0, stampIndex = 0;
  const store = {
    read: () => saved ?? { state: 'ready' },
    write: (report, claim) => {
      if (storageError) {throw new Error('storage unavailable');}
      if (claim && saved) {throw Object.assign(new Error('already claimed'), { status: 412 });}
      saved = structuredClone(report);
    }
  };
  const app = express();
  app.use(express.json());
  app.use('/test', createPlacementTestRouter({
    resolveUser: (req, res, next) => {
      if (!req.get('Authorization')) {return res.sendStatus(401);}
      req.user = { role: req.get('Authorization') };
      next();
    },
    checkAdmin: user => user.role === 'platform', getStore: () => store,
    fetchImpl: async (url, init) => {
      calls.push({ url, ...init });
      if (url.endsWith('/document')) {return upload ? upload() : Response.json({ documentToken: 'upload-secret' });}
      if (url.endsWith('?type=0')) {return Response.json({ RequestId: requestId });}
      if (url.endsWith('/signatories')) {return Response.json({ SignatoryId: signers[duplicateSigner ? 0 : signerIndex++] });}
      if (url.endsWith('/stamps')) {return stampIndex++ === 0 ? firstStamp() : ok();}
      throw new Error('Unexpected provider call');
    }
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const path = 'http://127.0.0.1:' + server.address().port + '/test';
  const post = (body = confirmation, user = 'platform', token = 'test-access', query = '') => fetch(path + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: user, 'X-Evia-Access-Token': token },
    body: JSON.stringify(body)
  });
  return { calls, post, read: (user = 'platform') => fetch(path, { headers: { Authorization: user } }) };
}

test('the mounted test requires a session and platform authority and rejects caller-controlled inputs', async t => {
  const source = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(source.includes("app.use('/api/evia/admin/placement-test', requireApiSession, createPlacementTestRouter())"));
  const { calls, post, read } = await setup(t);
  assert.equal((await post(confirmation, '')).status, 401);
  assert.equal((await read('tenant-admin')).status, 403);
  assert.equal((await post(confirmation, 'tenant-admin')).status, 403);
  assert.equal((await post(confirmation, 'platform', '')).status, 400);
  assert.equal((await post({})).status, 400);
  for (const key of ['documentToken', 'requestId', 'agreementId', 'signatories', 'callbackUrl', 'send']) {
    assert.equal((await post({ ...confirmation, [key]: 'forbidden' })).status, 400);
  }
  assert.equal((await post(confirmation, 'platform', 'test', '?requestId=other')).status, 400);
  assert.deepEqual(await (await read()).json(), { state: 'ready' });
  assert.equal(calls.length, 0);
});

test('concurrent clicks and reloads use a single V2 draft, two test markers and no dispatch or callback', async t => {
  const { calls, post, read } = await setup(t);
  const replies = await Promise.all([post(), post()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  const report = await replies.find(r => r.ok).json();
  assert.equal(report.state, 'passed');
  assert.equal(report.requestId, requestId);
  const saved = await read();
  assert.equal(saved.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await saved.json(), report);
  assert.doesNotMatch(JSON.stringify(report), /upload-secret|test-access|@example|bbbbbbbb/);
  assert.equal((await post()).status, 409);
  const root = 'https://evia.enadocapp.com/_apis/sign';
  const drafts = root + '/api/v2/requests';
  const recipients = drafts + '/' + requestId + '/signatories';
  assert.deepEqual(calls.map(c => c.url), [root + '/thumbs/api/v2/requests/document', drafts + '?type=0',
    recipients, recipients + '/' + signers[0] + '/stamps', recipients, recipients + '/' + signers[1] + '/stamps']);
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.redirect, 'error');
    assert.equal(call.headers.Authorization, 'Bearer test-access');
  }
  assert.deepEqual([...calls[0].body.keys()], ['File']);
  const file = calls[0].body.get('File');
  assert.equal(file.type, 'application/pdf');
  const pdf = await file.text();
  assert.match(pdf, /^%PDF-/);
  const create = JSON.parse(calls[1].body);
  assert.deepEqual(create.Documents, ['upload-secret']);
  assert.match(create.Title, /TEST ONLY/);
  assert.equal(create.CallbackUrl, undefined);
  for (const i of [0, 1]) {
    const signer = JSON.parse(calls[2 + i * 2].body);
    assert.match(signer.Email, /^quixo-placement-(one|two)@example\.com$/);
    const marker = 'signature' + (i + 1);
    assert.equal(pdf.split(marker).length, 2);
    assert.deepEqual(JSON.parse(calls[3 + i * 2].body), { Identifier: marker, Type: 'signature' });
    assert.deepEqual(report.fields[i].placement, { state: 'confirmed', http: 200, count: 1 });
  }
});

test('a 504 on field one keeps its own status and checks field two without retrying the first', async t => {
  const { post, calls, read } = await setup(t, { firstStamp: () => new Response('private diagnostic', { status: 504 }) });
  const result = await (await post()).json();
  assert.equal(result.state, 'incomplete');
  assert.deepEqual(result.fields[0].placement, { state: 'unconfirmed', http: 504 });
  assert.equal(result.fields[1].placement.state, 'confirmed');
  assert.doesNotMatch(await (await read()).text(), /private diagnostic|test-access|upload-secret/);
  assert.equal(calls.length, 6);
});

test('empty, duplicate, unrelated or unparseable receipts cannot pass', async t => {
  for (const firstStamp of [() => Response.json({ requestId, stampsCount: 0 }),
    () => Response.json({ requestId, stampsCount: 2 }), () => Response.json({ requestId: signers[0], stampsCount: 1 }),
    () => new Response('invalid'), () => {throw new DOMException('timed out', 'TimeoutError');}]) {
    const { post } = await setup(t, { firstStamp });
    const result = await (await post()).json();
    assert.equal(result.state, 'incomplete');
    assert.notEqual(result.fields[0].placement.state, 'confirmed');
  }
  const { post, calls } = await setup(t, { duplicateSigner: true });
  assert.equal((await (await post()).json()).fields[1].placement.state, 'skipped');
  assert.equal(calls.length, 5);
});

test('no upload without a durable claim and no draft after an uncertain upload', async t => {
  const unavailable = await setup(t, { storageError: true });
  assert.equal((await unavailable.post()).status, 503);
  assert.equal(unavailable.calls.length, 0);
  const { post, calls } = await setup(t, { upload: () => Response.json({ other: requestId }) });
  const report = await (await post()).json();
  assert.equal(report.state, 'incomplete');
  assert.equal(report.request.state, 'skipped');
  assert.equal((await post()).status, 409);
  assert.equal(calls.length, 1);
});
