import express from 'express';
import { authorizePermission } from '../platform/authorization.js';
import { PERMISSIONS } from '../platform/permissionEngine.js';
import { createEviaCallbackToken } from './webhook.js';
import { matchesPendingRentalRoster, prepareRentalAgreementSignatories } from '../../utils/rentalAgreementSignatories.js';
import { prepareV2SignatureRequest } from '../../services/eviaV2SigningService.js';

export function createEviaPreparationRouter({ requireApiSession, resolveTenantContext, loadAgreement,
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
      const { documentUrl, documentToken, signatories, title, message } = req.body || {};
      if (agreement.status !== 'review' || agreement.eviasignreference || !documentUrl || agreement.documenturl !== documentUrl) {
        return res.status(409).json({ error: 'The agreement is no longer ready for signature preparation. Open it again to check its status.' });
      }
      const accessToken = req.get('X-Evia-Access-Token');
      if (!accessToken || typeof documentToken !== 'string' || !documentToken.trim()) {
        return res.status(400).json({ error: 'Signature preparation requires the uploaded document and an active Evia connection.' });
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
          error: stampError ? error.message : 'Signature preparation stopped before invitations were sent. Contact support before trying again.',
          ...(stampError && { requestId: error.requestId, providerStatus: error.providerStatus })
        });
      }
    } catch (error) { next(error); }
  });
  return router;
}
