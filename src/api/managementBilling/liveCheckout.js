import {checkoutAdmission,marketOpen} from './liveAdmission.js';
import {readCustomerComp} from './customerComplimentary.js';
import {requireSettledDues,requireNoOtherSubscription} from './reactivation.js';
import {baseMinor,pricingVersion} from './liveCatalog.js';
import {hash,identifier,problem} from './contract.js';
import {liveMismatch,liveWorkspace} from './liveStripe.js';
import {objectId} from './stripe.js';

export const liveOrder = async(q,tenantId) => (await q(
  'SELECT * FROM dbo.management_live_orders WHERE tenant_id=@tenantId AND closed_at IS NULL',{tenantId}))[0];

const hold = () => problem(409,'LIVE_CHECKOUT_ON_HOLD','New paid checkouts are on hold.');
const reviewedInventory = async(store,q,tenantId)=>{
  const items=await store.inventory(tenantId,q);
  const properties=await q('SELECT id,country_code FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
  const markets=new Map(properties.map(p=>[identifier(p.id),p.country_code]));
  if(items.some(i=>markets.get(identifier(i.propertyId))!=='LK')){throw liveMismatch();}
  return items;
};

async function quotedDiscount(stripe,promo,quantity){
  if(!promo||!quantity){return 0;}
  const terms=await stripe.promotion(promo);
  const total=quantity*baseMinor;
  const discount=terms.amountOff??Math.round(total*terms.percentOff/100);
  if(!Number.isSafeInteger(discount)||discount<=0||discount>=total){throw liveMismatch();}
  return discount;
}

async function priorCustomer(q,tenantId,stripe){
  const history=await q(`SELECT * FROM dbo.management_live_orders WHERE tenant_id=@tenantId AND closed_at IS NOT NULL
    AND subscription_id IS NOT NULL ORDER BY created_at DESC`,{tenantId});
  for(const previous of history){
    checkOrderBinding(previous,stripe);
    const account={market:'LK',risk_hold:previous.risk_hold,stripe_account_id:previous.merchant_id,
      stripe_customer_id:previous.customer_id,stripe_subscription_id:previous.subscription_id,subscription_status:'canceled'};
    await requireSettledDues(stripe,account);
    await requireNoOtherSubscription(stripe,account);
  }
  return history[0]?.customer_id??null;
}

export function checkOrderBinding(order,stripe) {
  if(order.merchant_id!==stripe.accountId||order.product_id!==stripe.productId||order.price_id!==stripe.priceId){
    throw liveMismatch();
  }
}

export function checkSession(session,order,stripe) {
  if(session?.object!=='checkout.session'||session.livemode!==stripe.livemode||session.mode!=='subscription'||
    !session.id?.startsWith(stripe.livemode?'cs_live_':'cs_test_')||(order.session_id&&session.id!==order.session_id)||
    session.metadata?.quixo_operation!==identifier(order.id)||session.metadata?.quixo_tenant!==identifier(order.tenant_id)||
    session.metadata?.inventory_hash!==order.inventory_hash||session.currency!=='lkr'||
    session.amount_subtotal!==order.quantity*baseMinor||session.amount_total!==order.quantity*baseMinor-Number(order.discount_minor)){
    throw liveMismatch();
  }
}

async function readLiveRenewal(order,stripe) {
  checkOrderBinding(order,stripe);
  if (!/^sub_[A-Za-z0-9]+$/.test(order.subscription_id) || !order.customer_id) {throw liveMismatch();}
  await stripe.merchant();
  const sub=await stripe.request('GET','/v1/subscriptions/'+order.subscription_id);
  const item=sub.items?.data?.[0];
  const periodEnd=item?.current_period_end ?? sub.current_period_end;
  if (sub.object!=='subscription' || sub.id!==order.subscription_id || sub.livemode!==stripe.livemode ||
      objectId(sub.customer)!==order.customer_id || sub.metadata?.quixo_tenant!==identifier(order.tenant_id) ||
      sub.metadata?.quixo_operation!==identifier(order.id) || sub.items?.data?.length!==1 || sub.items.has_more ||
      objectId(item?.price)!==order.price_id || !Number.isSafeInteger(periodEnd) || periodEnd<=0) {throw liveMismatch();}
  const orderId=identifier(order.id);
  if (sub.status==='canceled') {return {state:'ended',orderId};}
  if (sub.cancel_at || sub.cancel_at_period_end===true) {
    const endsAt=sub.cancel_at ?? periodEnd;
    if (!Number.isSafeInteger(endsAt) || endsAt<=0) {throw liveMismatch();}
    return {state:'ending',orderId,periodEnd,endsAt};
  }
  if (sub.schedule || sub.cancel_at_period_end!==false || !['active','past_due','unpaid','trialing'].includes(sub.status)) {
    return {state:'unavailable'};
  }
  return {state:'renewing',orderId,periodEnd};
}

export function createLiveCheckout({store,stripe,env,now=Date.now}) {
  const receiptSummary=async tenantId=>store.locked(tenantId,async q=>{
    const admission=await checkoutAdmission(store,q,tenantId,env);
    const order=await liveOrder(q,tenantId);
    const items=await store.inventory(tenantId,q);
    const lastOrder=order || (await q(`SELECT TOP 1 id FROM dbo.management_live_orders
      WHERE tenant_id=@tenantId AND closed_at IS NOT NULL AND subscription_id IS NOT NULL ORDER BY closed_at DESC,id`,{tenantId}))[0];
    const invoices=lastOrder?await q('SELECT invoice_id,paid_minor,currency,period_end FROM dbo.management_live_invoices WHERE order_id=@id ORDER BY period_end DESC',{id:lastOrder.id}):[];
    const discount=order?Number(order.discount_minor):admission&&liveWorkspace(tenantId,env)?
      await quotedDiscount(stripe,env.QUIXO_LK_LIVE_PROMOTION_ID,items.length):0;
    let renewal=null;
    if (order?.subscription_id) {
      // A provider outage must not hide previously verified receipts or paid access.
      try {renewal=await readLiveRenewal(order,stripe);} catch {renewal={state:'unavailable'};}
    } else if (!order && lastOrder) {renewal={state:'ended'};}
    return {mode:'live',marketCheckout:!liveWorkspace(tenantId,env),resumeCheckout:Boolean(order&&!order.subscription_id&&!order.risk_hold&&order.inventory_hash===hash(items)),renewal,discountMinor:discount,firstTotalMinor:items.length*baseMinor-discount,checkoutOpen:Boolean(admission&&env.MANAGEMENT_LK_LIVE_RECEIVER_ENABLED==='true'&&stripe.configured()&&env.STRIPE_LIVE_WEBHOOK_SECRET),
      inventoryHash:hash(items),inventoryQuantity:items.length,baseMinor,status:order?.risk_hold?'review_required':
        order?.paid_through&&new Date(order.paid_through).getTime()>now()?'active':order?.grace_started_at&&new Date(order.grace_started_at).getTime()+7*86400000>now()?'grace':order?'awaiting_payment':'pending',
      paidThrough:order?.paid_through??null,invoices};
  });
  const checkout=async({tenantId,actorId,id,inventoryHash})=>{
    tenantId=identifier(tenantId);actorId=identifier(actorId);id=identifier(id);
    if((!liveWorkspace(tenantId,env)&&!marketOpen(env))||env.MANAGEMENT_LK_LIVE_RECEIVER_ENABLED!=='true'||!stripe.configured()||!env.STRIPE_LIVE_WEBHOOK_SECRET){throw hold();}
    // Commit the operation identity before contacting Stripe. A failed SQL commit
    // after session creation can then recover using exactly the same provider key.
    const operation=await store.locked(tenantId,async q=>{
      await store.assertActor(q,tenantId,actorId);
      if(!await checkoutAdmission(store,q,tenantId,env)||(await readCustomerComp(q,tenantId))?.active){throw hold();}
      const inventory=await reviewedInventory(store,q,tenantId);
      if(!inventory.length||hash(inventory)!==inventoryHash){throw problem(409,'LIVE_STOCK_CHANGED','Review the current dwelling count before checkout.');}
      const existing=await liveOrder(q,tenantId);
      if(existing){
        checkOrderBinding(existing,stripe);
        if(existing.inventory_hash!==inventoryHash||existing.risk_hold||existing.subscription_id){throw liveMismatch();}
        return identifier(existing.id);
      }
      await stripe.catalog();
      const sandbox=await store.account(tenantId,q);
      if(sandbox?.stripe_subscription_id||sandbox?.risk_hold){
        throw problem(409,'LIVE_SCOPE_REVIEW','Review the existing workspace billing account before live enrollment.');
      }
      const customer=await priorCustomer(q,tenantId,stripe);
      const promo=liveWorkspace(tenantId,env)?env.QUIXO_LK_LIVE_PROMOTION_ID||null:null;
      const discount=await quotedDiscount(stripe,promo,inventory.length);
      await q(`INSERT dbo.management_live_orders
        (id,tenant_id,actor_id,merchant_id,product_id,price_id,quantity,inventory_hash,promo_id,discount_minor,customer_id)
        VALUES (@id,@tenantId,@actorId,@merchant,@product,@price,@quantity,@inventoryHash,@promo,@discount,@customer)`,
      {id,tenantId,actorId,merchant:stripe.accountId,product:stripe.productId,price:stripe.priceId,quantity:inventory.length,inventoryHash,promo,discount,customer});
      return id;
    });
    return store.locked(tenantId,async q=>{
      await store.assertActor(q,tenantId,actorId);
      if(!await checkoutAdmission(store,q,tenantId,env)||(await readCustomerComp(q,tenantId))?.active){throw hold();}
      const order=await liveOrder(q,tenantId);
      if(!order||identifier(order.id)!==operation||order.subscription_id||order.risk_hold){throw liveMismatch();}
      checkOrderBinding(order,stripe);
      if(hash(await reviewedInventory(store,q,tenantId))!==order.inventory_hash){throw liveMismatch();}
      await stripe.catalog();
      let session;
      if(order.session_id){session=await stripe.request('GET','/v1/checkout/sessions/'+order.session_id);}
      else{
        // Never recreate an uncertain provider write after its idempotency window.
        if(now()-new Date(order.created_at).getTime()>=23*3600000){throw liveMismatch();}
        if(order.customer_id&&await priorCustomer(q,tenantId,stripe)!==order.customer_id){throw liveMismatch();}
        const metadata={quixo_operation:operation,quixo_tenant:tenantId,inventory_hash:order.inventory_hash,pricing_version:pricingVersion};
        const origin='https://app.quixo.homes/dashboard/subscription';
        session=await stripe.request('POST','/v1/checkout/sessions',{
          mode:'subscription',payment_method_types:['card'],...(order.customer_id?{customer:order.customer_id}:{}),line_items:[{price:order.price_id,quantity:order.quantity}],
          integration_identifier:'quixo_homes_management_xmptkrva',metadata,subscription_data:{metadata},
          adaptive_pricing:{enabled:false},automatic_tax:{enabled:false},
          ...(order.promo_id?{discounts:[{promotion_code:order.promo_id}]}:{allow_promotion_codes:false}),
          success_url:origin+'?checkout=returned',cancel_url:origin+'?checkout=cancelled'
        },'quixo-lk-checkout-'+operation);
      }
      checkSession(session,order,stripe);
      if(session.status==='expired'){
        await q('UPDATE dbo.management_live_orders SET closed_at=SYSUTCDATETIME() WHERE id=@id AND subscription_id IS NULL',{id:operation});
        return {requiresNewSession:true};
      }
      if(session.status!=='open'){return {awaitingPaymentConfirmation:true};}
      const url=new URL(session.url);
      if(url.origin!=='https://checkout.stripe.com'||url.username||url.password){throw liveMismatch();}
      await q('UPDATE dbo.management_live_orders SET session_id=@session WHERE id=@id',{id:operation,session:session.id});
      return {url:session.url,sessionId:session.id};
    });
  };
  const cancelRenewal=async({tenantId,actorId,orderId,periodEnd,requestId})=>{
    tenantId=identifier(tenantId);actorId=identifier(actorId);orderId=identifier(orderId);requestId=identifier(requestId);
    if (!Number.isSafeInteger(periodEnd) || periodEnd<=0) {throw problem(400,'LIVE_PERIOD_INVALID','Review the renewal date again.');}
    return store.locked(tenantId,async q=>{
      await store.assertActor(q,tenantId,actorId);
      const order=await liveOrder(q,tenantId);
      const changed=()=>problem(409,'LIVE_RENEWAL_CHANGED','The subscription or renewal date has changed. Refresh and review it again.');
      if(order&&identifier(order.tenant_id)!==tenantId){throw liveMismatch();}
      if (!order?.subscription_id || identifier(order.id)!==orderId) {throw changed();}
      let renewal=await readLiveRenewal(order,stripe);
      if (renewal.periodEnd!==periodEnd || periodEnd*1000<=now()) {throw changed();}
      if (renewal.state==='renewing') {
        // Pin the reviewed instant so a retry at rollover cannot cancel a different month.
        await stripe.request('POST','/v1/subscriptions/'+order.subscription_id,
          {cancel_at:periodEnd,proration_behavior:'none'},'quixo-lk-cancel-'+orderId+'-'+periodEnd+'-'+requestId);
        renewal=await readLiveRenewal(order,stripe);
      }
      if (renewal.state!=='ending' || renewal.endsAt!==periodEnd) {throw changed();}
      const [logged]=await q(`SELECT TOP 1 resource_id FROM dbo.management_billing_audit
        WHERE tenant_id=@tenantId AND action='live.renewal_ending' AND resource_id=@orderId AND current_hash=@digest`,
        {tenantId,orderId,digest:hash({periodEnd})});
      if (!logged) {
        await store.audit(q,{tenantId,actorId,action:'live.renewal_ending',resourceId:orderId,current:{periodEnd},
          reason:'Workspace administrator confirmed the subscription end date with Stripe.'});
      }
      return renewal;
    });
  };
  return {summary:receiptSummary,checkout,cancelRenewal};
}

export async function recordLiveSession(q,order,session,stripe) {
  checkSession(session,order,stripe);
  const customer=objectId(session.customer),subscription=objectId(session.subscription);
  if(!/^cus_[a-zA-Z0-9]+$/.test(customer||'')||!/^sub_[a-zA-Z0-9]+$/.test(subscription||'')||
    (order.customer_id&&order.customer_id!==customer)||(order.subscription_id&&order.subscription_id!==subscription)){
    throw liveMismatch();
  }
  await q(`UPDATE dbo.management_live_orders SET session_id=@session,customer_id=@customer,subscription_id=@subscription
    WHERE id=@id`,{session:session.id,customer,subscription,id:order.id});
  return {...order,session_id:session.id,customer_id:customer,subscription_id:subscription};
}

// Commit the admission stop first. A retry can finish expiry after a provider
// outage, and signed events continue to settle through their own route.
export async function holdLiveCheckout({store,stripe,tenantId}) {
  await store.locked(tenantId,q=>q(`UPDATE dbo.management_live_release SET checkout_open=0 WHERE tenant_id=@tenantId;
    IF @@ROWCOUNT=0 INSERT dbo.management_live_release(tenant_id,checkout_open) VALUES(@tenantId,0)`,{tenantId}));
  return store.locked(tenantId,async q=>{
    const order=await liveOrder(q,tenantId);
    if(!order){return {checkoutOpen:false,session:'none'};}
    checkOrderBinding(order,stripe);
    if(!order.session_id){return {checkoutOpen:false,session:'pending_provider_reconciliation'};}
    await stripe.merchant();
    const path='/v1/checkout/sessions/'+order.session_id;
    let session=await stripe.request('GET',path);
    checkSession(session,order,stripe);
    if(session.status==='open'){
      await stripe.request('POST',path+'/expire',{},'quixo-lk-expire-'+identifier(order.id));
      session=await stripe.request('GET',path);
      checkSession(session,order,stripe);
    }
    if(!['expired','complete'].includes(session.status)){throw liveMismatch();}
    return {checkoutOpen:false,session:session.status};
  });
}
