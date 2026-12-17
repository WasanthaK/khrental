import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import express from 'express';
import { PDFDocument, decodePDFRawStream } from 'pdf-lib';
import { createPlacementTestRouter } from '../src/api/evia/placementTestRouter.js';

const requestId = 'aaaaaaaa-1111-2222-3333-444444444444';
const signers = ['bbbbbbbb-1111-2222-3333-444444444444', 'cccccccc-1111-2222-3333-444444444444'];
const ok = () => Response.json({ requestId, stampsCount: 1 });
const confirmation = { confirm: 'placement-only' };

async function setup(t, { firstStamp = ok, upload, storageError, duplicateSigner } = {}) {
  const calls = [];
  let signerIndex = 0, stampIndex = 0;
  const saved = new Map();
  const getStore = key => ({
    read: () => saved.get(key) ?? { state: 'ready' },
    write: (report, claim) => {
      if (storageError) {throw new Error('storage unavailable');}
      if (claim && saved.has(key)) {throw Object.assign(new Error('already claimed'), { status: 412 });}
      saved.set(key, structuredClone(report));
    }
  });
  const app = express();
  app.use(express.json());
  app.use('/test', createPlacementTestRouter({
    resolveUser: (req, res, next) => {
      if (!req.get('Authorization')) {return res.sendStatus(401);}
      req.user = { role: req.get('Authorization') };
      next();
    },
    checkAdmin: user => user.role === 'platform', getStore,
    fetchImpl: async (url, init) => {
      calls.push({ url, ...init });
      if (url.endsWith('/document')) {return upload ? upload() : Response.json({ documentToken: 'upload-secret' });}
      if (url.endsWith('?type=0')) {return Response.json({ RequestId: requestId });}
      if (url.endsWith('/signatories')) {return Response.json({ SignatoryId: signers[duplicateSigner ? 0 : (signerIndex++ % 2)] });}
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
  return { calls, post, saved, read: (user = 'platform', route = '') => fetch(path + route, { headers: { Authorization: user } }) };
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

test('two fixed eight-page samples use separate durable claims and no invitations', async t => {
  const { post, calls, read, saved } = await setup(t, { firstStamp: () => new Response(null, { status: 504 }) });
  const originalKey = 'platform-internal/evia/placement-test-20261216.json';
  saved.set(originalKey, { state: 'passed', requestId: 'original' });
  const labels = ['For Landlord:', 'For Tenant:'];
  const pages = [];
  for (const layout of ['before', 'after']) {
    const path = '/' + layout;
    const confirm = 'placement-' + layout;
    const sendTest = (body = { confirm }, user = 'platform') => post(body, user, 'test-access', path);
    assert.equal((await sendTest(undefined, 'tenant-admin')).status, 403);
    assert.equal((await sendTest(confirmation)).status, 400);
    assert.equal((await sendTest({ confirm, send: true })).status, 400);
    assert.equal((await sendTest({ confirm, file: 'other.pdf' })).status, 400);
    assert.deepEqual(await (await read('platform', path)).json(), { state: 'ready' });
    const offset = calls.length;
    const responses = await Promise.all([sendTest(), sendTest()]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const report = await responses.find(r => r.ok).json();
    assert.equal(report.state, layout === 'before' ? 'incomplete' : 'passed');
    assert.deepEqual(await (await read('platform', path)).json(), report);
    assert.equal((await sendTest()).status, 409);
    const ops = calls.slice(offset);
    assert.deepEqual(ops.map(c => new URL(c.url).pathname.split('/').at(-1)),
      ['document', 'requests', 'signatories', 'stamps', 'signatories', 'stamps']);
    assert.ok(ops[0].url.endsWith('/thumbs/api/v2/requests/document'));
    assert.equal(JSON.parse(ops[1].body).CallbackUrl, undefined);
    const file = ops[0].body.get('File');
    const doc = await PDFDocument.load(await file.arrayBuffer());
    assert.equal(doc.getPageCount(), 8);
    const text = doc.getPages().map(page => page.node.Contents().asArray().flatMap(ref => {
      const stream = Buffer.from(decodePDFRawStream(doc.context.lookup(ref)).decode()).toString('latin1');
      return [...stream.matchAll(/<([0-9a-f]+)> Tj/gi)].map(m => Buffer.from(m[1], 'hex').toString('latin1'));
    }));
    pages.push(text.map(lines => lines.join('')));
    assert.match(pages.at(-1)[0], /TEST ONLY - synthetic agreement/);
    for (const [index, label] of labels.entries()) {
      assert.match(JSON.parse(ops[2 + 2 * index].body).Email, /^quixo-placement-(one|two)@example\.com$/);
      assert.deepEqual(JSON.parse(ops[3 + 2 * index].body), { Identifier: label, Type: 'signature' });
      assert.equal(report.fields[index].marker, label);
      assert.ok(Number.isFinite(report.fields[index].placement.durationMs));
      assert.equal(text[7].join('').split(label).length, 2);
      assert.equal(text[7].includes(label), layout === 'after');
    }
  }
  assert.deepEqual(pages[0], pages[1]);
  assert.equal(saved.size, 3);
  assert.deepEqual(await (await read()).json(), { state: 'passed', requestId: 'original' });
  assert.equal((await post(confirmation, 'platform', 'test-access', '/other')).status, 404);
  assert.equal(calls.length, 12);
});

test('only a terminal 504 before draft creation can resume the corrected upload once', async t => {
  let attempts = 0;
  const { calls, post, read, saved } = await setup(t, {
    upload: () => ++attempts === 1 ? new Response(null, { status: 504 }) : Response.json({ documentToken: 'new-upload' })
  });
  const resume = (layout = '/after') => post({ confirm: 'resume-upload' }, 'platform', 'token', layout);
  assert.equal((await resume()).status, 409);
  assert.equal((await resume('/before')).status, 400);
  assert.equal((await resume('')).status, 400);
  assert.equal(calls.length, 0);
  const first = await (await post({ confirm: 'placement-after' }, 'platform', 'token', '/after')).json();
  assert.equal(first.request.state, 'skipped');
  const key = [...saved.keys()][0];
  const status = async () => (await read('platform', '/after')).json();
  for (const changed of [{ state: 'started' }, { requestId }, { upload: { state: 'timeout' } },
    { request: { state: 'unconfirmed' } }, { fields: [] }, { fields: first.fields.map(f => ({ ...f, signer: { state: 'confirmed' } })) }]) {
    saved.set(key, { ...first, ...changed });
    assert.equal((await status()).canResumeUpload, undefined);
    assert.equal((await resume()).status, 409);
  }
  saved.set(key, first);
  assert.equal((await status()).canResumeUpload, true);
  assert.equal(calls.length, 1);
  const responses = await Promise.all([resume(), resume()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const final = await status();
  assert.equal(final.state, 'passed');
  assert.equal(final.previousUpload.http, 504);
  assert.equal(final.canResumeUpload, undefined);
  assert.deepEqual(saved.get(key), first);
  assert.equal((await resume()).status, 409);
  assert.equal(calls.length, 7);
  assert.equal(calls.filter(c => c.url.endsWith('?type=0')).length, 1);
  assert.ok(calls.every(c => !c.url.endsWith('/send')));
});

test('a second upload timeout cannot be used to renew the one-time recovery', async t => {
  const { calls, post, read } = await setup(t, { upload: () => new Response(null, { status: 504 }) });
  const attempt = confirm => post({ confirm }, 'platform', 'token', '/after');
  await attempt('placement-after');
  await attempt('resume-upload');
  assert.equal((await (await read('platform', '/after')).json()).canResumeUpload, undefined);
  assert.equal((await attempt('resume-upload')).status, 409);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.url.endsWith('/document')));
});
