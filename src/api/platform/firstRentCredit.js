import {createHash} from 'node:crypto';
import {calculateProratedMonthlyRent,parseAgreementTerms} from './billingLifecycle.js';

// A signed first-rent term is never evidence by itself. Only the owner's
// separate, confirmed rent event can fund this invoice. No deposit is drawn.
export const firstRentPeriod=(agreement,period)=>{
  if (parseAgreementTerms(agreement.terms).firstRentBeforeKeys!==true) {return false;}
  const start=new Date(agreement.startdate);
  if (!agreement.startdate||!Number.isFinite(start.getTime())) {review();}
  return start.toISOString().slice(0,7)===period;
};

// One bank credit, two dated allocations only after the owner confirms
// the agreed treatment. Use the same calendar and rounding as billing.
export function firstRentSplit(lease){
  if(parseAgreementTerms(lease.terms).firstRentBeforeKeys!==true || !lease.startdate){return null;}
  const date=new Date(lease.startdate);
  if(!Number.isFinite(date.getTime())){review();}
  const month=n=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+n,1));
  const period=n=>month(n).toISOString().slice(0,7);
  const rent=Number(lease.rentamount);
  const charge=n=>calculateProratedMonthlyRent({monthlyRent:rent,agreementStart:lease.startdate,
    agreementEnd:lease.enddate,periodStart:month(n),periodEnd:month(n+1)}).amount;
  const first=charge(0);
  if(first===rent){return null;}
  const balance=(Math.round(rent*100)-Math.round(first*100))/100;
  return {first,period:period(0),balance,next:period(1),canSplit:first>0&&balance>0&&charge(1)>=balance};
}

export function allocationReview(lease,events,decisions){
  const split=firstRentSplit(lease);
  if(!split){return null;}
  const [event]=events;
  const version=createHash('sha256').update(JSON.stringify([lease.id,lease.startdate,lease.enddate,
    lease.rentamount,split,event?.id])).digest('hex');
  const valid=events.length===1 && event?.id && event.actor_user_id && event.createdat &&
    Number(parseAgreementTerms(event.metadata).amount)===Number(lease.rentamount);
  const approved=!!(valid && split.canSplit && decisions.length===1 && decisions[0].actor_user_id &&
    parseAgreementTerms(decisions[0].metadata).version===version);
  return {...split,version,approved,canSplit:!!(valid&&split.canSplit&&(approved||!decisions.length))};
}

export const checkRentPeriod=(lease,period)=>{
  if(firstRentPeriod(lease,period)){return true;}
  const split=firstRentSplit(lease);
  return !!split && period>split.period;
};

function review(){
  throw Object.assign(new Error('Review first rent in Tenancy onboarding before billing. Do not collect it again.'),{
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
  const [lease]=await query(tx,`SELECT id,terms,startdate,enddate,rentamount FROM agreements WITH(HOLDLOCK)
    WHERE tenant_id=@tenant AND id=@agreement AND propertyid=@property AND renteeid=@renter`,params);
  if(!lease){review();}
  if(!checkRentPeriod(lease,invoice.billingperiod)){return null;}
  const events=await query(tx,`SELECT id,actor_user_id,createdat,metadata FROM tenancy_lifecycle_events WITH(UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='first_rent_confirmed'`,params);
  const [event]=events;
  const split=firstRentSplit(lease);
  const rent=lines.filter(l=>l.component_type==='rent');
  let amount,reference='first-rent-'+event?.id;
  if(split){
    const decisions=await query(tx,`SELECT actor_user_id,metadata FROM tenancy_lifecycle_events WITH(UPDLOCK,HOLDLOCK)
      WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='first_rent_split'`,params);
    if(!allocationReview(lease,events,decisions).approved){review();}
    // Do not skip a held period, reuse a reversed payment or silently lose
    // the carry-forward when a scheduled run crosses a month boundary.
    for(const [period,part,key] of [[split.period,split.first,reference],[split.next,split.balance,reference+'-balance']]){
      if(invoice.billingperiod<=period){break;}
      const prior=await query(tx,`SELECT p.amount,p.status,p.verified_by FROM payments p WITH(UPDLOCK,HOLDLOCK)
        JOIN invoices i ON i.tenant_id=p.tenant_id AND i.id=p.invoiceid
        WHERE p.tenant_id=@tenant AND p.transactionreference=@key AND i.agreementid=@agreement
          AND i.propertyid=@property AND i.renteeid=@renter AND i.billingperiod=@period`,{...params,key,period});
      if(prior.length!==1 || prior[0].status!=='verified' || Number(prior[0].amount)!==part ||
          prior[0].verified_by!==event.actor_user_id){review();}
    }
    if(invoice.billingperiod>split.next){return null;}
    const second=invoice.billingperiod===split.next;
    amount=second?split.balance:split.first;
    if(second){reference+='-balance';}
    if(rent.length!==1 || !Number.isFinite(total) || total<amount ||
      !(second?Number(rent[0].amount)>=amount:Number(rent[0].amount)===amount)){review();}
  }else{
    if(rent.length!==1){review();}
    amount=checkFirstRentCredit(events,lease.rentamount,rent[0].amount,total);
  }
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
  {...params,payment:payment.id,actor:event.actor_user_id,meta:JSON.stringify({eventId:event.id,amount,period:invoice.billingperiod})});
  return payment;
}
