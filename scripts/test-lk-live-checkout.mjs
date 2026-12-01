import {listenToSandboxDeliveries} from './listen-lk-sandbox-deliveries.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {completeStripeTestCheckout} from './complete-stripe-test-checkout.mjs';
import {createLiveCheckout,holdLiveCheckout} from '../src/api/managementBilling/liveCheckout.js';
import {createLiveEventHandler} from '../src/api/managementBilling/liveWebhook.js';
import {BILLING_ACCOUNT,BILLING_PRODUCT,hash} from '../src/api/managementBilling/contract.js';
import {stripeForm,objectId} from '../src/api/managementBilling/stripe.js';
import {baseMinor,pricingVersion} from '../src/api/managementBilling/liveCatalog.js';

// Discover the test account's LKR card minimum. Every successful probe is an
// uncaptured test authorization and is canceled before advancing the search.
async function minimumTestAmount(stripe,operation){
  const key=process.env.STRIPE_SANDBOX_SECRET_KEY;
  assert.match(key,/^(sk|rk)_test_/);
  await stripe.assertAccount();
  const accepts=async amount=>{
    const res=await fetch('https://api.stripe.com/v1/payment_intents',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+key,'Stripe-Version':'2026-09-30.endive',
        'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'quixo-min-'+operation+'-'+amount},
      body:stripeForm({amount,currency:'lkr',payment_method:'pm_card_visa',confirm:true,capture_method:'manual',
        automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata:{quixo_test:operation}}).toString()
    });
    const data=await res.json();
    if(!res.ok){
      if(data.error?.code!=='amount_too_small'){throw new Error('Minimum test probe: '+(data.error?.code||res.status));}
      return false;
    }
    assert.equal(data.livemode,false);assert.equal(data.metadata.quixo_test,operation);
    try{assert.equal(data.status,'requires_capture');assert.equal(data.amount_capturable,amount);}
    finally{const canceled=await stripe.request('POST','/v1/payment_intents/'+data.id+'/cancel',{},'quixo-min-cancel-'+data.id);
      assert.equal(canceled.status,'canceled');}
    return true;
  };
  let lo=0,hi=baseMinor;
  assert.ok(await accepts(hi),'The undiscounted LKR fee must meet the provider minimum');
  while(lo+1<hi){const mid=Math.floor((lo+hi)/2);if(await accepts(mid)){hi=mid;}else{lo=mid;}}
  return hi;
}

export async function verifyLivePathWithSandbox({store,tenantId,actorId,provider,operation}){
  const {stripe}=provider;
  const request=(...args)=>stripe.request(...args);
  const price=await provider.createPrice(pricingVersion);
  const minimum=await minimumTestAmount(stripe,operation);
  console.log('R5_SANDBOX_LKR_MINIMUM='+JSON.stringify({currency:'LKR',minimumMinor:minimum,method:'card_authorization'}));
  const collected=await request('POST','/v1/payment_intents',{amount:minimum,currency:'lkr',
    payment_method_types:['card'],payment_method:'pm_card_visa',confirm:true,metadata:{quixo_test:operation}},
  'quixo-min-collect-'+operation);
  assert.equal(collected.livemode,false);
  try{
    assert.equal(collected.status,'succeeded');assert.equal(collected.amount_received,minimum);
  }finally{
    if(collected.amount_received>0){
      const refund=await request('POST','/v1/refunds',{payment_intent:collected.id},'quixo-min-refund-'+operation);
      assert.equal(refund.amount,collected.amount_received);assert.equal(refund.status,'succeeded');
    }
  }
  console.log('R5_SANDBOX_LKR_CARD_CAPTURE='+JSON.stringify({minimumMinor:minimum,testCaptureAndRefund:true}));
  const coupon=await request('POST','/v1/coupons',{currency:'lkr',amount_off:baseMinor-minimum,duration:'once',
    max_redemptions:1,applies_to:{products:[BILLING_PRODUCT]},metadata:{quixo_test:operation}},'quixo-coupon-'+operation);
  let promo,listener;
  try{
    promo=await request('POST','/v1/promotion_codes',{promotion:{type:'coupon',coupon:coupon.id},max_redemptions:1,
      metadata:{quixo_test:operation}},'quixo-code-'+operation);
    const adapter={accountId:BILLING_ACCOUNT,priceId:price,productId:BILLING_PRODUCT,livemode:false,configured:()=>true,
      merchant:stripe.assertAccount,catalog:async()=>{await stripe.assertAccount();const p=await request('GET','/v1/prices/'+price);
        assert.equal(p.livemode,false);assert.equal(p.active,true);assert.equal(p.metadata.pricing_version,pricingVersion);},
      promotion:async id=>{assert.equal(id,promo.id);return {amountOff:coupon.amount_off};},
      request:(method,path,body,key)=>request(method,path,method==='POST'&&path==='/v1/checkout/sessions'?
        {...body,customer:provider.customer}:body,key)};
    const env={QUIXO_LK_LIVE_TENANT_ID:tenantId,MANAGEMENT_LK_LIVE_RECEIVER_ENABLED:'true',
      STRIPE_LIVE_WEBHOOK_SECRET:'disposable-test-fixture'};
    const service=createLiveCheckout({store,stripe:adapter,env});
    const handle=createLiveEventHandler({store,stripe:adapter});
    const params={tenantId,actorId,id:randomUUID(),inventoryHash:hash(await store.inventory(tenantId))};
    await assert.rejects(service.checkout(params),{code:'LIVE_CHECKOUT_ON_HOLD'});
    await store.read('INSERT dbo.management_live_release(tenant_id,checkout_open) VALUES(@tenantId,1)',{tenantId});
    const first=await service.checkout(params);
    assert.deepEqual(await service.checkout({...params,id:randomUUID()}),first);
    const stopped=await holdLiveCheckout({store,stripe:adapter,tenantId});
    assert.equal(stopped.session,'expired');
    await assert.rejects(service.checkout(params),{code:'LIVE_CHECKOUT_ON_HOLD'});
    // Reopen only this disposable DB fixture to exercise a completed payment
    // crossing a second rollback, with invoice.paid delivered before checkout.
    await store.read('UPDATE dbo.management_live_release SET checkout_open=1 WHERE tenant_id=@tenantId',{tenantId});
    assert.equal((await service.checkout(params)).requiresNewSession,true);
    // Reserve the one-use promotion for the checkout that actually collects the test payment.
    env.QUIXO_LK_LIVE_PROMOTION_ID=promo.id;
    const finalId=randomUUID();
    listener=await listenToSandboxDeliveries({workspace:tenantId,operation:finalId});
    const checkout=await service.checkout({...params,id:finalId});
    const read=(path,args)=>request('GET','/v1/'+path,args);
    try{
      await completeStripeTestCheckout(checkout.url);
    }catch(error){
      // A delayed redirect can show a validation notice after a successful submission.
      // Consult this fixture's provider records before deciding the result. Never resubmit.
      const current=await read('checkout/sessions/'+checkout.sessionId);
      const payments=await read('payment_intents',{customer:provider.customer,limit:10});
      const result=payments.data.map(payment=>({amount:payment.amount,status:payment.status,
        error:payment.last_payment_error?.code??null,decline:payment.last_payment_error?.decline_code??null}));
      console.log('R5_SANDBOX_CHECKOUT_READBACK='+JSON.stringify({amount:current.amount_total,status:current.status,
        payment:current.payment_status,intents:result}));
      if(current.status!=='complete'||current.payment_status!=='paid'){throw error;}
    }
    let session;
    for(let i=0;i<25;i++){
      session=await read('checkout/sessions/'+checkout.sessionId);
      if(session.payment_status==='paid'){break;}await delay(800);
    }
    assert.equal(session.payment_status,'paid');assert.equal(session.amount_total,minimum);
    const sub=await read('subscriptions/'+objectId(session.subscription));
    const invoice=objectId(sub.latest_invoice);
    assert.equal((await holdLiveCheckout({store,stripe:adapter,tenantId})).session,'complete');
    const eventFor=async(type,id)=>{
      for(let i=0;i<20;i++){
        const page=await read('events',{type,limit:100});
        const e=page.data.find(e=>e.data.object.id===id);
        if(e){return e;}await delay(1000);
      }throw Error('Sandbox event unavailable: '+type);
    };
    const paid=await eventFor('invoice.paid',invoice);
    await listener.verify(paid);
    await handle(paid);
    assert.equal((await handle(paid)).duplicate,true);
    const completed=await eventFor('checkout.session.completed',session.id);
    await listener.verify(completed);await handle(completed);
    const status=await service.summary(tenantId);
    assert.equal(status.invoices.length,1);assert.equal(Number(status.invoices[0].paid_minor),minimum);
    assert.equal(status.status,'active');assert.equal(status.checkoutOpen,false);
    await assert.rejects(service.checkout(params),{code:'LIVE_CHECKOUT_ON_HOLD'});
    console.log('R5_LIVE_PATH_SANDBOX_PASS='+JSON.stringify({minimumMinor:minimum,currency:'LKR',discountMinor:baseMinor-minimum,
      signedDeliveries:2,invoiceReconciled:true,duplicateSuppressed:true,openCheckoutExpired:true,inFlightPaymentRecorded:true}));
  }finally{
    if(listener){await listener.stop();}
    if(promo){await request('POST','/v1/promotion_codes/'+promo.id,{active:false},'quixo-code-close-'+operation);}
    await request('DELETE','/v1/coupons/'+coupon.id,{},'quixo-coupon-close-'+operation);
  }
}
