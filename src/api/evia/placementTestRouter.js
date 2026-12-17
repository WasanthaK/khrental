import express from 'express';
import { readFile } from 'node:fs/promises';
import { isPlatformAdmin } from '../mssql/platformAdminRouter.js';
import { getStorageDriver } from '../storage/index.js';
import { createTenantContextMiddleware } from '../tenant/context.js';
import { buildV2CreateRequestPayload, buildV2SignatoryPayload, buildV2StampPayloads, uploadV2Document } from '../../services/eviaV2SigningService.js';

const REQUESTS = 'https://evia.enadocapp.com/_apis/sign/api/v2/requests';
const SIGNERS = [
  { name: 'Test Signer One', email: 'quixo-placement-one@example.com', textMarker: 'signature1' },
  { name: 'Test Signer Two', email: 'quixo-placement-two@example.com', textMarker: 'signature2' }
];
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

const AGREEMENT_SIGNERS = SIGNERS.map((signer, index) => ({
  ...signer, textMarker: index === 0 ? 'For Landlord:' : 'For Tenant:'
}));
// Fixed outputs of the same synthetic input rendered by 9d11517 and ac01c23.
// Each has its own create-only claim. Never expire a claim on a timeout.
const fixtures = [
  { route: '/', confirm: 'placement-only', file: 'placement-test.pdf', signers: SIGNERS,
    key: 'platform-internal/evia/placement-test-20261216.json' },
  { route: '/before', confirm: 'placement-before', file: 'placement-before.pdf', signers: AGREEMENT_SIGNERS,
    key: 'platform-internal/evia/placement-before-20261217.json' },
  { route: '/after', confirm: 'placement-after', file: 'placement-after.pdf', signers: AGREEMENT_SIGNERS,
    key: 'platform-internal/evia/placement-after-20261217.json',
    recoveryKey: 'platform-internal/evia/placement-after-upload-20261217.json' }
];
function reportStore(key) {
  const driver = getStorageDriver();
  if (driver.name !== 'r2') {throw new Error('Shared storage required.');}
  return {
    async read() {
      try {
        const response = await driver.request('GET', key);
        return await response.json();
      } catch (error) {
        if (error.status === 404) {return { state: 'ready' };}
        throw error;
      }
    },
    async write(report, claim = false) {
      await driver.request('PUT', key, {
        body: JSON.stringify(report),
        headers: { 'content-type': 'application/json', ...(claim && { 'if-none-match': '*' }) }
      });
    }
  };
}

async function runPlacementTest({ pdf, token, fetchImpl, report, store, fixture }) {
  const deadline = AbortSignal.timeout(210_000);
  // Do not forward raw provider responses, OAuth credentials or document tokens
  // to the status store, the browser or the application logs.
  async function post(url, body, step) {
    const started = Date.now();
    step.state = 'unconfirmed';
    try {
      const response = await fetchImpl(url, {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(90_000)]),
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json',
          'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      step.http = response.status;
      if (!response.ok) {return null;}
      return await response.json();
    } catch (error) {
      if (error.name === 'TimeoutError') {step.state = 'timeout';}
      return null;
    } finally {
      if (fixture.signers === AGREEMENT_SIGNERS) {step.durationMs = Date.now() - started;}
    }
  }

  let documentToken;
  report.upload.state = 'unconfirmed';
  try {
    const uploaded = await uploadV2Document({
      file: new Blob([pdf], { type: 'application/pdf' }), fileName: 'Quixo-TEST-placement-only.pdf',
      accessToken: token, fetchImpl, signal: AbortSignal.any([deadline, AbortSignal.timeout(90_000)])
    });
    documentToken = uploaded.documentToken;
    report.upload = { state: 'confirmed', http: uploaded.status };
  } catch (error) {
    if (error.providerStatus) {report.upload.http = error.providerStatus;}
    if (error.name === 'TimeoutError') {report.upload.state = 'timeout';}
    return;
  }

  const created = await post(REQUESTS + '?type=0', buildV2CreateRequestPayload({
    title: 'TEST ONLY - Quixo ' + fixture.confirm + ' - DO NOT SEND',
    message: 'Synthetic document for field placement only. Do not send or sign.',
    documentToken
  }), report.request);
  const requestId = created?.requestId ?? created?.RequestId;
  if (!validId(requestId)) {return;}
  report.requestId = requestId;
  report.request.state = 'confirmed';
  await store.write(report);

  const signatories = REQUESTS + '/' + requestId + '/signatories';
  const ids = new Set();
  for (const [index, signer] of fixture.signers.entries()) {
    if (deadline.aborted) {break;}
    const field = report.fields[index];
    const added = await post(signatories, buildV2SignatoryPayload(signer, index), field.signer);
    const id = added?.signatoryId ?? added?.SignatoryId;
    if (!validId(id) || ids.has(id.toLowerCase())) {break;}
    ids.add(id.toLowerCase());
    field.signer.state = 'confirmed';
    const [stamp] = buildV2StampPayloads(signer, index);
    const receipt = await post(signatories + '/' + id + '/stamps', stamp, field.placement);
    const reference = receipt?.requestId ?? receipt?.RequestId;
    const count = receipt?.stampsCount ?? receipt?.StampsCount;
    if (validId(reference) && reference.toLowerCase() === requestId.toLowerCase()) {
      if (Number.isSafeInteger(count) && count >= 0) {field.placement.count = count;}
      if (count === 1) {field.placement.state = 'confirmed';}
    }
    // An ambiguous receipt never triggers a retry. Check the other independent
    // field on this same draft, even when the first gateway response was 504.
    if (index === 0) {await store.write(report);}
  }
}

export function createPlacementTestRouter({
  resolveUser = createTenantContextMiddleware({ requireUser: true, auditLabel: 'evia-placement-test' }),
  checkAdmin = isPlatformAdmin, getStore = reportStore, fetchImpl = fetch
} = {}) {
  const router = express.Router();
  router.use(resolveUser, async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!await checkAdmin(req.user)) {return res.status(403).json({ error: 'Global Admin access required.' });}
    next();
  });
  for (const fixture of fixtures) {
    registerFixture(router, fixture, getStore, fetchImpl);
  }
  return router;
}

// The corrected upload returned 504 before Quixo attempted request creation.
// Only a persisted terminal result proving all later steps were skipped can
// authorize the separate, create-only upload recovery. Never retry a draft.
function stoppedAtUpload(report) {
  return report?.state === 'incomplete' && !report.requestId && !report.saveFailed
    && report.upload?.state === 'unconfirmed' && report.upload.http === 504
    && report.request?.state === 'skipped' && report.request.http === undefined
    && Array.isArray(report.fields) && report.fields.length === 2
    && report.fields.every((field, index) => field?.marker === AGREEMENT_SIGNERS[index].textMarker
      && field.signer?.state === 'skipped' && field.placement?.state === 'skipped');
}

function registerFixture(router, fixture, getStore, fetchImpl) {
  router.get(fixture.route, async (_req, res) => {
    try {
      const original = await getStore(fixture.key).read();
      if (!fixture.recoveryKey || !stoppedAtUpload(original)) {return res.json(original);}
      const recovery = await getStore(fixture.recoveryKey).read();
      return res.json(recovery.state === 'ready' ? { ...original, canResumeUpload: true } : recovery);
    } catch {return res.status(503).json({ error: 'Test status is unavailable.' });}
  });
  router.post(fixture.route, async (req, res) => {
    const token = req.get('X-Evia-Access-Token')?.trim();
    const resume = Boolean(fixture.recoveryKey) && req.body?.confirm === 'resume-upload';
    if (!token || !req.is('application/json') || (!resume && req.body?.confirm !== fixture.confirm)
        || Object.keys(req.body).length !== 1 || Object.keys(req.query).length) {
      return res.status(400).json({ error: 'Only the fixed placement test is allowed.' });
    }
    const pending = () => ({ state: 'skipped' });
    const report = { state: 'started', startedAt: new Date().toISOString(), upload: pending(), request: pending(),
      fields: fixture.signers.map(signer => ({ marker: signer.textMarker, signer: pending(), placement: pending() })) };
    let store, pdf;
    try {
      pdf = await readFile(new URL(fixture.file, import.meta.url));
      store = getStore(fixture.key);
      if (resume) {
        const original = await store.read();
        if (!stoppedAtUpload(original)) {
          return res.status(409).json({ error: 'Upload recovery is unavailable. Check the saved result.' });
        }
        report.previousUpload = original.upload;
        store = getStore(fixture.recoveryKey);
      }
      await store.write(report, true);
    } catch (error) {
      if (error.status === 412) {return res.status(409).json({ error: 'Test already started. Check the saved result.' });}
      return res.status(503).json({ error: 'Could not reserve the test. Check the saved result.' });
    }
    try {
      await runPlacementTest({ pdf, token, fetchImpl, report, store, fixture });
      report.state = report.fields.every(field => field.placement.state === 'confirmed') ? 'passed' : 'incomplete';
      await store.write(report);
    } catch {
      return res.json({ ...report, state: 'incomplete', saveFailed: true });
    }
    return res.json(report);
  });
}
