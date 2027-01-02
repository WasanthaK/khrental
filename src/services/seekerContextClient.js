import {loadStoredSession,saveStoredSession,clearActiveTenantId} from './requestContext.js';

// B04 S3c2c: same-origin bearer-bound read-only seeker certification.
// Do not inherit x-tenant-id, dev-bypass headers or cookies. This endpoint
// alone cannot grant a membership or enable public registration.

// Personal enquiry calls deliberately omit tenant/dev headers and cookies.
// The API independently verifies the live bearer session and global identity.
export const requestSeekerEnquiries = async ({getSession,path='',method='GET',body}={}) => {
  if (!/^\/(?:[0-9a-f-]{36})(?:\/(?:viewing|application|offer|lease-review|broker-journey|broker-office|coordination|move-slip|fee-evidence))?$/i.test(path) && !/^\/broker-desk(?:\?offset=\d{1,6})?$/.test(path) && path!=='/media-kit' && !(method==='GET'&&/^\/placement\/[0-9a-f-]{36}$/i.test(path)) && !/^\/broker-reviews(?:\?status=(?:pending|approved|paused)&offset=\d{1,6})?$/.test(path) && !/^\/(?:fee-reviews|introductions|introduction-reviews)(?:\?offset=\d{1,6})?$/.test(path) && path!=='' && !/^(?:\/journey)?\?offset=\d{1,6}$/.test(path)) {
    throw new Error('Invalid enquiry request.');
  }
  const {data,error}=await getSession();
  if (error || !data?.session?.access_token) {
    throw Object.assign(new Error('Sign in to continue.'),{status:401});
  }
  const response=await fetch('/api/property-enquiries'+path,{
    method,headers:{Authorization:'Bearer '+data.session.access_token,
      ...(body?{'Content-Type':'application/json'}:{})},
    credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
    ...(body?{body:JSON.stringify(body)}:{})
  });
  const payload=await response.json();
  const current=await getSession();
  if (current?.data?.session?.access_token!==data.session.access_token) {
    throw new Error('Your session changed. Reload before continuing.');
  }
  if (!response.ok) {throw Object.assign(new Error(payload.error||'Unable to save your enquiry.'),{status:response.status,code:payload.code});}
  return payload.data;
};

export const fetchVerifiedSeekerBrowserContext = async ({
  expectedAuthId,
  purpose='entry',
  fetchImpl = globalThis.fetch,
  getSession = null
} = {}) => {
  const denied = { verified: false, eligible: false };
  if (typeof expectedAuthId !== 'string' || !expectedAuthId.trim() ||
      typeof fetchImpl !== 'function' || typeof getSession !== 'function') {
    return denied;
  }

  try {
    const { data, error } = await getSession();
    const session = data?.session;
    if (error || !session?.access_token ||
        String(session.user?.id || '').toLowerCase() !== expectedAuthId.toLowerCase()) {
      return denied;
    }

    const response = await fetchImpl('/api/platform/auth/seeker-context'+(purpose==='rental'?'?purpose=rental':''), {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}` },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      redirect: 'error'
    });
    if (!response?.ok) {return denied;}
    const context = (await response.json())?.data;
    // Fail closed: unknown, stale or malformed server projections cannot be
    // promoted into a client-visible seeker landing decision.
    if (context?.verified !== true || context?.eligible !== true ||
        context?.userType !== (purpose==='rental'?'rental':'seeker') || context?.tenantId !== null) {
      return denied;
    }

    // A concurrent logout/sign-in must invalidate the in-flight response.
    const again = await getSession();
    if (again?.error || !again?.data?.session?.access_token ||
        again.data.session.access_token !== session.access_token ||
        String(again.data.session.user?.id || '').toLowerCase() !== expectedAuthId.toLowerCase()) {
      return denied;
    }
    return { verified: true, eligible: true };
  } catch {
    // This may be a 404 disabled API, 401, missing DB or a network error.
    return denied;
  }
};

// Called only after explicit successful email redemption. Server certification
// is required before adopting its session; an existing different account must
// never be replaced, including when validation or storage is unavailable.
export const continueVerifiedSeekerSession = async ({
  session,expectedAuthId,fetchImpl=globalThis.fetch,
  readSession=loadStoredSession,writeSession=saveStoredSession,
  clearTenant=clearActiveTenantId
}={}) => {
  try {
    const before=readSession();
    const fingerprint=JSON.stringify(before);
    const unchanged=()=>JSON.stringify(readSession())===fingerprint;
    const proof=await fetchVerifiedSeekerBrowserContext({
      expectedAuthId,fetchImpl,getSession:async()=>({data:{session}})
    });
    if(!proof.verified||!proof.eligible){return {adopted:false,reason:'verification_unavailable'};}
    if(!unchanged()){return {adopted:false,reason:'session_changed'};}
    if(before?.access_token && String(before.user?.id||'').toLowerCase()!==String(session.user.id).toLowerCase()){
      const response=await fetchImpl('/api/platform/auth/context',{
        method:'GET',headers:{Authorization:'Bearer '+before.access_token},
        credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'
      });
      if(!unchanged()){return {adopted:false,reason:'session_changed'};}
      if(response.ok){return {adopted:false,reason:'another_account'};}
      // Only a definite authentication rejection permits stale-session
      // replacement. Outages, forbidden responses and unknowns preserve it.
      if(response.status!==401){return {adopted:false,reason:'verification_unavailable'};}
    }
    if(!unchanged()){return {adopted:false,reason:'session_changed'};}
    clearTenant();
    writeSession(session);
    return {adopted:true};
  } catch {
    return {adopted:false,reason:'verification_unavailable'};
  }
};

export const fetchPersonalRentalBrowserContext = options => fetchVerifiedSeekerBrowserContext({...options,purpose:'rental'});
