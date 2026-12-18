// Only new, specifically selected test offers can start a rehearsal. Once
// created, the immutable lifecycle event (not the switch or editable terms)
// determines the restrictions for the entire life of this agreement.
const guid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export function isRehearsalOffer(enquiry, env = process.env) {
  const { tenant_id: tenantId, id, country_code: country } = enquiry;
  return env.NODE_ENV === 'test' && country === 'LK'
    && guid.test(tenantId) && guid.test(id)
    && tenantId.toLowerCase() === env.LEASE_REHEARSAL_TENANT_ID?.toLowerCase()
    && id.toLowerCase() === env.LEASE_REHEARSAL_ENQUIRY_ID?.toLowerCase();
}

export const REHEARSAL_EVENT = 'lease_rehearsal_started';

// Only fixed SQL identifiers from the agreement queries below are supported.
export function rehearsalExists(alias = 'agreements') {
  if (!['agreements', 'a', 'authorization_agreement'].includes(alias)) {
    throw new Error('Unknown agreement source.');
  }
  return `EXISTS (SELECT 1 FROM dbo.tenancy_lifecycle_events rehearsal
    WHERE rehearsal.tenant_id = ${alias}.tenant_id
      AND rehearsal.agreement_id = ${alias}.id
      AND rehearsal.event_type = N'${REHEARSAL_EVENT}')`;
}

export const rehearsalColumn = alias =>
  `CAST(CASE WHEN ${rehearsalExists(alias)} THEN 1 ELSE 0 END AS bit) AS lease_rehearsal`;

export function assertOutsideRehearsal(record, operation) {
  if (!record?.lease_rehearsal) {return;}
  // Never log the request, tenant, operator, document or provider identifiers.
  console.warn('[Lease] rehearsal_action_blocked', { operation });
  throw Object.assign(new Error('This is a practice draft. You can review it, but signing and move-in are unavailable.'), {
    status: 409, code: 'LEASE_REHEARSAL_ONLY'
  });
}
