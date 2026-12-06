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
      if(sql.includes('OBJECT_ID')){return [{ready:0}];}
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
    for(const [route,method] of [['/destinations/BN','GET'],['/destinations/BN','PUT'],['/destinations/BN/withdraw','POST'],['/workspaces/'+other,'GET'],['/receipts','POST'],['/prices','POST'],['/proofs','GET'],['/proofs/'+other+'/file','GET'],['/proofs/'+other+'/return','POST']]){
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

test('annual proof upload checks the file format and size before starting a transaction',async()=>{
  const {submitAnnualProof}=await import('../src/api/managementBilling/annualTransferProofs.js');
  for(const [mediaType,bytes,code] of [
    ['image/gif',Buffer.from('GIF89a'),'ANNUAL_PROOF_TYPE'],
    ['image/png',Buffer.from('%PDF-1.7'),'PAYMENT_PROOF_INVALID_BYTES'],
    ['image/jpeg',Buffer.alloc(5*1024*1024+1),'PAYMENT_PROOF_INVALID_BYTES']]){
    assert.throws(()=>submitAnnualProof({invoiceId:id,proofId:other,bytes,mediaType}),{code});
  }
});

test('an authenticated owner sends raw proof bytes and only Global Admin can download the private attachment',async()=>{
  const [{default:express},{once},{createManagementBillingRouter}]=await Promise.all([
    import('express'),import('node:events'),import('../src/api/managementBilling/router.js')]);
  const app=express();
  const file=Buffer.from('%PDF-1.7 sample proof');
  let saved,global=false,role='admin';
  const q=async(statement,params)=>{
    if(statement.includes('dbo.management_live_orders')){return [];}
    if(statement.includes('OBJECT_ID')){return [{ready:1,proofTable:1}];}
    if(statement.includes('a.annual_bank_transfer=1')){return [{totalMinor:10000,receivedMinor:0}];}
    if(statement.startsWith('INSERT dbo.management_sandbox_annual_proofs')){saved=params;return [];}
    if(statement.startsWith('SELECT media_type AS mediaType')){return [{mediaType:saved.mediaType,bytes:saved.bytes}];}
    if(statement.includes('FROM dbo.management_sandbox_annual_proofs')){return [];}
    assert.fail(statement);
  };
  const store={customerComp:async()=>null,read:q,locked:async(tenant,action)=>{assert.equal(tenant,id);return action(q);},assertActor:async()=>{},audit:async()=>{}};
  app.use(createManagementBillingRouter({store,env:{MANAGEMENT_BILLING_SCHEMA_READY:'true'},
    resolveContext:(req,_res,next)=>{req.user={id};req.authSession={};req.tenantId=id;req.membership={role,tenant_id:id,status:'active'};next();},
    checkPlatformAdmin:async()=>global}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    const send=()=>fetch(origin+'/annual/invoices/'+id+'/proofs/'+other,{method:'PUT',body:file,headers:{'Content-Type':'application/pdf'}});
    role='rentee';assert.equal((await send()).status,403);
    role='admin';assert.equal((await send()).status,200);assert.deepEqual(saved.bytes,file);
    const url=origin+'/admin/annual/proofs/'+other+'/file';
    assert.equal((await fetch(url)).status,403);
    global=true;const download=await fetch(url);
    assert.equal(download.status,200);
    assert.match(download.headers.get('content-disposition'),/^attachment;/);
    assert.match(download.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),file);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});


test('payment instructions accept bank only, QR only or both and keep earlier versions',async()=>{
  const {saveDestination,withdrawDestination,normalizeQr}=await import('../src/api/managementBilling/annualDestinations.js');
  const {readFile}=await import('node:fs/promises');
  const fixture=await readFile(new URL('./fixtures/management-billing/sandbox-qr.png',import.meta.url));
  const image='data:image/png;base64,'+fixture.toString('base64');
  const rows=[];
  const query=async (sql,params)=>{
    if(sql.startsWith('SELECT TOP 1')){return rows.slice(-1);}
    if(sql.startsWith('INSERT')){rows.push(params);return [];}
    assert.fail(sql);
  };
  const store={locked:(_,fn)=>fn(query),audit:async()=>{}};
  const input={accountRef:'QA-1',payee:'QA agent',bankName:'Sandbox Bank',accountNumber:'QA-001',expectedVersion:0,qrImage:null};
  const context={store,actorId:id,market:'BN',authorize:async()=>{}};
  await assert.rejects(saveDestination({...context,input:{...input,bankName:''}}),{status:400});
  await assert.rejects(saveDestination({...context,input:{...input,bankName:'',accountNumber:''}}),{status:400});
  await assert.rejects(normalizeQr('data:image/png;base64,AA=='),{status:400});
  const first=await saveDestination({...context,input});
  assert.equal(first.version,1);assert.equal(first.accountNumber,'QA-001');
  const both=await saveDestination({...context,input:{...input,expectedVersion:1,qrImage:image}});
  assert.equal(both.version,2);assert.equal(both.accountNumber,'QA-001');
  await assert.rejects(saveDestination({...context,input:{...input,expectedVersion:0,payee:'Changed'}}),{status:409});
  const qrOnly=await saveDestination({...context,input:{...input,expectedVersion:2,bankName:'',accountNumber:'',qrImage:image}});
  assert.equal(qrOnly.version,3);assert.equal(qrOnly.bankName,null);assert.ok(qrOnly.qrImage);
  const withdrawn=await withdrawDestination({...context,expectedVersion:3});
  assert.equal(withdrawn.enabled,false);assert.equal(rows[0].accountNumber,'QA-001');
});
