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

// One shared object outside the tenant buckets. Never delete or expire the
// claim on a timeout: a provider mutation may already have succeeded.
const REPORT_KEY = 'platform-internal/evia/placement-test-20261216.json';
function reportStore() {
  const driver = getStorageDriver();
  if (driver.name !== 'r2') {throw new Error('Shared storage required.');}
  return {
    async read() {
      try {
        const response = await driver.request('GET', REPORT_KEY);
        return await response.json();
      } catch (error) {
        if (error.status === 404) {return { state: 'ready' };}
        throw error;
      }
    },
    async write(report, claim = false) {
      await driver.request('PUT', REPORT_KEY, {
        body: JSON.stringify(report),
        headers: { 'content-type': 'application/json', ...(claim && { 'if-none-match': '*' }) }
      });
    }
  };
}

async function runPlacementTest({ pdf, token, fetchImpl, report, store }) {
  const deadline = AbortSignal.timeout(210_000);
  // Do not forward raw provider responses, OAuth credentials or document tokens
  // to the status store, the browser or the application logs.
  async function post(url, body, step) {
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
    title: 'TEST ONLY - Quixo signature placement - DO NOT SEND',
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
  for (const [index, signer] of SIGNERS.entries()) {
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
  router.get('/', async (_req, res) => {
    try {return res.json(await getStore().read());}
    catch {return res.status(503).json({ error: 'Test status is unavailable.' });}
  });
  router.post('/', async (req, res) => {
    const token = req.get('X-Evia-Access-Token')?.trim();
    if (!token || !req.is('application/json') || req.body?.confirm !== 'placement-only'
        || Object.keys(req.body).length !== 1 || Object.keys(req.query).length) {
      return res.status(400).json({ error: 'Only the fixed placement test is allowed.' });
    }
    const pending = () => ({ state: 'skipped' });
    const report = { state: 'started', startedAt: new Date().toISOString(), upload: pending(), request: pending(),
      fields: SIGNERS.map(signer => ({ marker: signer.textMarker, signer: pending(), placement: pending() })) };
    let store, pdf;
    try {
      pdf = await readFile(new URL('./placement-test.pdf', import.meta.url));
      store = getStore();
      await store.write(report, true);
    } catch (error) {
      if (error.status === 412) {return res.status(409).json({ error: 'Test already started. Check the saved result.' });}
      return res.status(503).json({ error: 'Could not reserve the test. Check the saved result.' });
    }
    try {
      await runPlacementTest({ pdf, token, fetchImpl, report, store });
      report.state = report.fields.every(field => field.placement.state === 'confirmed') ? 'passed' : 'incomplete';
      await store.write(report);
    } catch {
      return res.json({ ...report, state: 'incomplete', saveFailed: true });
    }
    return res.json(report);
  });
  return router;
}
