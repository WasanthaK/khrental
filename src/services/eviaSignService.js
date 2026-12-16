export * from './eviaSignServiceLegacy.js';

import { ENV, getApiBaseUrl } from '../utils/env';
import { buildRequestContextHeaders } from './requestContext';
import { createAndSendV2SignatureRequest, sendPreparedV2SignatureRequest } from './eviaV2SigningService';

const EVIA_SIGN_CLIENT_ID = ENV.EVIA_SIGN_CLIENT_ID || '';
const EVIA_AUTHORIZATION_URL = 'https://evia.enadocapp.com/_apis/falcon/auth/oauth2/authorize';
const EVIA_AUTH_STORAGE_KEY = 'eviaSignAuth';
const EVIA_DOCUMENT_UPLOAD_URL = 'https://evia.enadocapp.com/_apis/sign/thumbs/api/Requests/document';
const EVIA_REQUEST_URL = 'https://evia.enadocapp.com/_apis/sign/api/Requests';
let eviaAuthBridgeTimer = null;

const shortId = (value) => String(value || '').slice(0, 8);
const completedDocumentError = (response, data, fallback) => {
  const code = String(data?.code || '');
  const serviceFailure = code.startsWith('EVIA_') && ![
    'EVIA_AUDIT_RECOVERY_DENIED', 'EVIA_AUDIT_RECOVERY_SCOPE', 'EVIA_REQUEST_REFERENCE_MISSING'
  ].includes(code);
  return Object.assign(new Error(serviceFailure ? fallback : (data?.error || fallback)), {
    status: response.status, code: data?.code
  });
};
const summarizeEviaSignatories = (signatories) => (
  Array.isArray(signatories)
    ? signatories.map((signatory, index) => ({
        index,
        keys: Object.keys(signatory || {}),
        status: signatory?.status
          ?? signatory?.Status
          ?? signatory?.signatoryStatus
          ?? signatory?.SignatoryStatus
          ?? signatory?.state
          ?? signatory?.State
          ?? null,
        order: signatory?.order ?? signatory?.Order ?? null
      }))
    : []
);

const requestEviaToken = async (payload) => {
  const response = await fetch(`${getApiBaseUrl()}/api/evia/token`, {
    method: 'POST',
    headers: buildRequestContextHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json'
    }),
    body: JSON.stringify(payload)
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : { error: await response.text() };

  if (!response.ok) {
    throw Object.assign(new Error(data?.error || data?.message || `Evia token request failed with status ${response.status}`), {
      status: response.status, code: data?.code
    });
  }

  return data;
};

const persistEviaAuth = (data, fallbackUserEmail = null) => {
  const authToken = data.authToken || data.access_token || data.token;
  const refreshToken = data.refreshToken || data.refresh_token || null;
  if (!authToken) {throw new Error('Invalid token response: missing auth token');}

  const expiresIn = Number(data.expires_in) || 86400;
  const authData = {
    authToken,
    refreshToken,
    expiresAt: Date.now() + (expiresIn * 1000),
    userEmail: data.userEmail || data.email || fallbackUserEmail || null
  };

  localStorage.setItem(EVIA_AUTH_STORAGE_KEY, JSON.stringify(authData));
  return authData;
};

const eviaAuthenticationRequired = () => Object.assign(
  new Error('Connect to Evia Sign, then try again.'),
  { code: 'EVIA_AUTHENTICATION_REQUIRED' }
);

const getActiveEviaAccessToken = async ({ forceRefresh = false } = {}) => {
  let storedAuth = {};
  try {
    storedAuth = JSON.parse(localStorage.getItem(EVIA_AUTH_STORAGE_KEY) || '{}');
  } catch (_error) {
    storedAuth = {};
  }

  if (!forceRefresh && storedAuth.authToken && storedAuth.expiresAt && storedAuth.expiresAt > Date.now()) {
    return storedAuth.authToken;
  }

  if (!storedAuth.refreshToken) {
    throw eviaAuthenticationRequired();
  }

  try {
    const refreshed = await requestEviaToken({
      grantType: 'refresh_token',
      refreshToken: storedAuth.refreshToken
    });
    return persistEviaAuth({
      ...refreshed,
      refreshToken: refreshed.refreshToken || refreshed.refresh_token || storedAuth.refreshToken
    }, storedAuth.userEmail).authToken;
  } catch (error) {
    if (error.code === 'EVIA_TOKEN_EXCHANGE_FAILED' && [400, 401].includes(error.status)) {
      throw eviaAuthenticationRequired();
    }
    throw error;
  }
};

export async function requestPlacementTest({ start = false } = {}) {
  const headers = buildRequestContextHeaders({ Accept: 'application/json' });
  if (start) {
    headers['X-Evia-Access-Token'] = await getActiveEviaAccessToken();
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch('/api/evia/admin/placement-test', {
    redirect: 'error', cache: 'no-store', headers,
    ...(start && { method: 'POST', body: JSON.stringify({ confirm: 'placement-only' }) })
  });
  if (!response.ok) {throw new Error('Check the saved placement test result.');}
  return response.json();
}

export async function reconcileEviaSignedDocument(agreementId) {
  if (!agreementId) {throw new Error('Agreement ID is required to retrieve the signed document.');}

  const response = await fetch(
    `${getApiBaseUrl()}/api/evia/agreements/${encodeURIComponent(agreementId)}/signed-document`,
    {
      method: 'POST',
      headers: buildRequestContextHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }),
      body: JSON.stringify({})
    }
  );

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : { error: await response.text() };

  if (!response.ok || !data?.signedDocumentUrl) {
    throw completedDocumentError(response, data,
      'Unable to retrieve the signed agreement right now. Please try again later or contact support.');
  }

  return data;
}

export async function recoverEviaAuditTrail(agreementId) {
  if (!agreementId) {throw new Error('Agreement ID is required to recover its audit.');}
  const requestAudit = async body => {
    const response = await fetch(
      `${getApiBaseUrl()}/api/evia/agreements/${encodeURIComponent(agreementId)}/audit-trail`, {
        method: 'POST',
        headers: buildRequestContextHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(body)
      }
    );
    const data = (response.headers.get('content-type') || '').includes('application/json')
      ? await response.json() : {};
    return { response, data };
  };
  const recoveryError = ({ response, data }) => completedDocumentError(response, data,
    'Unable to retrieve the signing audit right now. Please try again later or contact support.');
  // Existing storage needs only the application's administrator/tenant checks.
  // This request cannot contact Evia or exchange provider credentials.
  const local = await requestAudit({ localOnly: true });
  if (local.response.ok && local.data?.auditTrailUrl) {return local.data;}
  if (local.response.status !== 404 || local.data?.code !== 'EVIA_AUDIT_LOCAL_MISSING') {
    throw recoveryError(local);
  }

  // Evia is Quixo's service integration. Organization users authorize this
  // application request; provider authentication belongs to the backend.
  const { response, data } = await requestAudit({});
  if (!response.ok || !data?.auditTrailUrl) {
    throw recoveryError({ response, data });
  }
  return data;
}

export async function getEviaAgreementCallbackUrl(agreementId) {
  if (!agreementId) {throw new Error('Agreement ID is required for Evia callback setup.');}
  if (typeof window === 'undefined' || !window.location?.origin) {
    throw new Error('Evia callback setup requires a browser origin.');
  }

  const response = await fetch(`${getApiBaseUrl()}/api/evia/callback-token`, {
    method: 'POST',
    headers: buildRequestContextHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json'
    }),
    body: JSON.stringify({ agreementId })
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : { error: await response.text() };

  if (!response.ok || !data?.callbackToken) {
    throw new Error(data?.error || 'Failed to create secure Evia callback URL.');
  }

  return `${window.location.origin}/api/evia/webhook?callback_token=${encodeURIComponent(data.callbackToken)}`;
}

const uploadDocumentForV2Request = async (documentUrl, accessToken) => {
  if (!documentUrl) {throw new Error('No document available for signature.');}

  let blob;
  let fileName = `agreement_${Date.now()}.pdf`;

  if (documentUrl.startsWith('data:')) {
    const [metadata, encoded = ''] = documentUrl.split(',');
    const mimeType = metadata.match(/^data:([^;]+)/)?.[1] || 'application/pdf';
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {bytes[index] = binary.charCodeAt(index);}
    blob = new Blob([bytes], { type: mimeType });
    fileName = `agreement_${Date.now()}.${mimeType.includes('wordprocessingml') ? 'docx' : 'pdf'}`;
  } else {
    const source = new URL(documentUrl, window.location.origin);
    const apiOrigin = new URL(getApiBaseUrl(), window.location.origin).origin;
    const protectedDocument = source.pathname.startsWith('/storage/')
      && (source.origin === window.location.origin || source.origin === apiOrigin);
    const documentResponse = protectedDocument
      ? await fetch(source.href, { headers: buildRequestContextHeaders(), redirect: 'error' })
      : await fetch(source.href);
    if (!documentResponse.ok) {
      throw new Error(`Failed to fetch agreement document: ${documentResponse.status} ${documentResponse.statusText}`);
    }
    blob = await documentResponse.blob();
    const lowerUrl = documentUrl.toLowerCase();
    if (lowerUrl.endsWith('.docx') || blob.type.includes('wordprocessingml')) {
      fileName = `agreement_${Date.now()}.docx`;
    }
  }

  const formData = new FormData();
  formData.append('File', blob, fileName);
  const uploadResponse = await fetch(EVIA_DOCUMENT_UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    },
    body: formData
  });

  const contentType = uploadResponse.headers.get('content-type') || '';
  const uploadData = contentType.includes('application/json')
    ? await uploadResponse.json()
    : await uploadResponse.text();

  if (!uploadResponse.ok) {
    const detail = typeof uploadData === 'string'
      ? uploadData
      : uploadData?.error || uploadData?.message || '';
    throw new Error(detail || `Evia document upload failed with status ${uploadResponse.status}`);
  }

  if (typeof uploadData === 'string' && uploadData.trim()) {return uploadData.trim();}
  const directToken = uploadData?.documentToken || uploadData?.DocumentToken;
  if (directToken) {return directToken;}

  const match = JSON.stringify(uploadData || {}).match(/[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}/);
  if (match?.[0]) {return match[0];}
  throw new Error('Evia document upload returned no document token.');
};

const normalizeEviaStatus = (value) => {
  if (value === 3 || value === '3') {return 'completed';}
  if (value === 2 || value === '2') {return 'in_progress';}
  if (value === 1 || value === '1') {return 'pending';}

  const status = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['completed', 'complete', 'signed', 'fully_signed'].includes(status)) {return 'completed';}
  if (['in_progress', 'partially_signed', 'partial', 'signing'].includes(status)) {return 'in_progress';}
  if (['pending', 'pending_signature', 'sent', 'received', 'created', 'awaiting_signature'].includes(status)) {return 'pending';}
  if (['cancelled', 'canceled', 'recalled', 'declined', 'failed'].includes(status)) {return status === 'canceled' ? 'cancelled' : status;}
  return status || 'unknown';
};

const startSameOriginAuthBridge = () => {
  if (typeof window === 'undefined') {return;}

  if (eviaAuthBridgeTimer) {
    window.clearInterval(eviaAuthBridgeTimer);
  }

  const initialValue = localStorage.getItem(EVIA_AUTH_STORAGE_KEY);
  const startedAt = Date.now();

  eviaAuthBridgeTimer = window.setInterval(() => {
    if (Date.now() - startedAt > 5 * 60 * 1000) {
      window.clearInterval(eviaAuthBridgeTimer);
      eviaAuthBridgeTimer = null;
      return;
    }

    const currentValue = localStorage.getItem(EVIA_AUTH_STORAGE_KEY);
    if (!currentValue || currentValue === initialValue) {return;}

    try {
      const authData = JSON.parse(currentValue);
      if (!authData?.authToken || !authData?.expiresAt || authData.expiresAt <= Date.now()) {return;}

      window.clearInterval(eviaAuthBridgeTimer);
      eviaAuthBridgeTimer = null;

      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: 'EVIA_AUTH_SUCCESS',
          data: {
            authToken: authData.authToken,
            refreshToken: authData.refreshToken || null,
            userEmail: authData.userEmail || null
          }
        }
      }));
    } catch (_error) {
      // Ignore incomplete storage writes and continue polling until timeout.
    }
  }, 500);
};

/**
 * Evia Sign API V2 OAuth authorization URL.
 */
export function getAuthorizationUrl() {
  if (!EVIA_SIGN_CLIENT_ID) {
    throw new Error('Evia Sign Client ID is not configured for this deployment.');
  }

  if (typeof window === 'undefined' || !window.location?.origin) {
    throw new Error('Evia Sign authorization requires a browser origin.');
  }

  const redirectUri = `${window.location.origin}/auth/evia-callback`;
  startSameOriginAuthBridge();

  return `${EVIA_AUTHORIZATION_URL}` +
    `?application_state=external` +
    `&resource=RESOURCE_APPLICATION` +
    `&client_id=${encodeURIComponent(EVIA_SIGN_CLIENT_ID)}` +
    `&responce_type=code` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}`;
}

/**
 * Exchange the Evia authorization code through the KH Rentals server.
 */
export async function handleAuthCallback(code) {
  if (!code) {
    throw new Error('No authorization code provided');
  }

  if (typeof window === 'undefined' || !window.location?.origin) {
    throw new Error('Evia Sign callback requires a browser origin.');
  }

  const redirectUri = `${window.location.origin}/auth/evia-callback`;
  const tokenResponse = await requestEviaToken({
    grantType: 'authorization_code',
    code,
    redirectUri
  });

  return persistEviaAuth(tokenResponse);
}

/**
 * Reliable status fallback for existing V1 requests and missed webhooks.
 * The current Evia V1 request endpoint is retained here because agreements
 * created before the V2 send migration still carry V1 request IDs.
 */
export async function getSignatureStatus(requestId) {
  try {
    if (!requestId) {throw new Error('Evia request ID is required.');}
    const accessToken = await getActiveEviaAccessToken();
    console.info('[EviaDiag] status_poll_start', {
      requestId: shortId(requestId),
      endpointVersion: 'v1-compat'
    });
    const response = await fetch(`${EVIA_REQUEST_URL}/${encodeURIComponent(requestId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      }
    });

    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await response.json()
      : { error: await response.text() };

    if (!response.ok) {
      throw new Error(data?.error || data?.message || `Evia status request failed with status ${response.status}`);
    }

    const rawStatus = data?.status ?? data?.Status ?? data?.requestStatus ?? data?.RequestStatus;
    const status = normalizeEviaStatus(rawStatus);
    const signatories = data?.signatories || data?.Signatories || [];
    console.info('[EviaDiag] status_poll_response', {
      requestId: shortId(requestId),
      httpStatus: response.status,
      responseKeys: Object.keys(data || {}),
      rawStatus,
      normalizedStatus: status,
      signatoryCount: Array.isArray(signatories) ? signatories.length : 0,
      signatories: summarizeEviaSignatories(signatories)
    });
    return {
      success: true,
      status,
      completed: status === 'completed',
      rawStatus,
      signatories
    };
  } catch (error) {
    console.error('[EviaDiag] status_poll_failed', {
      requestId: shortId(requestId),
      message: error?.message || 'Failed to get signature status'
    });
    console.error('[eviaSignService] Status lookup failed:', error);
    return {
      success: false,
      error: error.message || 'Failed to get signature status'
    };
  }
}

/**
 * Send the signature request through Evia Sign API V2.
 *
 * Keep the proven document-upload step, then follow Evia's V2 migration flow:
 * create skeleton request -> add signatories -> add AutoStamp identifiers -> send.
 * For a saved rental agreement, Quixo prepares the fields and its signed callback server-side.
 */
export async function sendDocumentForSignature(params) {
  try {
    const accessToken = await getActiveEviaAccessToken();
    const documentToken = await uploadDocumentForV2Request(params.documentUrl, accessToken);

    if (params.agreementId) {
      const response = await fetch(`/api/evia/agreements/${encodeURIComponent(params.agreementId)}/prepare-signatures`, {
        method: 'POST',
        redirect: 'error',
        headers: buildRequestContextHeaders({
          'Content-Type': 'application/json', Accept: 'application/json', 'X-Evia-Access-Token': accessToken
        }),
        body: JSON.stringify({
          documentToken, documentUrl: params.documentUrl, title: params.title,
          message: params.message, signatories: params.signatories
        })
      });
      const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
      if (!response.ok || !data?.requestId) {
        throw new Error(data?.error || `Signature preparation was not confirmed (HTTP ${response.status}). No invitations were sent by this attempt.`);
      }
      return await sendPreparedV2SignatureRequest({ requestId: data.requestId, accessToken });
    }

    return await createAndSendV2SignatureRequest({
      documentToken,
      title: params.title,
      message: params.message,
      signatories: params.signatories,
      callbackUrl: params.callbackUrl,
      callbackTypes: params.callbackTypes,
      completedDocumentsAttached: params.completedDocumentsAttached,
      accessToken
    });
  } catch (error) {
    console.error('[eviaSignService] V2 signature request failed:', error);
    return {
      success: false,
      error: error.message || 'Failed to send document for signature'
    };
  }
}
