import {baseMinor,pricingVersion} from './liveCatalog.js';
import {identifier,problem} from './contract.js';
import {checkOrderBinding,checkSession,recordLiveSession} from './liveCheckout.js';
import {liveMismatch} from './liveStripe.js';
import {firstRenewalFailure,invoiceSubscription,objectId} from './stripe.js';
import {applyLocalRenewal,issuedLocalReceipt} from './localRenewal.js';

export const liveBillingEvents=Object.freeze(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired',
  'invoice.created','invoice.paid','invoice.payment_failed','customer.subscription.deleted','charge.refunded','charge.dispute.created']);
const supported=new Set(liveBillingEvents);

async function verifyPaidIntent(stripe,invoice) {
  const receipts=await stripe.request('GET','/v1/invoice_payments',{invoice:invoice.id,status:'paid',limit:2});
  const entry=receipts.data?.[0],id=objectId(entry?.payment?.payment_intent);
  if(receipts.has_more!==false||receipts.data?.length!==1||entry.status!=='paid'||objectId(entry.invoice)!==invoice.id||
    entry.amount_paid!==invoice.amount_paid||!/^pi_[a-zA-Z0-9]+$/.test(id||'')){throw liveMismatch();}
  const intent=await stripe.request('GET','/v1/payment_intents/'+id);
  if(intent.id!==id||intent.livemode!==stripe.livemode||intent.status!=='succeeded'||intent.currency!=='lkr'||
    intent.amount_received!==invoice.amount_paid||objectId(intent.customer)!==objectId(invoice.customer)){throw liveMismatch();}
  const chargeId=objectId(intent.latest_charge);
  if(!/^ch_[a-zA-Z0-9]+$/.test(chargeId||'')){throw liveMismatch();}
  const charge=await stripe.request('GET','/v1/charges/'+chargeId);
  if(charge.id!==chargeId||charge.livemode!==stripe.livemode||objectId(charge.payment_intent)!==id||
    charge.paid!==true||charge.amount_refunded!==0||charge.disputed!==false){throw liveMismatch();}
  return id;
}

async function reconcileInvoice({store,q,stripe,order,session,invoiceId,type}) {
  if(!/^in_[a-zA-Z0-9]+$/.test(invoiceId||'')){throw liveMismatch();}
  const read=id=>stripe.request('GET','/v1/invoices/'+id);
  const inv=await read(invoiceId);
  if(inv.id!==invoiceId||inv.object!=='invoice'||inv.livemode!==stripe.livemode||inv.currency!=='lkr'||
    invoiceSubscription(inv)!==order.subscription_id||objectId(inv.customer)!==order.customer_id){throw liveMismatch();}
  const initial=inv.billing_reason==='subscription_create';
  if(!initial&&inv.billing_reason!=='subscription_cycle'){throw liveMismatch();}
  const sub=await stripe.request('GET','/v1/subscriptions/'+order.subscription_id);
  const item=sub.items?.data?.[0];
  if(sub.id!==order.subscription_id||sub.livemode!==stripe.livemode||objectId(sub.customer)!==order.customer_id||
    sub.metadata?.quixo_operation!==identifier(order.id)||sub.items?.data?.length!==1||
    objectId(item?.price)!==order.price_id){throw liveMismatch();}
  const account={...order,stripe_account_id:stripe.accountId,stripe_price_id:order.price_id,stripe_customer_id:order.customer_id,
    stripe_subscription_id:order.subscription_id,stripe_item_id:item.id,market:'LK',pricing_version_id:pricingVersion};
  if(inv.status==='draft'&&!initial&&type==='invoice.created'){
    await applyLocalRenewal({store,q,stripe,account,loadInvoice:read,invoiceId,binding:stripe});
    return;
  }
  if(inv.status!=='paid'){
    if(type==='invoice.payment_failed'&&!initial&&order.paid_through&&sub.status==='past_due'&&objectId(sub.latest_invoice)===inv.id){
      const anchor=await firstRenewalFailure({stripe,invoice:inv,account});
      if(anchor){
        await q(`UPDATE dbo.management_live_orders SET grace_started_at=CASE WHEN grace_invoice_id=@invoiceId AND grace_started_at<@at
          THEN grace_started_at ELSE @at END,grace_invoice_id=@invoiceId WHERE id=@id`,{id:order.id,at:new Date(anchor),invoiceId});
      }
    }
    return;
  }
  const existing=(await q('SELECT order_id FROM dbo.management_live_invoices WHERE invoice_id=@invoiceId',{invoiceId}))[0];
  if(existing){if(identifier(existing.order_id)!==identifier(order.id)){throw liveMismatch();}return;}
  let discount=0;
  const lines=inv.lines?.data||[];
  const line=lines.find(l=>objectId(l.pricing?.price_details?.price)===order.price_id);
  if(inv.lines?.has_more!==false||!line||line.currency!=='lkr'||line.quantity!==order.quantity||
    line.amount!==order.quantity*baseMinor||line.parent?.subscription_item_details?.subscription_item!==item.id||
    line.parent.subscription_item_details.proration!==false||!Number.isSafeInteger(line.period?.end)||
    !Number.isSafeInteger(line.period?.start)||line.period.end<=line.period.start){throw liveMismatch();}
  if(initial){
    discount=Number(order.discount_minor);
    checkSession(session,order,stripe);
    if(session.status!=='complete'||session.payment_status!=='paid'||lines.length!==1||
      (session.invoice&&objectId(session.invoice)!==inv.id)||session.total_details?.amount_discount!==discount||
      (order.promo_id&&objectId(session.discounts?.[0]?.promotion_code)!==order.promo_id)||
      inv.subtotal!==line.amount||inv.total!==line.amount-discount){throw liveMismatch();}
    const items=await stripe.request('GET','/v1/checkout/sessions/'+session.id+'/line_items',{limit:2});
    const checked=items.data?.[0];
    if(items.has_more!==false||items.data?.length!==1||objectId(checked.price)!==order.price_id||
      checked.quantity!==order.quantity||checked.amount_subtotal!==line.amount||checked.amount_total!==inv.total){throw liveMismatch();}
  }else{
    if(issuedLocalReceipt(inv,account,stripe).invoiceTotalMinor!==inv.total){throw liveMismatch();}
  }
  if(!Number.isSafeInteger(inv.total)||inv.total<=0||inv.amount_paid!==inv.total||inv.amount_due!==inv.total||
    inv.amount_remaining!==0||!inv.status_transitions?.finalized_at){throw liveMismatch();}
  const payment=await verifyPaidIntent(stripe,inv);
  const end=new Date(line.period.end*1000);
  await q(`INSERT dbo.management_live_invoices(invoice_id,order_id,currency,subtotal_minor,discount_minor,paid_minor,payment_intent_id,period_end)
    VALUES(@invoiceId,@id,'lkr',@subtotal,@discount,@paid,@payment,@end);
    UPDATE dbo.management_live_orders SET paid_through=CASE WHEN paid_through IS NULL OR paid_through<@end THEN @end ELSE paid_through END
    ,grace_started_at=CASE WHEN grace_invoice_id=@invoiceId THEN NULL ELSE grace_started_at END,
    grace_invoice_id=CASE WHEN grace_invoice_id=@invoiceId THEN NULL ELSE grace_invoice_id END WHERE id=@id`,{invoiceId,id:order.id,subtotal:inv.subtotal,discount,paid:inv.amount_paid,payment,end});
}

export function createLiveEventHandler({store,stripe}) {
  return async event=>{
    if(!supported.has(event.type)){return {ignored:true};}
    await stripe.merchant();
    const saved=await stripe.request('GET','/v1/events/'+event.id);
    const obj=saved.data?.object;
    if(saved.id!==event.id||saved.type!==event.type||saved.livemode!==stripe.livemode||
      (saved.account??null)!==(event.account??null)||obj?.id!==event.data.object.id||
      obj.object!==event.data.object.object){throw liveMismatch();}
    // Initial invoices contain the reviewed base fee. Their creation can arrive before
    // Checkout finishes. Only the later verified paid event grants access.
    if(event.type==='invoice.created'&&obj.object==='invoice'&&obj.billing_reason==='subscription_create'){
      return {ignored:true};
    }
    let op=obj.metadata?.quixo_operation||obj.parent?.subscription_details?.metadata?.quixo_operation;
    const subId=obj.object==='invoice'?invoiceSubscription(obj):obj.object==='subscription'?obj.id:objectId(obj.subscription);
    const risk=event.type==='charge.refunded'||event.type==='charge.dispute.created';
    let customer=objectId(obj.customer);
    if(event.type==='charge.dispute.created'){
      const chargeId=objectId(obj.charge);
      if(!/^ch_[A-Za-z0-9]+$/.test(chargeId||'')){throw liveMismatch();}
      customer=objectId((await stripe.request('GET','/v1/charges/'+chargeId)).customer);
    }
    if(!op&&!subId&&!risk){return {ignored:true};}
    if(op&&!/^[0-9a-f-]{36}$/i.test(op)){return {ignored:true};}
    const row=(await store.read(`SELECT id,tenant_id FROM dbo.management_live_orders
      WHERE id=TRY_CONVERT(uniqueidentifier,@op) OR subscription_id=@sub OR (@risk=1 AND customer_id=@customer)`,
    {op:op||null,sub:subId||null,risk:risk?1:0,customer:customer||null}))[0];
    if(!row){return {ignored:true};}
    return store.locked(identifier(row.tenant_id),async q=>{
      if((await q('SELECT event_id FROM dbo.management_live_events WHERE event_id=@eid',{eid:event.id})).length){return {duplicate:true};}
      let [order]=await q('SELECT * FROM dbo.management_live_orders WHERE id=@id',{id:row.id});
      checkOrderBinding(order,stripe);
      if(op&&identifier(order.id)!==op.toLowerCase()){throw liveMismatch();}
      if(risk){
        if(!customer||order.customer_id!==customer){throw liveMismatch();}
        await q('UPDATE dbo.management_live_orders SET risk_hold=1 WHERE tenant_id=@tenant AND merchant_id=@merchant AND customer_id=@customer',{tenant:order.tenant_id,merchant:order.merchant_id,customer});
      }else if(event.type==='customer.subscription.deleted'){
        if(order.subscription_id!==obj.id||order.customer_id!==customer){throw liveMismatch();}
        await q('UPDATE dbo.management_live_orders SET closed_at=COALESCE(closed_at,SYSUTCDATETIME()) WHERE id=@id',{id:order.id});
      }else{
        const sessionId=obj.object==='checkout.session'?obj.id:order.session_id;
        if(!sessionId){throw problem(503,'LIVE_CHECKOUT_PENDING','The checkout is being reconciled.');}
        const session=await stripe.request('GET','/v1/checkout/sessions/'+sessionId);
        checkSession(session,order,stripe);
        if(event.type==='checkout.session.expired'&&session.status==='expired'){
          await q('UPDATE dbo.management_live_orders SET closed_at=COALESCE(closed_at,SYSUTCDATETIME()) WHERE id=@id AND subscription_id IS NULL',{id:order.id});
        }else{
          if(session.status!=='complete'){throw problem(503,'LIVE_CHECKOUT_PENDING','The checkout is being reconciled.');}
          order=await recordLiveSession(q,order,session,stripe);
          const invoiceId=obj.object==='invoice'?obj.id:objectId(session.invoice);
          if(invoiceId){await reconcileInvoice({store,q,stripe,order,session,invoiceId,type:event.type});}
        }
      }
      await q('INSERT dbo.management_live_events(event_id,order_id,event_type) VALUES(@eid,@id,@type)',{eid:event.id,id:order.id,type:event.type});
      return {recorded:true};
    });
  };
}
