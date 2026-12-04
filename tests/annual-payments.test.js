import assert from 'node:assert/strict';
import test from 'node:test';
import {dwellingRentLines} from '../src/api/managementBilling/localMarketFee.js';
import {annualQuote,publishAnnualPrice,verifyAnnualReceipt} from '../src/api/managementBilling/annualPayments.js';

const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const terms={market:'LK',expectedVersion:0,baseMinor:1100000,surcharge:'none',thresholdMinor:null,rateBps:0,issuer:'Test issuer',collector:'Test collector',accountRef:'DEMO-LK'};

test('publishing an annual price requires an explicit consistent surcharge decision and valid currency market',async()=>{
  for(const bad of [{surcharge:undefined},{rateBps:200},{market:'UK'},{baseMinor:0},{surcharge:'rent_excess',rateBps:200,thresholdMinor:null}]){
    await assert.rejects(publishAnnualPrice({input:{...terms,...bad}}),{code:'ANNUAL_PAYMENT_INVALID'});
  }
});

test('annual quote prices each dwelling at the annual rate plus twelve rounded monthly excess fees',async()=>{
  for(const [market,currency] of [['LK','LKR'],['BN','BND']]){
    const store={inventory:async()=>[{key:'property:'+id,propertyId:id},{key:'property:'+other,propertyId:other}],pendingStock:async()=>[]};
    const q=async sql=>{
      if(sql.includes('annual_prices')){return [{id,version:1,baseMinor:10000,rateBps:200,thresholdMinor:2500000}];}
      if(sql.includes('dbo.properties')){return [id,other].map(id=>({id,country_code:market}));}
      if(sql.includes('dbo.agreements')){return [{propertyid:id,rentamount:'25000.25',terms:JSON.stringify({currency})}];}
      if(sql.includes('DECLARE @today')){return [{periodStart:'2026-12-04',periodEnd:'2027-12-04'}];}
      assert.fail(sql);
    };
    const quote=await annualQuote(store,q,id,{market});
    assert.equal(quote.currency,currency);
    assert.equal(quote.quantity,2);
    assert.equal(quote.baseMinor,20000);
    assert.equal(quote.surchargeMinor,12);
    assert.equal(quote.totalMinor,20012);
  }
});

test('receipts reject impossible settlement dates and malformed references before touching the register',async()=>{
  const proof={invoiceId:id,tenantId:id,invoiceRef:'INV-1',bankRef:'BANK-1',amountMinor:450,settledOn:'2026-02-29',accountRef:'BN-1',currency:'BND',evidenceRef:'Demo'};
  for(const bad of [{},{settledOn:'2026-02-19',bankRef:' '}]){await assert.rejects(verifyAnnualReceipt({input:{...proof,...bad}}),{code:'ANNUAL_PAYMENT_INVALID'});}
});

test('a workspace administrator cannot read another workspace register or verify a payment',async()=>{
  const [{default:express},{once},{createManagementBillingRouter}]=await Promise.all([
    import('express'),import('node:events'),import('../src/api/managementBilling/router.js')]);
  const app=express();app.use(express.json());
  const store={read:async()=>assert.fail('Finance query should not run')};
  app.use(createManagementBillingRouter({store,env:{MANAGEMENT_BILLING_SCHEMA_READY:'true'},
    resolveContext:(req,_res,next)=>{req.user={id};req.authSession={};req.tenantId=id;req.membership={role:'admin',tenant_id:id,status:'active'};next();},
    checkPlatformAdmin:async()=>false}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const origin='http://127.0.0.1:'+server.address().port+'/admin/annual';
    for(const [route,method] of [['/workspaces/'+other,'GET'],['/receipts','POST'],['/prices','POST']]){
      const response=await fetch(origin+route,{method});
      assert.equal(response.status,403);
    }
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('legacy Sri Lanka agreements retain their local currency fallback and Brunei requires a BND rent basis',()=>{
  const inventory=[{key:'property:'+id,propertyId:id}];
  const agreements=[{propertyid:id,rentamount:'100.00',terms:{currency:''}}];
  assert.equal(dwellingRentLines(inventory,agreements,'LKR')[0].monthlyRentMinor,10000);
  assert.throws(()=>dwellingRentLines(inventory,agreements,'BND'),{code:'BILLING_AGREED_RENT_UNCONFIRMED'});
});
