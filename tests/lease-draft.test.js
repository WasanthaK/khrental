import assert from 'node:assert/strict';
import test from 'node:test';
import { leaseDraft, initialLeaseAnswers, validDraftAnswers } from '../src/utils/leaseDraft.js';
import { populateMergeFields } from '../src/utils/documentUtils.js';

const home = {
  property: { country_code: 'LK', name: 'Palm House', address: '12 Example Road' },
  rentee: { id: 'internal-identity', name: 'Sample tenant', permanent_address: '3 Example Road' },
  terms: { currency: 'LKR', monthlyRent: 75000, depositAmount: 75000, feesAmount: 0,
    paymentDueDay: 5, startDate: '2027-02-01', endDate: '2028-01-31', paymentMethods: 'Cash',
    utilities: 'Tenant pays for water.', noticePeriod: 'One month in writing.' },
  saved: { landlord: 'Example owner', landlordAddress: '1 Test Lane', capacity: 'owner' },
  accounts: [], revision: 0
};
const build = (edits = {}, source = home) => leaseDraft(source, { ...initialLeaseAnswers(source), ...edits });

test('all nine ordinary values agree with the existing template engine', async () => {
  const { fields, issues, clauses } = build();
  assert.equal(Object.keys(fields).length, 9);
  assert.deepEqual(issues, []);
  assert.equal(clauses.length, 9);
  assert.doesNotMatch(JSON.stringify(clauses), /internal-identity|Unit |pet|None/);
  for (const [key, value] of Object.entries(fields)) {
    const token = await populateMergeFields('{{' + key + '}}', { ...home, agreement: home.terms });
    assert.equal(String(value), token, key);
  }
});

test('apartments include the unit once and never select conflicting bank details automatically', () => {
  const source = { ...home, unitRequired: true, unit: { unitnumber: '7B' },
    accounts: [{ key: 'property', label: 'property ending in 1111' }, { key: 'unit', label: 'unit ending in 2222' }] };
  const bank = { paymentMethods: 'Bank transfer' };
  const draft = build(bank, source);
  assert.equal(draft.premises, 'Palm House, Unit 7B, 12 Example Road');
  assert.match(draft.issues[0], /bank/);
  assert.doesNotMatch(JSON.stringify(draft.clauses), /1111|2222/);
  assert.match(JSON.stringify(build({ ...bank, account: 'unit' }, source).clauses), /2222/);
  assert.match(build({}, { ...source, unit: null }).issues[0], /unit/);
  assert.equal(build({}, { ...source, property: { ...home.property, name: 'Unit 7B' } }).premises, 'Unit 7B, 12 Example Road');
});

test('a manager or co-owner requires evidence and never becomes the legal owner by default', () => {
  for (const capacity of ['agent', 'joint']) {
    assert.match(build({ capacity }).issues[0], /authority/);
  }
  const answers = initialLeaseAnswers({ ...home, saved: {}, currentUser: { name: 'Example manager' } });
  assert.equal(answers.landlord, '');
  assert.equal(validDraftAnswers(answers), true);
  assert.equal(validDraftAnswers({ ...answers, status: 'active' }), false);
  assert.equal(validDraftAnswers({ inventory: 'x'.repeat(1501) }), false);
});

test('a maximum-length accepted offer can be saved and reviewed without truncation', () => {
  const additionalTerms = 'x'.repeat(8000);
  const source = {...home, terms: {...home.terms, additionalTerms}};
  const answers = initialLeaseAnswers(source);
  assert.equal(validDraftAnswers(answers), true);
  assert.equal(leaseDraft(source, answers).clauses[8].lines[0], additionalTerms);
  assert.equal(validDraftAnswers({...answers, additionalTerms: additionalTerms + 'x'}), false);
});

test('a blank requires an answer and a zero deposit is preserved', () => {
  assert.match(build({ depositAmount: '' }).issues[0], /deposit/);
  assert.equal(build({ depositAmount: '' }).costs[2][1], 'To confirm');
  assert.equal(build({ depositAmount: '0' }).costs[2][1], 'LKR 75,000.00');
  assert.match(JSON.stringify(build({ depositAmount: '0' }).clauses), /No security deposit/);
});

test('extras appear once, with the short-month rule, inventory and shared wording', () => {
  const source = { ...home, terms: { ...home.terms, specialConditions: 'Shared roof', additionalTerms: 'Shared roof' } };
  const result = build({ paymentDueDay: '31', inventory: 'Two chairs', petPolicy: 'One cat', utilities: 'Share water equally.' }, source);
  const words = JSON.stringify(result.clauses);
  assert.match(words, /31st or the last day of a shorter month/);
  assert.equal(words.split('Shared roof').length, 2);
  assert.match(words, /One cat/);
  assert.match(words, /Share water/);
  assert.equal(result.inventory, 'Two chairs');
});

test('costs and wording regenerate together without changing the accepted offer', () => {
  const draft = build({ credit: '10000' });
  assert.equal(draft.costs[2][1], 'LKR 150,000.00');
  assert.equal(draft.costs[4][1], 'LKR 140,000.00');
  const changed = build({ monthlyRent: '76000.01' });
  assert.equal(changed.costs[2][1], 'LKR 151,000.01');
  assert.match(JSON.stringify(changed.clauses), /76,000.01/);
  assert.equal(changed.changed, true);
  assert.equal(home.terms.monthlyRent, 75000);
  assert.equal(build({ credit: '75001' }).costs[4][1], 'To confirm');
});

test('the due date example stays within the term and accounts for leap years', () => {
  const wording = (day, startDate, endDate) => JSON.stringify(build({paymentDueDay:day},
    {...home, terms:{...home.terms, startDate, endDate}}).clauses[2]);
  assert.match(wording('31', '2027-02-01', '2028-01-31'), /February 28, 2027/);
  assert.match(wording('30', '2028-02-01', '2028-04-30'), /February 29, 2028/);
  assert.match(wording('29', '2028-02-01', '2029-04-30'), /February 28, 2029/);
  assert.doesNotMatch(wording('31', '2027-03-05', '2027-04-29'), /For example/);
  assert.doesNotMatch(wording('28', '2027-02-01', '2027-03-31'), /For example/);
});
