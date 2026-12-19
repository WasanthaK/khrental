import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from '../src/api/mssql/pool.js';
import { readLeaseDraft, saveLeaseDraft, draftAccounts } from '../src/api/platform/leaseDraft.js';

const dates = {startDate:'2027-02-01', endDate:'2028-01-31'};
const sqlDates = {startdate:new Date(dates.startDate), enddate:new Date(dates.endDate)};

test('projection prevents disclosure of full payment instructions and internal IDs', async () => {
  const account = { bank_name: 'Sample', bank_account_number: '123 45678' };
  assert.equal(draftAccounts(account, { ...account, bank_account_number: '12345678' }).length, 1);
  const agreement = {
    ...sqlDates, id: randomUUID(), renteeid: randomUUID(), rentamount: 75000, depositamount: 0,
    terms: JSON.stringify({ ...dates, monthlyRent: 75000, depositAmount: 0, currency: 'LKR', rentalOfferEnquiry: randomUUID() })
  };
  const load = async () => ({ ...account, unit_bank: 'Example', unit_account: '987654321', country_code: 'LK' });
  const draft = await readLeaseDraft(agreement, randomUUID(), load);
  assert.equal(draft.accounts.length, 2);
  assert.match(draft.accounts[1].label, /4321/);
  assert.doesNotMatch(JSON.stringify(draft), /98765|123 45|rentalOfferEnquiry/);
  assert.equal(JSON.stringify(draft).includes(agreement.renteeid), false);
  await assert.rejects(readLeaseDraft({ ...agreement, depositamount: null }, randomUUID(), load), {status: 409});
  await assert.rejects(readLeaseDraft({ ...agreement, rentamount: 50000 }, randomUUID(), load), {status: 409});
  await assert.rejects(readLeaseDraft({ ...agreement, terms:'{' }, randomUUID(), load), {status:409});
  await assert.rejects(readLeaseDraft({ ...agreement, enddate:new Date('2027-10-02') }, randomUUID(), load), {status:409});
  await assert.rejects(readLeaseDraft(agreement, randomUUID(), async () => null), {status: 404});
});

test('a partial save appends once, forgets bank selection and rejects a stale revision', async t => {
  let draft = null;
  let writes = 0;
  let sealed = false;
  const context = {transaction: new sql.Transaction(), tenantId: randomUUID(), agreementId: randomUUID(), actorId: randomUUID()};
  t.mock.method(sql.Request.prototype, 'query', async function (statement) {
    assert.equal(this.parameters.tenantId.value, context.tenantId);
    assert.equal(this.parameters.agreementId.value, context.agreementId);
    if (statement.startsWith("IF OBJECT_ID(N'dbo.lease_practice_cases'")) {
      assert.match(statement, /UPDLOCK,HOLDLOCK/);
      assert.match(statement, /WHERE tenant_id=@tenantId AND agreement_id=@agreementId/);
      return {recordset: sealed ? [{sealed}] : []};
    }
    if (statement.startsWith('SELECT')) {
      assert.match(statement, /UPDLOCK,HOLDLOCK/);
      assert.match(statement, /lease_rehearsal_started/);
      return {recordset: [{draft, ...sqlDates, country_code:'LK', rentamount:75000, depositamount:0,
        terms:JSON.stringify({...dates, currency:'LKR', rentalOfferEnquiry:randomUUID(), monthlyRent:75000, depositAmount:0})}]};
    }
    assert.match(statement, /^INSERT dbo.tenancy_lifecycle_events/);
    draft = this.parameters.metadata.value;
    writes++;
    return {recordset: []};
  });
  const body = { revision: 0, answers: { depositAmount: '', account: 'property' } };
  assert.deepEqual(await saveLeaseDraft({...context, body}), { revision: 1 });
  assert.deepEqual(JSON.parse(draft), { revision: 1, answers: {depositAmount: '', account: ''} });
  await assert.rejects(saveLeaseDraft({...context, body}), {status: 409});
  await assert.rejects(saveLeaseDraft({...context, body: {revision: 1, answers: {status: 'active'}}}), {status: 400});
  sealed = true;
  await assert.rejects(saveLeaseDraft({...context, body: {...body,revision:1}}), {status:409, message:/locked/});
  assert.equal(writes, 1);
});
