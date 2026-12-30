import {parseAgreementTerms} from './billingLifecycle.js';

// A signed first-rent term is never evidence by itself. Only the owner's
// separate, confirmed rent event can fund this invoice. No deposit is drawn.
export const firstRentPeriod=(agreement,period)=>{
  if (parseAgreementTerms(agreement.terms).firstRentBeforeKeys!==true) {return false;}
  const start=new Date(agreement.startdate);
  if (!agreement.startdate||!Number.isFinite(start.getTime())) {review();}
  return start.toISOString().slice(0,7)===period;
};

function review(){
  throw Object.assign(new Error('Check the first rent received and its allocation before billing this month.'),{
    code:'FIRST_RENT_REVIEW',status:409
  });
}

export function checkFirstRentCredit(events,monthlyRent,rentLine,total){
  const [event]=events;
  const amount=Number(parseAgreementTerms(event?.metadata).amount);
  if(events.length!==1 || !event?.actor_user_id || !event.id || !event.createdat ||
    !Number.isFinite(amount) || amount<=0 || Number(monthlyRent)!==amount ||
    amount!==Number(rentLine) || !Number.isFinite(total) || total<amount){review();}
  return amount;
}

// Caller holds the per-lease/period invoice lock in a serializable transaction.
// Re-read the agreement and credit together to protect draft retries and issue.
export async function reconcileFirstRent(tx,query,invoice,lines,total){
  const params={tenant:invoice.tenant_id,agreement:invoice.agreementid,invoice:invoice.id,
    property:invoice.propertyid,renter:invoice.renteeid};
  if(!params.agreement){return null;}
  const [lease]=await query(tx,`SELECT terms,startdate,rentamount FROM agreements WITH(HOLDLOCK)
    WHERE tenant_id=@tenant AND id=@agreement AND propertyid=@property AND renteeid=@renter`,params);
  if(!lease){review();}
  if(!firstRentPeriod(lease,invoice.billingperiod)){return null;}
  const rent=lines.filter(l=>l.component_type==='rent');
  if(rent.length!==1){review();}
  const events=await query(tx,`SELECT id,actor_user_id,createdat,metadata FROM tenancy_lifecycle_events WITH(UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='first_rent_confirmed'`,params);
  const amount=checkFirstRentCredit(events,lease.rentamount,rent[0].amount,total);
  const [event]=events;
  const reference='first-rent-'+event.id;
  const payments=await query(tx,`SELECT * FROM payments WITH(UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenant AND (invoiceid=@invoice OR transactionreference=@reference)`,{...params,reference});
  if(payments.length){
    const [payment]=payments;
    if(payments.length!==1 || payment.status!=='verified' || payment.transactionreference!==reference ||
       payment.invoiceid!==params.invoice || Number(payment.amount)!==amount ||
       payment.propertyid!==params.property || payment.renteeid!==params.renter ||
       payment.verified_by!==event.actor_user_id){review();}
    return payment;
  }
  const [payment]=await query(tx,`INSERT INTO payments
    (tenant_id,invoiceid,propertyid,renteeid,amount,paymentmethod,transactionreference,paymentdate,
     status,notes,submitted_by,submitted_at,verified_by,verified_at)
    OUTPUT INSERTED.* VALUES(@tenant,@invoice,@property,@renter,@amount,'Bank credit',@reference,@at,
      'verified','First rent received before key handover',@actor,@at,@actor,@at)`,
  {...params,amount,reference,actor:event.actor_user_id,at:event.createdat});
  if(!payment?.id){review();}
  await query(tx,`INSERT INTO billing_lifecycle_events
    (tenant_id,invoice_id,payment_id,event_type,to_status,actor_user_id,metadata)
    VALUES(@tenant,@invoice,@payment,'first_rent_applied','verified',@actor,@meta)`,
  {...params,payment:payment.id,actor:event.actor_user_id,meta:JSON.stringify({eventId:event.id,amount})});
  return payment;
}
