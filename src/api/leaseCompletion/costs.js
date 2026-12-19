// All amounts are integer minor units. The example policy is supplied by the
// disposable fixture. No provider, payment collection or disbursement API.
import {balance} from './balance.js';
import {randomUUID} from 'node:crypto';
import {digest, instant, requireValue, text} from './cases.js';
import {qualified} from './professionals.js';

const finance=({actor})=>requireValue(actor.strong && actor.roles.includes('finance'));
const amount=n=>{
  requireValue(Number.isSafeInteger(n) && n>=0,'CHECK_AMOUNT');
  return n;
};
function unique(db,ref) {
  return db.cases.flatMap(x=>x.charges.concat(x.receipts)).find(entry=>entry.key===ref);
}
function totals({c,v}) {
  return balance(c,v);
}
function reconcileCredit(ctx,data) {
  finance(ctx);
  const {c,v,actor,now}=ctx;
  const {credit,rent,pending}=totals(ctx);
  requireValue(ctx.clear && !v.signatures.length && data.version===v.number && data.instrument===v.digest &&
    data.confirm===true && data.amount===credit && credit>0 && credit<=rent && !pending &&
    (!v.document.advanceMinor || v.document.advanceMinor===credit) &&
    !c.exceptions.some(e=>!e.resolved),'CHECK_CREDIT');
  for (const x of c.charges.filter(x=>x.kind==='booking' && !x.reversed)) {x.checkedVersion=v.number;}
  c.history.push({type:'credit-check',version:v.number,credit,by:actor.id,at:now,evidence:text(data.evidence)});
  return totals(ctx);
}
function post(ctx,data) {
  finance(ctx);
  const {c,v,db,clear,now}=ctx;
  requireValue(clear && !v.signatures.length && data.version===v.number && data.confirmed===true &&
    data.currency==='LKR' && ['booking','advice','notary','filing','subscription'].includes(data.kind));
  const entry={version:v.number,kind:data.kind,payer:text(data.payer),payee:text(data.payee),
    currency:'LKR',amount:amount(data.amount),key:digest(text(data.reference))};
  requireValue(entry.amount>0 && (entry.kind==='subscription' || entry.payee!=='platform'),'CHECK_RECIPIENT');
  const prior=unique(db,entry.key);
  if (prior) {
    requireValue(c.charges.includes(prior) && prior.hash===digest(entry) && !prior.reversed,'CHECK_REFERENCE');
    return {...totals(ctx),id:prior.id};
  }
  if (entry.kind==='booking') {
    const {rent,credit}=totals(ctx);
    requireValue(!c.exceptions.some(e=>!e.resolved) && entry.payee===c.owner && entry.payer===c.renter &&
      entry.amount+credit<=(v.document.advanceMinor || rent),'CHECK_CREDIT');
  }
  const id=randomUUID();
  c.charges.push({...entry,id,at:now,hash:digest(entry)});
  return {...totals(ctx),id};
}

function assess(ctx,data) {
  finance(ctx);
  const {clear,now,c,v,actor}=ctx;
  const policy=c.rule?.duty;
  const date=instant(data.instrumentDate);
  requireValue(clear && policy?.example===true && policy.from<=date && date<policy.until &&
    policy.from<=now && now<policy.until && data.version===v.number && !v.signatures.length,'REVIEW_REQUIRED');
  requireValue(!c.duty || c.duty.status==='review','REVIEW_REQUIRED');
  const basis=amount(data.basis);
  requireValue([c.owner,c.renter].includes(data.payer));
  const manual=data.stepped || data.premium || data.unclearAdvance || data.exemption || !data.securityReviewed ||
    !data.copiesReviewed || data.fixed!==true || !basis;
  const fee=manual?null:amount(Math.ceil(basis/amount(policy.unit))*amount(policy.rate));
  const status=manual?'review':'estimate';
  if (c.duty) {c.history.push({type:'assessment',record:c.duty});}
  c.duty={status,basis,amount:fee,currency:'LKR',version:v.number,instrument:v.digest,date,
    payer:data.payer,issuer:policy.issuer,source:policy.source,until:policy.until,preparedBy:actor.id,at:now,
    assumptions:manual?'Confirm treatment before using any amount.':'Illustrative fixed term. Security and copies reviewed.'};
  c.tasks.duty.status=status;
  return c.duty;
}
function notary(ctx) {
  requireValue(ctx.clear && qualified(ctx.db,ctx.actor.id,'notary',ctx.c,ctx.now) &&
    ctx.actor.id===ctx.c.tasks.notary.owner && !ctx.side);
}
function confirm(ctx,data) {
  notary(ctx);
  const {c,now,actor,v}=ctx;
  const d=c.duty;
  requireValue(d && d.version===v.number && d.until>now && !v.signatures.length && !d.confirmedBy &&
    data.instrument===v.digest && data.confirm===true && actor.id!==d.preparedBy,'REVIEW_REQUIRED');
  if (data.exemption) {
    requireValue(d.status==='review' && data.rule===c.rule.duty.exemption && Boolean(data.rule),'CHECK_EXEMPTION');
    d.exemption={rule:data.rule,reason:text(data.reason),evidence:text(data.evidence)};
    d.status='exempt';
    d.amount=0;
    c.tasks.duty.evidence=d.exemption.evidence;
  } else {
    if (d.status==='review') {
      d.basis=amount(data.reviewedBasis);
      requireValue(d.basis>0,'REVIEW_REQUIRED');
      d.amount=amount(data.reviewedAmount);
      d.reason=text(data.reason);
    }
    requireValue(d.amount>0 && data.amount===d.amount,'CHECK_AMOUNT');
    d.status='awaiting-proof';
  }
  d.confirmedBy=actor.id;
  c.tasks.duty.status=d.status;
  c.tasks.duty.reviewer=actor.id;
  return {status:d.status,amount:d.amount};
}
function proof(ctx,data) {
  finance(ctx);
  const {db,c,actor,v,now}=ctx;
  const d=c.duty;
  requireValue(ctx.clear && d && d.until>now && ['awaiting-proof','verified'].includes(d.status) &&
    data.kind==='official-duty' && data.caseId===c.id && data.version===v.number && data.instrument===v.digest &&
    data.payer===d.payer && data.currency==='LKR' && data.issuer===d.issuer && data.amount===d.amount,'CHECK_OFFICIAL_PROOF');
  const key=digest(text(data.reference));
  const fingerprint=digest(text(data.evidence,60000));
  const prior=unique(db,key) || db.cases.flatMap(entry=>entry.receipts).find(r=>r.fingerprint===fingerprint);
  if (prior) {
    requireValue(c.receipts.includes(prior) && prior.version===v.number && prior.key===key &&
      prior.fingerprint===fingerprint && !prior.reversed,'CHECK_OFFICIAL_PROOF');
    return {id:prior.id};
  }
  requireValue(!d.receipt && !c.exceptions.some(x=>!x.resolved),'CHECK_OFFICIAL_PROOF');
  const id=randomUUID();
  c.receipts.push({id,key,fingerprint,version:v.number,issuer:d.issuer,currency:d.currency,amount:d.amount,
    payer:d.payer,recordedBy:actor.id,instrument:v.digest,evidence:data.evidence,at:now});
  d.receipt=id;
  return {id};
}
function stamp(ctx,data) {
  notary(ctx);
  const {actor,now,c,v}=ctx;
  const d=c.duty;
  const receipt=c.receipts.find(x=>x.id===data.id && x.id===d?.receipt && x.version===v.number && !x.reversed);
  requireValue(receipt && actor.id!==receipt.recordedBy && d.status==='awaiting-proof' && d.until>now &&
    data.confirm===true && !c.exceptions.some(x=>!x.resolved),'CHECK_OFFICIAL_PROOF');
  receipt.confirmedBy=actor.id;
  d.status='verified';
  c.tasks.duty={...c.tasks.duty,status:d.status,evidence:receipt.id,reviewer:actor.id};
  return {status:d.status};
}
export function dutyReady({c,v,now}) {
  const d=c.duty;
  return Boolean(d && d.until>now && d.instrument===v.digest && d.version===v.number && d.confirmedBy &&
    !c.exceptions.some(x=>!x.resolved) && (d.status==='exempt' && d.exemption?.evidence ||
      (d.status==='verified' && c.receipts.some(x=>x.id===d.receipt && x.confirmedBy && !x.reversed))));
}
function exception(ctx,data) {
  finance(ctx);
  const {c,actor,now}=ctx;
  requireValue(['unknown','failed','reversed','overpaid','disputed','cancelled'].includes(data.state));
  if (data.state==='reversed') {
    const receipt=c.receipts.find(x=>x.id===data.id && !x.reversed) ||
      c.charges.find(x=>x.kind==='booking' && x.id && x.id===data.id && !x.reversed);
    requireValue(receipt);
    receipt.reversed=now;
    if (c.duty?.receipt===receipt.id) {
      c.history.push({type:'reversed',record:structuredClone(c.duty)});
      c.duty.status='reversed';
      c.tasks.duty.status='review';
    }
  }
  const incident={id:randomUUID(),actor:actor.id,state:data.state,at:now,reference:text(data.reference)};
  c.exceptions.push(incident);
  return {id:incident.id,next:data.state==='cancelled'?'Ask the recipient about a refund.':'Check with the recipient before retrying.'};
}
function resolve({actor,c,now},data) {
  const incident=c.exceptions.find(x=>x.id===data.id && !x.resolved);
  requireValue(incident && actor.strong && actor.roles.includes('checker') && actor.id!==incident.actor && data.confirmed===true);
  incident.resolved={reviewer:actor.id,evidence:text(data.evidence),at:now};
  if (c.duty?.status==='reversed' && !c.exceptions.some(x=>!x.resolved)) {
    c.history.push({type:'reassessment',record:c.duty});
    c.duty=null;
    c.tasks.duty.status='pending';
  }
  return {resolved:true};
}
export const costActions={post,reconcileCredit,assess,confirm,proof,stamp,exception,resolve,
  assessmentInfo(ctx) {
    finance(ctx);
    requireValue(ctx.clear);
    return {caseId:ctx.c.id,version:ctx.v.number,instrument:ctx.v.digest,duty:ctx.c.duty};
  },
  costs(ctx) {
    const {actor,side,c,v}=ctx;
    requireValue(ctx.clear && (side || (actor.strong && actor.roles.includes('finance'))));
    const items=c.charges.filter(x=>!x.reversed && (x.kind==='booking' || x.version===v.number) && (!side || x.payer===actor.id || x.payee===actor.id))
      .map(({id,kind,amount,currency,payer,payee})=>({kind,amount,currency,payer,payee,...(!side && {id})}));
    const duty=c.duty && {amount:c.duty.amount,payer:c.duty.payer,issuer:c.duty.issuer,status:c.duty.status,until:c.duty.until};
    return {...totals(ctx),items,duty,hold:c.exceptions.some(x=>!x.resolved)};
  }
};
