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

// Find the first collectible LKR amount in this sandbox. Each accepted card
// payment is immediately refunded. Keep the provider error code, never its payload.
async function minimumTestAmount(stripe,operation){
  const key=process.env.STRIPE_SANDBOX_SECRET_KEY;
  assert.match(key,/^(sk|rk)_test_/);
  await stripe.assertAccount();
  const accepts=async amount=>{
    const response=await fetch('https://api.stripe.com/v1/payment_intents',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+key,'Stripe-Version':'2026-09-30.endive',
        'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'quixo-min-captured-'+operation+'-'+amount},
      body:stripeForm({amount,currency:'lkr',payment_method:'pm_card_visa',confirm:true,capture_method:'automatic',
        automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata:{quixo_test:operation}}).toString()
    });
    const payment=await response.json();
    if(!response.ok){
      if(payment.error?.code==='amount_too_small'){return false;}
      throw Error('Sandbox minimum capture: '+[response.status,payment.error?.type,payment.error?.code,payment.error?.param].join(' '));
    }
    assert.equal(payment.livemode,false);assert.equal(payment.metadata.quixo_test,operation);
    try{
      assert.equal(payment.status,'succeeded');assert.equal(payment.amount_received,amount);
    }finally{
      if(payment.amount_received>0){
        const refund=await stripe.request('POST','/v1/refunds',{payment_intent:payment.id},'quixo-min-refund-'+payment.id);
        assert.equal(refund.amount,payment.amount_received);assert.equal(refund.status,'succeeded');
      }
    }
    return true;
  };
  // Start near the observed authorization threshold. Both adjacent amounts
  // are independently checked, so a later change in exchange rate is covered.
  let lo=0,hi=baseMinor;
  const anchor=16481;
  if(await accepts(anchor)){
    hi=anchor;
    if(!await accepts(anchor-1)){return anchor;}
    hi=anchor-1;
  }else{
    lo=anchor;
    for(let step=1;;step*=2){
      const candidate=Math.min(baseMinor,anchor+step);
      if(await accepts(candidate)){hi=candidate;break;}
      assert.ok(candidate<baseMinor,'The approved base fee must exceed the sandbox capture minimum');
      lo=candidate;
    }
  }
  while(lo+1<hi){
    const mid=Math.floor((lo+hi)/2);
    if(await accepts(mid)){hi=mid;}else{lo=mid;}
  }
  return hi;
}

export async function verifyLivePathWithSandbox({store,tenantId,actorId,provider,operation}){
  const {stripe}=provider;
  const request=(...args)=>stripe.request(...args);
  const price=await provider.createPrice(pricingVersion);
  const minimum=await minimumTestAmount(stripe,operation);
  console.log('R5_SANDBOX_LKR_MINIMUM='+JSON.stringify({currency:'LKR',minimumMinor:minimum,method:'captured_and_refunded'}));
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
    assert.equal(status.renewal.state,'renewing');
    const cancel={tenantId,actorId,orderId:status.renewal.orderId,periodEnd:status.renewal.periodEnd,requestId:randomUUID()};
    const ending=await service.cancelRenewal(cancel);
    assert.equal(ending.endsAt,cancel.periodEnd);
    assert.deepEqual(await service.cancelRenewal(cancel),ending);
    const afterCancellation=await service.summary(tenantId);
    assert.equal(afterCancellation.renewal.state,'ending');assert.equal(afterCancellation.status,'active');
    assert.deepEqual(afterCancellation.paidThrough,status.paidThrough);
    console.log('PASS: owner cancellation at the reviewed renewal date with checkout on hold and paid access retained');
    console.log('R5_LIVE_PATH_SANDBOX_PASS='+JSON.stringify({minimumMinor:minimum,currency:'LKR',discountMinor:baseMinor-minimum,
      signedDeliveries:2,invoiceReconciled:true,duplicateSuppressed:true,openCheckoutExpired:true,inFlightPaymentRecorded:true}));
  }finally{
    if(listener){await listener.stop();}
    if(promo){await request('POST','/v1/promotion_codes/'+promo.id,{active:false},'quixo-code-close-'+operation);}
    await request('DELETE','/v1/coupons/'+coupon.id,{},'quixo-coupon-close-'+operation);
  }
}
