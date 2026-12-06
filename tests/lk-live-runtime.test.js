import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import express from 'express';
import {once} from 'node:events';
import {createLiveBillingWebhook} from '../src/api/managementBilling/router.js';
import {checkOrderBinding,checkSession,createLiveCheckout,holdLiveCheckout} from '../src/api/managementBilling/liveCheckout.js';
import {createLiveStripe} from '../src/api/managementBilling/liveStripe.js';
import {createLiveEventHandler} from '../src/api/managementBilling/liveWebhook.js';

const tenant='00000000-0000-4000-8000-000000000001';
const op='00000000-0000-4000-8000-000000000002';
const order={tenant_id:tenant,id:op,quantity:1,merchant_id:'acct_fixture',product_id:'prod_fixture',price_id:'price_fixture',
  promo_id:'promo_fixture',discount_minor:130000,inventory_hash:'reviewed',session_id:'cs_live_fixture',customer_id:'cus_fixture',subscription_id:'sub_fixture'};
const metadata={quixo_operation:op,quixo_tenant:tenant,inventory_hash:'reviewed'};
const session={object:'checkout.session',id:'cs_live_fixture',mode:'subscription',livemode:true,metadata,currency:'lkr',
  amount_subtotal:150000,amount_total:20000,total_details:{amount_discount:130000},discounts:[{promotion_code:'promo_fixture'}],
  customer:'cus_fixture',subscription:'sub_fixture',invoice:'in_fixture',status:'complete',payment_status:'paid'};
const stripe={configured:()=>true,merchant:async()=>{},livemode:true,accountId:'acct_fixture',productId:'prod_fixture',priceId:'price_fixture'};

test('checkout scope and stored order bind the workspace, live account, frozen net amount and inventory',async()=>{
  checkOrderBinding(order,stripe);checkSession(session,order,stripe);
  for(const fields of [{livemode:false},{amount_total:150000},{currency:'usd'},{metadata:{...metadata,quixo_tenant:op}}]){
    assert.throws(()=>checkSession({...session,...fields},order,stripe),{code:'LIVE_BILLING_MISMATCH'});
  }
  assert.throws(()=>checkOrderBinding({...order,merchant_id:'acct_other'},stripe));
  const service=createLiveCheckout({store:{},stripe,env:{}});
  await assert.rejects(service.checkout({tenantId:tenant,actorId:tenant,id:op}),{code:'LIVE_CHECKOUT_ON_HOLD'});
  assert.equal(createLiveStripe({STRIPE_LIVE_BILLING_KEY:'rk_test_fixture'}).configured(),false);
});
test('rollback persists the stop before contacting Stripe and can retry the unfinished expiry',async()=>{
  let held=false,expiry=false;
  const store={locked:async(_tenant,fn)=>fn(async sql=>{
    if(sql.startsWith('UPDATE dbo.management_live_release')){held=true;return [];}
    return [order];
  })};
  const broken={...stripe,merchant:async()=>{assert.equal(held,true);throw Error('offline');}};
  await assert.rejects(holdLiveCheckout({store,stripe:broken,tenantId:tenant}),/offline/);
  const remote={...stripe,request:async(method)=>{if(method==='POST'){expiry=true;}return {...session,status:expiry?'expired':'open'};}};
  assert.deepEqual(await holdLiveCheckout({store,stripe:remote,tenantId:tenant}),{checkoutOpen:false,session:'expired'});
});
test('live receiver authenticates the raw body with its own secret and keeps admission independent',async t=>{
  const secret='local-test-only',app=express();
  app.use(createLiveBillingWebhook({store:{},stripe,env:{MANAGEMENT_LK_LIVE_RECEIVER_ENABLED:'true',STRIPE_LIVE_WEBHOOK_SECRET:secret}}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
  const send=async(live,key)=>{
    const body=JSON.stringify({id:'evt_test',type:'other',object:'event',livemode:live,data:{object:{id:'obj_test',object:'other'}}});
    const time=Math.floor(Date.now()/1000);
    const mac=createHmac('sha256',key).update(time+'.'+body).digest('hex');
    return fetch('http://127.0.0.1:'+server.address().port,{method:'POST',body,
      headers:{'Content-Type':'application/json','Stripe-Signature':'t='+time+',v1='+mac}});
  };
  assert.equal((await send(true,'wrong')).status,400);
  assert.equal((await send(false,secret)).status,400);
  assert.equal((await send(true,secret)).status,200);
});
test('a paid invoice requires a matching captured payment and records a duplicate only once',async()=>{
  const invoice={object:'invoice',id:'in_fixture',livemode:true,currency:'lkr',billing_reason:'subscription_create',
    status:'paid',subtotal:150000,total:20000,amount_paid:20000,amount_due:20000,amount_remaining:0,customer:order.customer_id,
    parent:{subscription_details:{subscription:order.subscription_id,metadata}},status_transitions:{finalized_at:1750000000},
    lines:{has_more:false,data:[{quantity:1,amount:150000,currency:'lkr',pricing:{price_details:{price:order.price_id}},
      parent:{subscription_item_details:{subscription_item:'si_fixture',proration:false}},period:{start:1750000000,end:1752600000}}]}};
  const event={object:'event',id:'evt_fixture',type:'invoice.paid',livemode:true,data:{object:invoice}};
  const charge={id:'ch_fixture',livemode:true,paid:true,amount_refunded:0,disputed:false,payment_intent:'pi_fixture'};
  const objects={'events/evt_fixture':event,'checkout/sessions/cs_live_fixture':session,'invoices/in_fixture':invoice,
    'subscriptions/sub_fixture':{id:'sub_fixture',livemode:true,customer:order.customer_id,metadata,
      items:{data:[{id:'si_fixture',price:{id:order.price_id}}]}},
    'checkout/sessions/cs_live_fixture/line_items':{has_more:false,data:[{price:{id:order.price_id},quantity:1,amount_subtotal:150000,amount_total:20000}]},
    invoice_payments:{has_more:false,data:[{invoice:invoice.id,status:'paid',amount_paid:20000,payment:{payment_intent:'pi_fixture'}}]},
    'payment_intents/pi_fixture':{id:'pi_fixture',livemode:true,status:'succeeded',currency:'lkr',amount_received:20000,customer:order.customer_id,latest_charge:'ch_fixture'},
    'charges/ch_fixture':charge};
  let recorded=false,invoiceWritten=false;
  const store={read:async()=>[order],locked:async(_tenant,fn)=>fn(async sql=>{
    if(sql.startsWith('SELECT event_id')){return recorded?[{event_id:event.id}]:[];}
    if(sql.startsWith('SELECT * FROM dbo.management_live_orders')){return [order];}
    if(sql.startsWith('INSERT dbo.management_live_invoices')){invoiceWritten=true;}
    if(sql.startsWith('INSERT dbo.management_live_events')){recorded=true;}
    return [];
  })};
  const handle=createLiveEventHandler({store,stripe:{...stripe,request:async(_m,path)=>objects[path.slice(4)]}});
  charge.amount_refunded=1;
  await assert.rejects(handle(event),{code:'LIVE_BILLING_MISMATCH'});
  assert.equal(invoiceWritten,false);assert.equal(recorded,false);
  charge.amount_refunded=0;
  assert.deepEqual(await handle(event),{recorded:true});
  assert.equal(invoiceWritten,true);assert.deepEqual(await handle(event),{duplicate:true});
});

test('a live owner can end renewal during checkout hold and recover a lost response without a second update',async()=>{
  const periodEnd=1800000000, paidThrough=new Date(periodEnd*1000).toISOString();
  const params={tenantId:tenant,actorId:tenant,orderId:op,periodEnd,requestId:op};
  const sub={object:'subscription',id:order.subscription_id,livemode:true,customer:order.customer_id,metadata,
    status:'active',cancel_at_period_end:false,cancel_at:null,items:{data:[{price:order.price_id,current_period_end:periodEnd}]}};
  let active=true,permitted=true,failRead=false,writes=0;
  const audits=[];
  const sql=async statement=>{
    if(statement.startsWith('SELECT * FROM dbo.management_live_orders')) {return active?[{...order,paid_through:paidThrough}]:[];}
    if(statement.startsWith('SELECT TOP 1 id FROM dbo.management_live_orders')) {return [{id:op}];}
    if(statement.includes('FROM dbo.management_billing_audit')) {return audits;}
    if(statement.includes('FROM dbo.management_live_invoices')) {return [{invoice_id:'in_fixture',paid_minor:20000}];}
    return [];
  };
  const store={locked:async(_tenant,fn)=>fn(sql),assertActor:async()=>assert.ok(permitted,'membership expired'),
    audit:async(q,row)=>audits.push(row),inventory:async()=>[]};
  const remote={...stripe,request:async(method,path,body,key)=>{
    assert.equal(path,'/v1/subscriptions/'+order.subscription_id);
    if(method==='GET'){if(failRead){throw Error('offline');}return sub;}
    assert.equal(method,'POST');assert.deepEqual(body,{cancel_at:periodEnd,proration_behavior:'none'});
    assert.ok(key.includes(op));writes++;sub.cancel_at=body.cancel_at;
    throw Error('response lost after Stripe updated the subscription');
  }};
  const service=createLiveCheckout({store,stripe:remote,env:{QUIXO_LK_LIVE_TENANT_ID:tenant},now:()=>periodEnd*1000-86400000});
  const before=await service.summary(tenant);
  assert.equal(before.status,'active');assert.equal(before.checkoutOpen,false);
  assert.deepEqual(before.renewal,{state:'renewing',orderId:op,periodEnd});
  permitted=false;await assert.rejects(service.cancelRenewal(params),/membership expired/);permitted=true;
  await assert.rejects(service.cancelRenewal({...params,orderId:tenant}),{code:'LIVE_RENEWAL_CHANGED'});
  await assert.rejects(service.cancelRenewal({...params,periodEnd:periodEnd-1}),{code:'LIVE_RENEWAL_CHANGED'});
  await assert.rejects(service.cancelRenewal({...params,tenantId:op}),{code:'LIVE_BILLING_MISMATCH'});
  sub.customer='cus_other';
  await assert.rejects(service.cancelRenewal(params),{code:'LIVE_BILLING_MISMATCH'});sub.customer=order.customer_id;
  sub.schedule='sub_sched_fixture';await assert.rejects(service.cancelRenewal(params),{code:'LIVE_RENEWAL_CHANGED'});sub.schedule=null;
  assert.equal(writes,0);
  await assert.rejects(service.cancelRenewal(params),/response lost/);
  const confirmed=await service.cancelRenewal(params);
  assert.equal(confirmed.endsAt,periodEnd);assert.equal(confirmed.state,'ending');
  assert.deepEqual(await service.cancelRenewal(params),confirmed);
  const after=await service.summary(tenant);
  assert.deepEqual(after.renewal,confirmed);assert.equal(after.paidThrough,paidThrough);
  assert.deepEqual(after.invoices,before.invoices);assert.equal(writes,1);assert.equal(audits.length,1);
  failRead=true;
  const unavailable=await service.summary(tenant);
  assert.equal(unavailable.renewal.state,'unavailable');assert.deepEqual(unavailable.invoices,before.invoices);
  active=false;
  const ended=await service.summary(tenant);
  assert.equal(ended.renewal.state,'ended');assert.deepEqual(ended.invoices,before.invoices);
});

test('Sri Lanka market checkout rechecks eligibility inside both transactions and never uses a pilot discount',async()=>{
  const {hash}=await import('../src/api/managementBilling/contract.js');
  const inventory=[{propertyId:op,key:'property:'+op,label:'House'}];
  const env={MANAGEMENT_LK_LIVE_MARKET_ENABLED:'true',MANAGEMENT_LK_LIVE_RECEIVER_ENABLED:'true',
    STRIPE_LIVE_WEBHOOK_SECRET:'fixture',QUIXO_LK_LIVE_PROMOTION_ID:'promo_pilot'};
  let phase=0,allowSecond=false,reserved,creates=0,override=[];
  const q=async(statement,params)=>{
    if(statement.startsWith('SELECT checkout_open')){return override;}
    if(statement.includes('SELECT p.tenant_id')){return phase%2===1||allowSecond?[{tenant_id:tenant}]:[];}
    if(statement.startsWith('SELECT id,country_code')){return [{id:op,country_code:'LK'}];}
    if(statement.startsWith('SELECT * FROM dbo.management_live_orders WHERE tenant_id=@tenantId AND closed_at IS NULL')){return reserved?[reserved]:[];}
    if(statement.startsWith('INSERT dbo.management_live_orders')){
      reserved={...order,created_at:new Date(),subscription_id:null,session_id:null,customer_id:null,
        inventory_hash:params.inventoryHash,promo_id:params.promo,discount_minor:params.discount};
    }
    return [];
  };
  const store={locked:async(_tenant,fn)=>{phase++;return fn(q);},assertActor:async()=>{},inventory:async()=>inventory,account:async()=>null};
  const remote={...stripe,catalog:async()=>{},promotion:()=>assert.fail('Pilot promotion leaked'),request:async(method,path,body)=>{
    creates++;assert.equal(method,'POST');assert.equal(path,'/v1/checkout/sessions');
    assert.deepEqual(body.payment_method_types,['card']);assert.equal(body.allow_promotion_codes,false);
    return {...session,metadata:body.metadata,status:'open',amount_total:150000,url:'https://checkout.stripe.com/c/pay/fixture'};
  }};
  const service=createLiveCheckout({store,stripe:remote,env});
  const args={tenantId:tenant,actorId:tenant,id:op,inventoryHash:hash(inventory)};
  await assert.rejects(service.checkout(args),{code:'LIVE_CHECKOUT_ON_HOLD'});assert.equal(creates,0);
  allowSecond=true;assert.equal((await service.checkout(args)).sessionId,session.id);assert.equal(creates,1);
  assert.equal(reserved.promo_id,null);override=[{checkout_open:false}];
  await assert.rejects(service.checkout(args),{code:'LIVE_CHECKOUT_ON_HOLD'});assert.equal(creates,1);
});

test('initial invoice creation is acknowledged before Checkout completes without granting management access',async()=>{
  const event={id:'evt_initial',type:'invoice.created',livemode:true,data:{object:{
    id:'in_initial',object:'invoice',billing_reason:'subscription_create',metadata}}};
  const handle=createLiveEventHandler({store:{read:()=>assert.fail('No payment has been verified')},
    stripe:{...stripe,request:async()=>event}});
  assert.deepEqual(await handle(event),{ignored:true});
});
