import {feeChange,projectFee} from './feeProtection.js';
import {createHash} from 'node:crypto';
import {exact,guard} from './coordination.js';

const day=86400000;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const localDate=at=>new Date(at+19800000).toISOString().slice(0,10);

// Use one database instant, never the browser clock. Both intervals are half-open.
export function trialView(s,now,covered=false,used=false) {
  if (!s.handed) {return null;}
  if (covered) {return {status:'existing'};}
  if (s.started) {
    const end=s.started+45*day;
    return {status:now<end?'active':'ended',start:s.started,end};
  }
  if (s.declined) {return {status:'declined'};}
  if (used) {return {status:'used'};}
  const until=s.handed+7*day;
  return now>=until?{status:'missed'}:{status:'offered',until,endDate:localDate(now+45*day)};
}

// Project only what this person may see. Do not expose the fee or even changes
// to its revision to the renter. A broker sees no tenancy or rent data.
export function handoverView(f,s,role,now) {
  const owner=role==='owner',renter=role==='renter',broker=role==='broker';
  const actions=[];
  const view={role,phase:'keys',title:f.title,actions};
  if (broker) {guard(s.handed&&(s.fee||s.review)&&f.authorised);}
  if (!renter&&s.review) {view.review=true;view.caseId=f.caseId;}
  if (f.closed) {view.closed=true;}
  if (!broker&&f.closed) {view.step='closed';view.turn=null;}
  if (!broker&&!f.closed) {
    if (owner&&f.names?.renter&&!f.names.renter.includes('@')) {view.renterName=f.names.renter;}
    view.firstRentBeforeKeys=f.required;
    view.deposit=f.deposit;
    view.rent=f.rent;
    view.paper=f.paper;
    const payment=!s.handed&&f.ready&&f.credits?.find(item=>!s.matched?.includes(item.key));
    const paperPending=f.paper&&!s.copyAccepted;
    view.step=s.handed?'done':!f.ready?'blocked':payment?'payment':s.received?'confirm':s.released?'receive':
      paperPending?(s.pages?'checkCopy':s.returned?'correct':'copy'):'give';
    view.turn=s.handed?null:['receive','checkCopy'].includes(view.step)?'renter':'owner';
    if (payment) {
      const {kind,amount,deposit,rent}=payment;
      view.payment={kind,amount,deposit,rent,pending:s.move?.revision,returned:!!s.returnedSlip};
      view.turn=s.move?'owner':'renter';
      if (s.move) {
        guard(s.move.key===payment.key,409);
        Object.assign(view.payment,{reference:s.move.reference,method:s.move.method,sentAt:s.move.sentAt});
        if (owner) {actions.push('confirmMoveCredit','returnMoveSlip');}
      } else if (renter) {actions.push('sendMoveSlip');}
    }
    const next=view.turn&&f.names?.[view.turn]?.trim();
    if (next&&!next.includes('@')&&next.length<=80) {view.nextName=next;}
    if (s.pages) {view.pages=s.pages;}
    if (s.handed) {view.handed=s.handed;}
    if (owner) {
      view.agreement=f.agreement;
      if (f.ready&&!s.handed) {
        if (view.step==='give') {actions.push('giveKeys');}
        if (['copy','correct'].includes(view.step)) {actions.push('sendCopy');}
        if (view.step==='confirm') {
          actions.push('confirmHandover');
          if (f.fee) {view.due=f.fee;view.broker=f.name;}
          if (f.review) {view.review=true;}
        }
      }
      view.trial=trialView(s,now,f.covered,f.used);
      if (view.trial?.status==='offered') {actions.push('startTrial','declineTrial');}
    }
    if (renter&&view.step==='checkCopy') {actions.push('acceptCopy','returnCopy');}
    if (renter&&view.step==='receive') {actions.push('receiveKeys');}
  }
  projectFee(view,f,s,now);
  if (owner && ['active','ended'].includes(view.trial?.status)) {
    if (s.trialChoice) {
      const {value,at}=s.trialChoice;
      view.trialChoice={value,at};
    }
    if (view.trial.status==='active') {
      const dispute=view.fee?.dispute;
      const reviewRequired=view.review || view.fee?.remaining>0 || f.paymentReview ||
        (dispute && (dispute.needsDelivery || !['settled','dismissed','adjusted'].includes(dispute.stage)));
      if (!reviewRequired&&s.trialChoice?.value==='interest'&&f.planPreview&&
          f.planPreview.trialEnd===view.trial.end) {
        const selected=s.trialChoice.selection?.version===f.planPreview.version;
        view.planPreview={...f.planPreview,selected};
        if (!selected) {actions.push('saveOwnerPlan');}
      }
      if (!reviewRequired && s.trialChoice?.value!=='interest') {actions.push('expressInterest');}
      if (s.trialChoice?.value!=='records' && (!reviewRequired || s.trialChoice?.value==='interest')) {
        actions.push('keepRecords');
      }
    }
  }
  // Bind decisions to the displayed terms, local preview date and current lease.
  view.revision=digest([f.agreement,view,renter?[s.copySent,s.released]:s.version]);
  return view;
}

export function advanceHandover(f,previous,role,body,now) {
  exact(body,['action','revision','data']);
  const {action,revision,data}=body;
  const view=handoverView(f,previous,role,now);
  guard(view.revision===revision,409);
  guard(view.actions.includes(action));
  const s={...previous,version:(previous.version||0)+1};
  if (action==='saveOwnerPlan') {
    exact(data,['acknowledged']);
    guard(data.acknowledged===true,400);
    // The owner-only revision already binds the current terms, home and end date.
    // Keep the saved quote inside the reversible preference. Never extend a trial.
    return {...previous,trialChoice:{...previous.trialChoice,selection:{...f.planPreview,at:now}}};
  }
  if (action==='expressInterest'||action==='keepRecords') {
    exact(data,[]);
    // This is a revocable preference, never authority to start or cancel a plan.
    // Bind the owner's revision to it without invalidating the other parties' work.
    return {...previous,trialChoice:{value:action==='expressInterest'?'interest':'records',at:now}};
  }
  if (action==='sendMoveSlip') {
    exact(data,['reference','method','image','amount','kind']);
    guard(['transfer','deposit'].includes(data.method)&&typeof data.reference==='string'
      &&data.reference.trim()&&data.reference.length<=255&&data.amount===view.payment.amount&&data.kind===view.payment.kind,400);
    const {key}=f.credits.find(item=>!s.matched?.includes(item.key));
    s.move={key,sentAt:now,revision:s.version,method:data.method,reference:data.reference.trim()};
    delete s.returnedSlip;
  } else if (action==='confirmMoveCredit') {
    exact(data,['amount','received']);
    guard(data.received===true&&data.amount===view.payment.amount,400);
    s.matched=[...(s.matched||[]),s.move.key];delete s.move;
  } else if (action==='returnMoveSlip') {
    exact(data,[]);s.returnedSlip=now;delete s.move;
  } else if (action==='sendCopy') {
    exact(data,['pages','complete']);
    guard(data.complete===true&&Number.isSafeInteger(data.pages)&&data.pages>0&&data.pages<=999,400);
    s.pages=data.pages;s.copySent=now;delete s.returned;
  } else if (action==='acceptCopy') {
    exact(data,['pages']);guard(s.pages===data.pages,409);s.copyAccepted=now;
  } else if (action==='returnCopy') {
    exact(data,[]);delete s.pages;s.returned=now;
  } else if (action==='giveKeys') {
    exact(data,['complete']);guard(data.complete===true,400);
    s.released=now;
  } else if (action==='receiveKeys') {
    exact(data,['received']);guard(data.received===true,400);s.received=now;
  } else if (action==='confirmHandover') {
    exact(data,['fee']);guard(data.fee===(f.fee||null),409);
    s.handed=now;s.fee=f.fee||null;s.review=!!f.review;
  } else if (action==='startTrial') {
    exact(data,['endDate']);guard(data.endDate===view.trial.endDate,409);
    s.started=now;
  } else if (action==='declineTrial') {
    exact(data,[]);s.declined=now;
  } else {feeChange(s,role,action,data,now);}
  return s;
}
