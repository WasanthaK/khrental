import { assertOutsideRehearsal } from '../leaseRehearsal.js';
import express from 'express';
import { hasMissingAgreementFields } from '../../utils/documentUtils.js';
import { authorizePermission } from '../platform/authorization.js';
import { PERMISSIONS } from '../platform/permissionEngine.js';
import { createEviaCallbackToken } from './webhook.js';
import { matchesPendingRentalRoster, prepareRentalAgreementSignatories } from '../../utils/rentalAgreementSignatories.js';
import { getStorageDriver } from '../storage/index.js';
import { prepareV2SignatureRequest, uploadV2Document } from '../../services/eviaV2SigningService.js';

// The only storage object this route may read is this agreement's generated
// unsigned PDF. Never fetch a caller-provided URL or resolve path aliases.
function generatedPdfPath(documentUrl, tenantId, agreementId, publicUrl) {
  const prefix = publicUrl ? new URL(publicUrl).origin : '';
  const path = prefix && documentUrl.startsWith(prefix + '/') ? documentUrl.slice(prefix.length) : documentUrl;
  const match = /^\/storage\/files\/(tenants\/([a-f0-9-]+)\/agreements\/([a-f0-9-]+)\/final_agreement(?:_\d+)?\.pdf)$/i.exec(path);
  if (!match || match[0] !== path || match[2].toLowerCase() !== tenantId.toLowerCase()
      || match[3].toLowerCase() !== agreementId.toLowerCase()) {return null;}
  return match[1];
}

export function createEviaPreparationRouter({ requireApiSession, resolveTenantContext, loadAgreement,
  readPdf = path => getStorageDriver().getObject('files', path),
  fetchImpl = fetch, env = process.env }) {
  const router = express.Router();
  router.post('/agreements/:agreementId/prepare-signatures', requireApiSession, resolveTenantContext, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      authorizePermission({ user: req.user, membership: req.membership }, PERMISSIONS.AGREEMENTS_MANAGE);
      const { agreementId } = req.params;
      if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(agreementId)) {
        return res.status(400).json({ error: 'A valid agreement ID is required.' });
      }
      const agreement = await loadAgreement(agreementId, req.tenantId);
      if (!agreement) {return res.status(404).json({ error: 'Agreement not found for this workspace.' });}
      assertOutsideRehearsal(agreement, 'prepare_signatures');
      const { documentUrl, signatories, title, message } = req.body || {};
      if (agreement.status !== 'review' || agreement.eviasignreference || !documentUrl || agreement.documenturl !== documentUrl) {
        return res.status(409).json({ error: 'The agreement is no longer ready for signature preparation. Open it again to check its status.' });
      }
      if (hasMissingAgreementFields(agreement.processedcontent)) {
        return res.status(409).json({ error: 'Complete the missing agreement details and prepare a new PDF before signing.' });
      }
      const accessToken = req.get('X-Evia-Access-Token');
      if (!accessToken?.trim()) {
        return res.status(400).json({ error: 'Signature preparation requires an active Evia connection.' });
      }
      const pdfPath = generatedPdfPath(documentUrl, req.tenantId, agreementId, env.PUBLIC_APP_URL);
      // Linked templates have no Quixo PDF. Keep their explicit preview check
      // and browser upload, without ever making an outbound request to the link.
      const linked = !pdfPath && agreement.processedcontent === documentUrl && /^https?:\/\//i.test(documentUrl);
      if (!pdfPath && !linked) {
        return res.status(409).json({ error: 'Prepare the agreement again to review its current PDF.' });
      }
      if (linked && (typeof req.body.documentToken !== 'string' || !req.body.documentToken.trim())) {
        return res.status(400).json({ error: 'The linked document upload was not confirmed.' });
      }
      let roster;
      try { roster = prepareRentalAgreementSignatories(signatories); }
      catch (error) { return res.status(400).json({ error: error.message }); }
      if (!matchesPendingRentalRoster(agreement.signatories_status, roster.pending)) {
        return res.status(409).json({ error: 'The saved signers have changed. Review the agreement before sending.' });
      }
      let callbackUrl;
      if (env.NODE_ENV === 'production' || env.PUBLIC_APP_URL) {
        if (!env.PUBLIC_APP_URL || !env.EVIA_WEBHOOK_HMAC_SECRET) {
          return res.status(503).json({ error: 'The signing callback is unavailable. Contact support.' });
        }
        const callback = new URL('/api/evia/webhook', env.PUBLIC_APP_URL);
        callback.searchParams.set('callback_token', createEviaCallbackToken({
          agreementId, tenantId: req.tenantId, secret: env.EVIA_WEBHOOK_HMAC_SECRET
        }));
        callbackUrl = callback.href;
      }

      const disconnected = new AbortController();
      res.once('close', () => disconnected.abort());
      const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(180_000)]);
      try {
        let documentToken;
        if (pdfPath) {
          const { body } = await readPdf(pdfPath);
          if (!Buffer.isBuffer(body) || body.length > 50 * 1024 * 1024 || body.subarray(0, 5).toString() !== '%PDF-') {
            return res.status(409).json({ error: 'The saved PDF could not be verified. Prepare the agreement again.' });
          }
          ({ documentToken } = await uploadV2Document({
            file: new Blob([body], { type: 'application/pdf' }), fileName: 'agreement.pdf',
            accessToken, fetchImpl, signal
          }));
        } else {
          documentToken = req.body.documentToken.trim();
        }
        const result = await prepareV2SignatureRequest({
          documentToken, title, message, signatories: roster.submitted, callbackUrl, accessToken,
          fetchImpl: (url, init) => fetchImpl(url, { ...init, redirect: 'error', signal })
        });
        return res.json(result);
      } catch (error) {
        const stampError = ['EVIA_STAMP_UNCONFIRMED', 'EVIA_STAMP_NOT_FOUND'].includes(error.code);
        console.warn('[EviaDiag] agreement_preparation_failed', {
          agreementId, requestId: error.requestId, providerStatus: error.providerStatus, code: error.code
        });
        const status = error.providerStatus === 504 || signal.reason?.name === 'TimeoutError' ? 504 : 502;
        return res.status(status).json({
          error: stampError || error.code === 'EVIA_UPLOAD_UNCONFIRMED' ? error.message : 'Signature preparation stopped before invitations were sent. Contact support before trying again.',
          ...(stampError && { requestId: error.requestId, providerStatus: error.providerStatus })
        });
      }
    } catch (error) { next(error); }
  });
  return router;
}
