import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createLiveStripe} from '../src/api/managementBilling/liveStripe.js';
import {baseMinor,pricingVersion} from '../src/api/managementBilling/liveCatalog.js';
import {liveBillingEvents} from '../src/api/managementBilling/liveWebhook.js';

const endpoint='https://app.quixo.homes/api/management-billing/live/webhook';
const stripe=createLiveStripe();
const mode=process.argv[2];
if(mode==='--database'){
  const {getMssqlPool}=await import('../src/api/mssql/pool.js');
  const pool=await getMssqlPool();
  try{
    const {recordset:[row]}=await pool.request().input('version',pricingVersion).query(`
      SELECT p.rules_json,i.legal_name,i.country_code,t.vat_status,t.withholding_status
      FROM dbo.management_pricing_versions p
      CROSS APPLY dbo.management_invoice_issuer_at('LK',SYSUTCDATETIME()) i
      CROSS APPLY dbo.management_market_tax_rule_at('LK',SYSUTCDATETIME()) t
      WHERE p.id=@version AND p.market='LK' AND p.status='sandbox_published'`);
    assert.ok(row,'Effective Sri Lanka issuer, tax rule and pricing version required');
    const rules=JSON.parse(row.rules_json);
    assert.ok(row.legal_name==='Quixo Inc.'&&row.country_code==='US'&&row.vat_status==='disabled'&&row.withholding_status==='disabled','Review the effective issuer and tax terms');
    assert.ok(rules.billingCurrency==='LKR'&&rules.baseFeeMinor===baseMinor&&rules.includedRentMinor===2500000&&rules.excessRateBasisPoints===200,'Review the current Sri Lanka price terms');
    await stripe.catalog();
    console.log('LK_LIVE_MARKET_DATABASE=PASS');
  }finally{await pool.close();}
}else if(mode==='--catalog'||mode==='--ready'){
  await stripe.catalog();
  const id=process.env.QUIXO_LK_LIVE_WEBHOOK_ID;
  assert.match(id||'',/^we_[A-Za-z0-9]+$/);
  const dest=await stripe.request('GET','/v1/webhook_endpoints/'+id);
  assert.ok(dest.id===id&&dest.livemode===true&&dest.url===endpoint&&dest.api_version==='2026-09-30.endive','Review the live webhook destination');
  assert.deepEqual([...dest.enabled_events].sort(),[...liveBillingEvents].sort());
  if(mode==='--ready'){assert.equal(dest.status,'enabled','Enable delivery on the prepared Stripe destination');}
  console.log('LK_LIVE_CATALOG_AND_DESTINATION=PASS');
}else if(mode==='--transport'){
  const secret=process.env.STRIPE_LIVE_WEBHOOK_SECRET;
  if(!/^whsec_[a-zA-Z0-9]+$/.test(secret||'')){throw Error('Live endpoint signing secret required');}
  const body=JSON.stringify({id:'evt_QuixoTransportProbe',type:'quixo.transport_probe',object:'event',
    livemode:true,data:{object:{id:'probe',object:'quixo.probe'}}});
  const t=Math.floor(Date.now()/1000);
  const send=key=>fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),body,
    headers:{'Content-Type':'application/json','Stripe-Signature':'t='+t+',v1='+createHmac('sha256',key).update(t+'.'+body).digest('hex')}});
  assert.equal((await send('intentionally-invalid')).status,400);
  const good=await send(secret);
  assert.equal(good.status,200);assert.equal((await good.json()).data?.ignored,true);
  console.log('LK_LIVE_RECEIVER=PASS synthetic_signed_probe invalid_signature_rejected');
}else{throw Error('Choose a documented live billing verification mode');}
