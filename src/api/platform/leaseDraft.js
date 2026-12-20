import { runQuery, runSingleQuery } from '../mssql/query.js';
import { rehearsalExists } from '../leaseRehearsal.js';
import { validDraftAnswers } from '../../utils/leaseDraft.js';

const problem = (status, message) => Object.assign(new Error(message), { status, code: 'LEASE_DRAFT_UNAVAILABLE' });

// Use the existing event log for rehearsal revisions. Never update the
// accepted offer, template, stored agreement or payment instructions.
const latestDraft = `SELECT TOP 1 metadata
  FROM dbo.tenancy_lifecycle_events
  WHERE tenant_id=@tenantId AND agreement_id=@agreementId AND event_type='lease_rehearsal_saved'
  ORDER BY TRY_CONVERT(int, JSON_VALUE(metadata,'$.revision')) DESC`;

export function draftAccounts(property, unit) {
  const accounts = [];
  const seen = new Set();
  for (const [key, row] of [['property', property], ['unit', unit]]) {
    const number = row?.bank_account_number?.replace(/\s+/g, '');
    const bank = row?.bank_name?.trim();
    if (!bank || !number || number.length < 5) {continue;}
    const identity = JSON.stringify([bank.toLowerCase(), row.bank_branch?.trim().toLowerCase(), number]);
    if (seen.has(identity)) {continue;}
    seen.add(identity);
    accounts.push({ key, label: key + ' account at ' + bank + ' ending in ' + number.slice(-4) });
  }
  return accounts;
}

// Apply the same checks under the save lock. A draft left open in a
// browser must not keep accepting revisions after the source has changed.
function checkedTerms(agreement, country) {
  const conflict = () => problem(409, 'Review the property and accepted offer before continuing.');
  let terms;
  try {
    terms = JSON.parse(agreement.terms);
  } catch {
    throw conflict();
  }
  const changedDate = (date, expected) => !date || !expected ||
    new Date(date).toISOString().slice(0, 10) !== expected;
  if (country !== 'LK' || terms?.currency !== 'LKR' || !terms.rentalOfferEnquiry
      || agreement.rentamount == null || terms.monthlyRent == null
      || (agreement.depositamount == null) !== (terms.depositAmount == null)
      || Number(agreement.rentamount) !== Number(terms.monthlyRent)
      || Number(agreement.depositamount) !== Number(terms.depositAmount)
      || changedDate(agreement.startdate, terms.startDate) || changedDate(agreement.enddate, terms.endDate)) {
    throw conflict();
  }
  return terms;
}

export async function readLeaseDraft(agreement, tenantId, queryOne = runSingleQuery) {
  const params = { tenantId, agreementId: agreement.id };
  const row = await queryOne(`SELECT p.country_code, au.permanent_address,
    p.bank_name, p.bank_branch, p.bank_account_number, u.bank_name AS unit_bank,
    u.bank_branch AS unit_branch, u.bank_account_number AS unit_account,
    CASE WHEN EXISTS (SELECT 1 FROM dbo.property_units units
      WHERE units.tenant_id=p.tenant_id AND units.propertyid=p.id) THEN 1 ELSE 0 END AS has_units,
    (${latestDraft}) AS draft
    FROM dbo.agreements a
    JOIN dbo.properties p ON p.id=a.propertyid AND p.tenant_id=a.tenant_id
    JOIN dbo.app_users au ON au.id=a.renteeid
    LEFT JOIN dbo.property_units u ON u.id=a.unitid AND u.propertyid=p.id AND u.tenant_id=a.tenant_id
    WHERE a.id=@agreementId AND a.tenant_id=@tenantId AND a.status='draft' AND ${rehearsalExists('a')}`, params);
  if (!row) {throw problem(404, 'Practice draft unavailable.');}
  const terms = checkedTerms(agreement, row.country_code);
  const { answers, revision } = JSON.parse(row.draft || '{"revision":0,"answers":{}}');
  return {
    revision, saved: answers,
    property: { name: agreement.property_name, address: agreement.property_address, country_code: row.country_code },
    unit: { unitnumber: agreement.unit_number }, unitRequired: Boolean(row.has_units || agreement.unitid),
    rentee: { name: agreement.rentee_name, permanent_address: row.permanent_address },
    terms: {
      currency: terms.currency, startDate: terms.startDate, endDate: terms.endDate,
      monthlyRent: terms.monthlyRent, depositAmount: terms.depositAmount,
      feesAmount: terms.feesAmount, additionalTerms: terms.additionalTerms || terms.specialConditions,
      paymentDueDay: terms.paymentDueDay, noticePeriod: terms.noticePeriod,
      utilities: terms.utilities, paymentMethods: terms.paymentMethods
    },
    accounts: draftAccounts(row, {
      bank_name: row.unit_bank, bank_branch: row.unit_branch, bank_account_number: row.unit_account
    })
  };
}

export async function saveLeaseDraft({ tenantId, agreementId, actorId, body, transaction }) {
  if (!transaction) {throw problem(409, 'A draft save requires a transaction.');}
  if (!validDraftAnswers(body?.answers) || !Number.isSafeInteger(body.revision) || body.revision < 0) {
    throw problem(400, 'Check the draft details before saving.');
  }
  const params = { tenantId, agreementId };
  const row = await runSingleQuery(`SELECT a.id, a.terms, a.rentamount, a.depositamount,
    a.startdate, a.enddate, p.country_code, (${latestDraft}) AS draft
    FROM dbo.agreements a WITH (UPDLOCK,HOLDLOCK)
    JOIN dbo.properties p WITH (HOLDLOCK) ON p.id=a.propertyid AND p.tenant_id=a.tenant_id
    WHERE a.tenant_id=@tenantId AND a.id=@agreementId AND a.status='draft' AND ${rehearsalExists('a')}`,
  params, transaction);
  if (!row) {throw problem(404, 'Practice draft unavailable.');}
  checkedTerms(row, row.country_code);
  // An existing signature survives removal of the host's test configuration.
  const lock=await runSingleQuery(`IF OBJECT_ID(N'dbo.lease_practice_cases',N'U') IS NOT NULL
    SELECT sealed FROM dbo.lease_practice_cases WITH (UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenantId AND agreement_id=@agreementId`,params,transaction);
  if (lock?.sealed) {throw problem(409,'Signing has started. The approved draft is locked.');}
  if (body.revision !== JSON.parse(row.draft || '{"revision":0}').revision) {
    throw problem(409, 'Another edit was saved. Reopen the draft before continuing.');
  }
  const revision = body.revision + 1;
  // Bank details may change between visits. Ask for a fresh confirmation.
  const answers = { ...body.answers, account: '' };
  await runQuery(`INSERT dbo.tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
    VALUES(@tenantId,@agreementId,'lease_rehearsal_saved',@actorId,@metadata)`,
  { ...params, actorId, metadata: JSON.stringify({ revision, answers }) }, transaction);
  return { revision };
}
