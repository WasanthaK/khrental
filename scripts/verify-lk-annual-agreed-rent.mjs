import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBillingStore} from '/app/src/api/managementBilling/store.js';
import {BILLING_ACCOUNT, identifier} from '/app/src/api/managementBilling/contract.js';
import {annualQuote} from '/app/src/api/managementBilling/annualPayments.js';
import {liveWorkspace} from '/app/src/api/managementBilling/liveStripe.js';
import {closeMssqlPool} from '/app/src/api/mssql/pool.js';

const mode = process.argv[2];
const slug = 'lk-annual-transfer-qa-1204';
const agreementId = '81492ab3-8dc3-45cb-920b-911f7612e501';
const title = 'Synthetic Sri Lanka annual fee QA fixture';
const terms = JSON.stringify({currency:'LKR', fixture:slug});
const scopeDigest = '9e1c29a5a81e1d14abbce5a976aec18c82158c4d4fb332b1bb3e423ade3e0708';
const store = createBillingStore();

async function run() {
  assert.ok(['seed','cleanup'].includes(mode));
  const [scope] = await store.read('SELECT id FROM dbo.tenants WHERE slug=@slug',{slug});
  assert.ok(scope, 'Test workspace missing');
  const tenantId = identifier(scope.id);
  assert.equal(liveWorkspace(tenantId,process.env),false);
  return store.locked(tenantId, async q => {
    const [workspace] = await q('SELECT name,slug,status,[plan] FROM dbo.tenants WHERE id=@tenantId',{tenantId});
    assert.equal(workspace.name,'Sri Lanka Annual Transfer QA');
    assert.equal(workspace.slug,slug);
    assert.equal(workspace.plan,'development-testing');
    const homes = await q('SELECT id,name,country_code FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
    assert.equal(homes.length,1);
    const propertyId = identifier(homes[0].id);
    assert.equal(createHash('sha256').update(tenantId+'/'+propertyId).digest('hex'),scopeDigest);
    assert.equal(homes[0].name,'Annual Transfer QA Dwelling');
    assert.equal(homes[0].country_code,'LK');
    const account = await store.account(tenantId,q);
    assert.equal(account.market,'LK');
    assert.equal(account.stripe_account_id,BILLING_ACCOUNT);
    assert.equal(account.stripe_subscription_id,null);
    const params = {tenantId,propertyId,agreementId,title,terms};
    const rows = () => q(`SELECT id,propertyid,status,title,rentamount,terms,renteeid,unitid,
      signature_request_id,signed_document_url,eviasignreference,signature_status
      FROM dbo.agreements WHERE tenant_id=@tenantId`,params);
    const agreements = await rows();
    for (const row of agreements) {
      assert.equal(identifier(row.id),agreementId);
      assert.equal(identifier(row.propertyid),propertyId);
      assert.equal(row.title,title);
      assert.equal(row.status,'active');
      assert.equal(Number(row.rentamount),30000);
      assert.equal(row.terms,terms);
      for (const key of ['renteeid','unitid','signature_request_id','signed_document_url','eviasignreference','signature_status']) {
        assert.equal(row[key],null);
      }
    }
    if (mode === 'cleanup') {
      await q(`DELETE FROM dbo.agreements WHERE id=@agreementId AND tenant_id=@tenantId
        AND propertyid=@propertyId AND title=@title AND terms=@terms`,params);
      assert.equal((await rows()).length,0);
      return {mode,remainingAgreements:0};
    }
    assert.equal(workspace.status,'active');
    assert.ok(!account.annual_bank_transfer && !account.initial_payment_verified);
    if (!agreements.length) {
      await q(`INSERT dbo.agreements(id,tenant_id,propertyid,status,title,rentamount,terms,needs_document_generation)
        VALUES(@agreementId,@tenantId,@propertyId,'active',@title,30000,@terms,0)`,params);
    }
    const quote = await annualQuote(store,q,tenantId,account);
    assert.deepEqual([quote.quantity,quote.currency,quote.baseMinor,quote.surchargeMinor,quote.totalMinor],
      [1,'LKR',1800000,120000,1920000]);
    return {mode,currency:quote.currency,baseMinor:quote.baseMinor,surchargeMinor:quote.surchargeMinor,totalMinor:quote.totalMinor};
  });
}
try {
  const result = await run();
  console.log('LK_ANNUAL_FIXTURE_PASS='+JSON.stringify(result));
} catch (error) {
  console.error('LK_ANNUAL_FIXTURE_FAILED',error.code || error.name, error.number || '');
  process.exitCode=1;
} finally {
  await closeMssqlPool();
}
