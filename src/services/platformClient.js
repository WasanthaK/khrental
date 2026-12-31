import { getApiBaseUrl } from '../utils/env';
import { buildRequestContextHeaders } from './requestContext';
import { platformClient as corePlatformClient } from './platformClientCore';

const readApiError = async (response) => {
  const payload = await response.json().catch(() => null);
  const error = new Error(payload?.error || payload?.message || `Request failed with status ${response.status}`);
  if (payload?.code) {
    error.code = payload.code;
  }
  if (payload?.details) {
    error.details = payload.details;
  }
  error.status = response.status;
  return error;
};

const scopedRequest = async (basePath, path = '', options = {}) => {
  const response = await fetch(`${getApiBaseUrl()}${basePath}${path}`, {
    signal:options.signal,
    method: options.method || 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...buildRequestContextHeaders(options.headers || {})
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });

  if (!response.ok) {
    throw await readApiError(response);
  }

  return response.json();
};

export const prepareStock=(records,{headers}={})=>scopedRequest('/api/management-billing/stock/prepare','',{
  method:'POST',headers,body:{records,reason:'Property manager submitted details for subscription review.'}
});

const propertyAssignmentRequest = (path = '', options = {}) => (
  scopedRequest('/api/property-assignments', path, options)
);

const tenancyRequest = (path = '', options = {}) => (
  scopedRequest('/api/tenancies', path, options)
);

const billingRequest = (path = '', options = {}) => (
  scopedRequest('/api/billing', path, options)
);

const propertyRequest = (path = '', options = {}) => (
  scopedRequest('/api/properties', path, options)
);

export const getPropertyFixedUtilities = async (propertyId, {signal}={}) => {
  try {
    const payload = await propertyRequest(`/${encodeURIComponent(propertyId)}/fixed-utilities`,{signal});
    return { data: payload?.data || { configs: [] }, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const savePropertyFixedUtilities = async (propertyId, configs = []) => {
  try {
    const payload = await propertyRequest(`/${encodeURIComponent(propertyId)}/fixed-utilities`, {
      method: 'PUT',
      body: { configs }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const listPropertyAssignments = async ({ staffUserId, propertyId, status } = {}) => {
  try {
    const params = new URLSearchParams();
    if (staffUserId) {params.set('staffUserId', staffUserId);}
    if (propertyId) {params.set('propertyId', propertyId);}
    if (status) {params.set('status', status);}
    const query = params.toString();
    const payload = await propertyAssignmentRequest(query ? `?${query}` : '');
    return { data: payload?.data || [], error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const assignPropertyToStaff = async ({ staffUserId, propertyId, notes = null }) => {
  try {
    const payload = await propertyAssignmentRequest('', {
      method: 'POST',
      body: { staffUserId, propertyId, notes }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const updatePropertyAssignment = async (assignmentId, updates = {}) => {
  try {
    const payload = await propertyAssignmentRequest(`/${encodeURIComponent(assignmentId)}`, {
      method: 'PATCH',
      body: updates
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const deletePropertyAssignment = async (assignmentId) => {
  try {
    const payload = await propertyAssignmentRequest(`/${encodeURIComponent(assignmentId)}`, {
      method: 'DELETE'
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const getTenancyOnboarding = async (agreementId) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/onboarding`);
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const recordManualAgreementSignature = async (agreementId) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/manual-signature`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const approveFirstRentSplit = (agreementId,version) =>
  tenancyRequest('/'+encodeURIComponent(agreementId)+'/first-rent-allocation',{method:'POST',body:{agreed:true,version}});

export const confirmFirstRent = async (agreementId, confirmation) => {
  return tenancyRequest(`/${encodeURIComponent(agreementId)}/first-rent`,{method:'POST',body:confirmation});
};

export const recordTenancyDeposit = async (agreementId, transaction) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/deposits`, {
      method: 'POST',
      body: transaction
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const initializeMoveInChecklist = async (agreementId) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/checklist`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const updateMoveInChecklistItem = async (agreementId, itemId, updates) => {
  try {
    const payload = await tenancyRequest(
      `/${encodeURIComponent(agreementId)}/checklist/items/${encodeURIComponent(itemId)}`,
      { method: 'PATCH', body: updates }
    );
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const activateTenancy = async (agreementId) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/activate`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const updateOwnerBillingSchedule = async (agreementId, billingDay, paymentDueDay) => {
  try {
    const payload = await tenancyRequest(`/${encodeURIComponent(agreementId)}/billing-schedule`, {
      method: 'PATCH',
      body: { billingDay, paymentDueDay }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const getMyTenancySummary = async () => {
  try {
    const payload = await tenancyRequest('/me/summary');
    return { data: payload?.data || { tenancies: [] }, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// The billing service derives both the active tenant and global renter identity
// from the authenticated server context; neither is caller-controlled here.
export const listRenteeInvoices = async () => {
  try {
    const payload = await billingRequest('/rentee/invoices');
    return { data: payload?.data || [], error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const getInvoiceAccount = async (invoiceId) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/account`);
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};


export const getIssuedInvoicePdf = async invoiceId => {
  try {
    const result = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/issued-document`);
    return { data: result?.data || null, error: null };
  } catch(error){ return {data:null,error}; }
};

export const updateInvoiceDraft = async (invoiceId, updates = {}) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/draft`, {
      method: 'PATCH',
      body: updates
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const addInvoiceDraftComponent = async (invoiceId, component = {}) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/draft/components`, {
      method: 'POST',
      body: component
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const updateInvoiceDraftComponent = async (invoiceId, componentId, updates = {}) => {
  try {
    const payload = await billingRequest(
      `/invoices/${encodeURIComponent(invoiceId)}/draft/components/${encodeURIComponent(componentId)}`,
      { method: 'PATCH', body: updates }
    );
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const removeInvoiceDraftComponent = async (invoiceId, componentId) => {
  try {
    const payload = await billingRequest(
      `/invoices/${encodeURIComponent(invoiceId)}/draft/components/${encodeURIComponent(componentId)}`,
      { method: 'DELETE' }
    );
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const issueInvoiceDraft = async (invoiceId) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/issue`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const resendIssuedInvoice = async (invoiceId, resendRequestId) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/resend`, {
      method: 'POST',
      body: { confirmation: 'RESEND-ISSUED-INVOICE', resendRequestId }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) { return { data: null, error }; }
};


export const assignLegacyInvoicePaymentReference = async (invoiceId, reason) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/supplement-reference`, {
      method: 'POST',
      body: { confirmation: 'ASSIGN-LEGACY-INVOICE-REFERENCE', reason }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const retryInvoiceDelivery = async invoiceId => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/retry-delivery`, {
      method: 'POST', body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const submitInvoicePaymentProof = async (invoiceId, payment = {}) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/payment-proof`, {
      method: 'POST',
      body: payment
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const verifyInvoicePayment = async (invoiceId, verification = {}) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/verify-payment`, {
      method: 'POST',
      body: verification
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const recordManualInvoicePayment = async (invoiceId, payment = {}) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/manual-payment`, {
      method: 'POST',
      body: payment
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// Real provider-delivery action, distinct from the read-only/audit "record
// reminder" API. Reuse the authenticated active-tenant request context.
export const sendInvoicePaymentReminder = async (invoiceId) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/send-reminder`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const recordInvoiceReminder = async (invoiceId) => {
  try {
    const payload = await billingRequest(`/invoices/${encodeURIComponent(invoiceId)}/reminder`, {
      method: 'POST',
      body: {}
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const getMonthlyBillingContext = async ({ propertyId, billingPeriod } = {}) => {
  try {
    const params = new URLSearchParams();
    if (propertyId) {params.set('propertyId', propertyId);}
    if (billingPeriod) {params.set('billingPeriod', billingPeriod);}
    const payload = await billingRequest(`/monthly-billing-context?${params.toString()}`);
    return { data: payload?.data || { tenancies: [], adjustments: [], schemaAvailable: false }, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const createBillingAdjustment = async (agreementId, adjustment = {}) => {
  try {
    const payload = await billingRequest(`/agreements/${encodeURIComponent(agreementId)}/billing-adjustments`, {
      method: 'POST',
      body: adjustment
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const voidBillingAdjustment = async (adjustmentId, reason) => {
  try {
    const payload = await billingRequest(`/billing-adjustments/${encodeURIComponent(adjustmentId)}/void`, {
      method: 'POST',
      body: { reason }
    });
    return { data: payload?.data || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

export const generateTenancyMonthlyInvoices = async (options = {}) => {
  try {
    const payload = await billingRequest('/monthly-invoices', {
      method: 'POST',
      body: options
    });
    return { data: payload?.data || { created: [], skipped: [], errors: [] }, error: null };
  } catch (error) {
    return { data: null, error };
  }
};


const invoiceMasterRequest = (path = '', options = {}) => (
  scopedRequest('/api/invoice-master', path, options)
);

export const previewInvoiceDesign = async profile => {
  try {
    const result = await invoiceMasterRequest('/preview',{method:'POST',body:{profile}});
    return {data:result.data,error:null};
  } catch(error){return {data:null,error};}
};
export const getInvoiceIssuerProfile = async () => {
  try { const result = await invoiceMasterRequest('/issuer'); return {data:result.data,error:null}; }
  catch(error){ return {data:null,error}; }
};
export const saveInvoiceIssuerProfile = async profile => {
  try { const result=await invoiceMasterRequest('/issuer',{method:'PUT',body:profile});return {data:result.data,error:null}; }
  catch(error){return {data:null,error};}
};
export const getPropertyInvoiceBilling = async propertyId => {
  try { const result=await invoiceMasterRequest(`/properties/${encodeURIComponent(propertyId)}/billing`);return {data:result.data,error:null}; }
  catch(error){return {data:null,error};}
};
export const savePropertyInvoiceBilling = async(propertyId,data) => {
  try { const result=await invoiceMasterRequest(`/properties/${encodeURIComponent(propertyId)}/billing`,{method:'PUT',body:data});return {data:result.data,error:null}; }
  catch(error){return {data:null,error};}
};
export const getUnitInvoiceBilling = async(propertyId,unitId) => {
  try { const result=await invoiceMasterRequest(`/properties/${encodeURIComponent(propertyId)}/units/${encodeURIComponent(unitId)}/billing`);return {data:result.data,error:null}; }
  catch(error){return {data:null,error};}
};
export const saveUnitInvoiceBilling = async(propertyId,unitId,data) => {
  try { const result=await invoiceMasterRequest(`/properties/${encodeURIComponent(propertyId)}/units/${encodeURIComponent(unitId)}/billing`,{method:'PUT',body:data});return {data:result.data,error:null}; }
  catch(error){return {data:null,error};}
};

export {
  platformClient,
  platform,
  getPlatformClient,
  getActiveTenantId,
  setActiveTenantId,
  clearActiveTenantId,
  getCurrentUser,
  signIn,
  signUp,
  signOut,
  resetPassword,
  updatePassword,
  fetchData,
  selectData,
  insertData,
  upsertData,
  updateData,
  deleteData,
  checkUserExists,
  query,
  execute,
  inviteUser,
  inviteTeamMember,
  toDatabaseFormat,
  auth,
  rpc
} from './platformClientCore';

export default corePlatformClient;
