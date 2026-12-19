// A rehearsal can only propose changes. Nothing here amends the accepted offer.
import { formatDate } from './documentUtils.js';
import { ordinalDay } from './documentFormatting.js';
import { agreementAmount } from './agreementCurrency.js';

export const draftLimits = Object.freeze({
  landlord: 160, landlordAddress: 320, capacity: 20, tenantAddress: 320,
  monthlyRent: 15, depositAmount: 15, paymentDueDay: 2, credit: 15,
  utilities: 300, noticePeriod: 200, paymentMethods: 160, account: 70,
  petPolicy: 300, inventory: 1500, additionalTerms: 8000
});

export function validDraftAnswers(answers) {
  return Boolean(answers) && typeof answers === 'object' && !Array.isArray(answers)
    && (!answers.capacity || ['owner', 'joint', 'agent'].includes(answers.capacity))
    && (!answers.paymentMethods || ['Cash', 'Cheque', 'Bank transfer'].includes(answers.paymentMethods))
    && (!answers.account || ['unit', 'property'].includes(answers.account))
    && Object.entries(answers).every(([key, value]) =>
      Object.hasOwn(draftLimits, key) && typeof value === 'string' && value.length <= draftLimits[key]);
}

const amount = value => {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
};
const display = value => value === null ? 'To confirm' : agreementAmount((value / 100).toFixed(2), 'LKR').amount;
const text = value => String(value ?? '').trim();

export function initialLeaseAnswers(source) {
  const { terms, rentee, saved } = source;
  const base = {
    ...terms, tenantAddress: rentee.permanent_address,
    additionalTerms: terms.additionalTerms || terms.specialConditions,
    ...saved
  };
  return Object.fromEntries(Object.keys(draftLimits).map(key => [key, text(base[key])]));
}

// The first month in this term that needs the last-day rule. A 29th
// may need to skip a leap February before it reaches a shorter month.
function shortMonthExample(day, start, end) {
  if (day <= 28 || !start || !end) {return '';}
  const date = new Date(start);
  if (!Number.isFinite(date.getTime())) {return '';}
  for (let offset = 0; offset < 24; offset++) {
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset + 1, 0));
    const iso = last.toISOString().slice(0, 10);
    if (iso > end) {break;}
    if (last.getUTCDate() < day && iso >= start) {
      return 'For example, rent would be due on ' + formatDate(iso) + '.';
    }
  }
  return '';
}

export function leaseDraft(source, answers) {
  const { property, unit, rentee, terms, accounts } = source;
  const a = Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, text(value)]));
  const rent = amount(a.monthlyRent);
  const security = amount(a.depositAmount);
  const credit = amount(a.credit || '0');
  const day = Number(a.paymentDueDay);
  const correctDay = /^\d{1,2}$/.test(a.paymentDueDay) && Number.isInteger(day) && day >= 1 && day <= 31;
  const validCredit = credit !== null && rent !== null && credit <= rent;
  const confirmed=source.confirmedCreditMinor || 0;
  const applied=Math.max(confirmed,credit || 0);
  const pending=applied>confirmed;
  const validRent = rent !== null && rent > 0;
  const total = validRent && security !== null ? rent + security : null;
  const account = accounts.find(item => item.key === a.account);
  const transfer = a.paymentMethods === 'Bank transfer';
  const changed = rent !== amount(terms.monthlyRent) || security !== amount(terms.depositAmount)
    || text(terms.additionalTerms || terms.specialConditions) !== a.additionalTerms;
  const unitLabel = text(unit?.unitnumber);
  const unitPart = unitLabel && (/^unit\s/i.test(unitLabel) ? unitLabel : 'Unit ' + unitLabel);
  const premises = [property.name, property.address].map(text);
  if (unitPart && !premises.some(part => part.toLowerCase().split(',').map(text).includes(unitPart.toLowerCase()))) {
    premises.splice(1, 0, unitPart);
  }
  const f = {
    premises: premises.filter(Boolean).join(', '), renteeName: rentee.name, renteePermanentAddress: a.tenantAddress,
    startDate: formatDate(terms.startDate), endDate: formatDate(terms.endDate), currency: terms.currency,
    monthlyRent: display(rent), depositAmount: display(security), paymentDueDay: a.paymentDueDay
  };
  const issues = [];
  if (property.country_code !== 'LK' || f.currency !== 'LKR') {issues.push('Check the property country and offer currency.');}
  if (!text(property.address) || !rentee.name || !f.startDate || !f.endDate || terms.endDate <= terms.startDate) {
    issues.push('Check the property address, tenant and dates in the saved offer.');
  }
  if (source.unitRequired && !unit?.unitnumber) {issues.push('Select the correct unit on the offer.');}
  if (!a.landlord || !a.landlordAddress) {issues.push('Add the legal owner’s name and address.');}
  if (!a.capacity) {issues.push('Confirm who can act for the owner.');}
  if (a.capacity && a.capacity !== 'owner') {issues.push('Check written authority for all owners before signing.');}
  if (!a.tenantAddress) {issues.push('Add the tenant’s permanent address.');}
  if (!validRent) {issues.push('Enter a positive monthly rent.');}
  if (security === null) {issues.push('Enter the security deposit. Use 0 if there is no deposit.');}
  if (!validCredit) {issues.push('Check the advance against the first rent.');}
  if (!correctDay) {issues.push('Choose a rent due day from 1 to 31.');}
  if (!a.paymentMethods) {issues.push('Confirm how rent will be paid.');}
  if (transfer && !account) {issues.push('Check the bank details before including payment instructions.');}
  if (!a.utilities) {issues.push('Confirm who pays the bills.');}
  if (!a.noticePeriod) {issues.push('Confirm the agreed notice terms.');}
  if (changed) {issues.push('The proposal differs from the accepted offer. Both parties must review the change.');}

  const due = correctDay ? 'the ' + ordinalDay(f.paymentDueDay) + (day > 28 ? ' or the last day of a shorter month' : '') : 'a day to be agreed';
  const payment = transfer ? (account ? 'Bank transfer to the verified ' + account.label + '.' : '') : (a.paymentMethods && 'Payment method — ' + a.paymentMethods + '.');
  const securityText = security === 0 ? 'No security deposit is required.' :
    'Security deposit — ' + f.depositAmount + '. Record any agreed deductions and return the balance with a statement.';
  const inventory = a.inventory;
  const clauses = [
    ['People and home', [`Landlord — ${a.landlord || 'Name to confirm'}, ${a.landlordAddress || 'address to confirm'}.`,
      `Tenant — ${f.renteeName || 'Name to confirm'}, ${f.renteePermanentAddress || 'address to confirm'}.`,
      `Home — ${f.premises || 'Address to confirm'}.`]],
    ['Term and possession', [`The proposed term runs from ${f.startDate || 'a date to confirm'} to ${f.endDate || 'a date to confirm'}. Record the condition and keys together at handover.`]],
    ['Rent and payment', [`Monthly rent is ${validRent ? f.monthlyRent : 'to confirm'}, due on ${due}.`, correctDay && shortMonthExample(day, terms.startDate, terms.endDate), payment]],
    ['Deposit and advances', [securityText, validCredit && credit > 0 && `Credit ${display(credit)} once against the first rent. The deposit stays unchanged.`]],
    ['Bills and repairs', [a.utilities || 'Bill arrangements to confirm.', 'Report damage promptly. Agree on access for repairs and record the costs.']],
    ['Use and safety', ['Use the home for residential purposes and keep it safe.', a.petPolicy]],
    ['Ending the tenancy', [a.noticePeriod ? 'Agreed notice — ' + a.noticePeriod : 'Notice terms to confirm.', 'Record any agreed change to the end date in writing.']],
    ['Return and disputes', ['Return the keys and compare the condition at move-out. Record outstanding bills and discuss disputed charges with supporting receipts.']],
    ['Final documents and other terms', [a.additionalTerms, 'Keep the final signed copy and any required evidence of completion together.', inventory && 'The agreed inventory is attached below.']]
  ].map(([heading, lines]) => ({ heading, lines: lines.filter(Boolean) }));
  return {
    pendingAdvance:pending, advanceMinor:validCredit ? credit : 0, fields: f, premises: f.premises, issues, clauses, inventory, changed,
    dates: [f.startDate, f.endDate].filter(Boolean).join(' – '),
    costs: [
      ['First rent', validRent ? f.monthlyRent : 'To confirm'],
      ['Security deposit', f.depositAmount],
      ['Before credits', display(total)],
      [pending ? 'Advance to confirm' : confirmed ? 'Confirmed advance' : 'Advance', validCredit ? display(applied) : 'To confirm'],
      [pending ? 'Estimated rent and deposit due' : 'Rent and deposit due', display(validCredit && applied<=rent && total !== null ? total - applied : null)],
      ['Other agreed fees', display(amount(terms.feesAmount))]
    ]
  };
}
