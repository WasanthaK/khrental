// Practice only. Sessions, the roster, policy and the clock are supplied by
// the host. No client command may grant a role or turn on a live workflow.
import { createHash, randomUUID } from 'node:crypto';
import {balance,minor} from './balance.js';
import { initialLeaseAnswers, leaseDraft } from '../../utils/leaseDraft.js';

export const digest = data => createHash('sha256').update(JSON.stringify(data ?? null)).digest('hex');
export const deny = (code = 'UNAVAILABLE') => {
  throw Object.assign(new Error('This action is unavailable.'), {code, status: code === 'UNAVAILABLE' ? 404 : 409});
};
export function requireValue(ok, code) {
  if (!ok) {deny(code);}
}
export function text(value, max = 256) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= max, 'INVALID_DETAILS');
  return value;
}
export function instant(value) {
  requireValue(typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value, 'INVALID_DATE');
  return value;
}
export const current = record => record.versions.at(-1);
export const sideOf = (record, id) => ['owner','renter'].find(side => record[side] === id);
export const member = (db, id, now) => db.people.find(p => p.id === id && p.active && p.expires > now);
export const eligible = (c, rule, now) => Boolean(c.route === 'LK-home-deed' && rule?.approved &&
  c.rule && rule.id === c.rule.id && rule.source && rule.source === c.rule.source && digest(rule) === c.ruleHash &&
  rule.from <= now && now < rule.until);
export function caseEligible(c,db,now) {
  return eligible(c,db.rule,now) && db.homes.some(h=>h.id===c.home && h.owner===c.owner &&
    h.renter===c.renter && h.title===c.title && h.country===c.country && h.premises==='home' && h.district===c.district);
}
export const hasHold = c => ['owner','renter'].some(side => c.reviews[side].state === 'requested');
export function step(owner, status, source, required = true) {
  return {owner, status, source, required, trigger:null, due:null, originalDue:null, evidence:null, reviewer:null};
}
export function audit(db, id, action, now, caseId, result = 'allowed') {
  // Never copy an incoming payload, file name, quote or identity into the audit.
  db.audit.push({at:now, event:action, caseRef:digest(caseId), actorRef:digest(id), result});
}
export function packageFromDraft(source, answers = initialLeaseAnswers(source), language = 'en') {
  const draft = leaseDraft(source, answers);
  requireValue(!draft.issues.length, 'DRAFT_INCOMPLETE');
  return {language, advanceMinor:draft.advanceMinor, rent:answers.monthlyRent, deposit:answers.depositAmount, premises:draft.premises, dates:draft.dates,
    body:draft.clauses.map(s => [s.heading, ...s.lines].join('\n')).join('\n\n'),
    annexes:draft.inventory ? [{name:'Inventory', content:draft.inventory}] : []};
}
function version(input, previous) {
  requireValue(input && typeof input==='object','CHECK_PACKAGE');
  const {language, rent, deposit, premises, dates, body, annexes = []} = input;
  requireValue(['en','si','ta'].includes(language) && Array.isArray(annexes) && annexes.length <= 20 && annexes.every(a=>a?.name), 'CHECK_PACKAGE');
  requireValue([rent,deposit].every(x => typeof x === 'string' && /^\d{1,10}(?:\.\d{1,2})?$/.test(x)) && Number(rent)>0, 'CHECK_AMOUNT');
  const advanceMinor=input.advanceMinor ?? 0;
  requireValue(Number.isSafeInteger(advanceMinor) && advanceMinor>=0 && advanceMinor<=minor(rent),'CHECK_CREDIT');
  const document = {language,rent,deposit,advanceMinor,premises:text(premises,1024),dates:text(dates),body:text(body,60000),annexes:annexes.map(a =>
    ({name:text(a.name),content:text(a.content,50000)}))};
  const price=n=>'LKR '+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  // The practice editor uses the approved English clause layout. Only the
  // designated lines count, never an amount repeated in free-form notes.
  const sections=body.split('\n\n');
  const rentLine=sections[2]?.split('\n')[1];
  const depositLine=sections[3]?.split('\n')[1];
  const matched=Boolean(rentLine?.startsWith('Monthly rent is '+price(rent)+',') &&
    depositLine?.startsWith(Number(deposit)?'Security deposit — '+price(deposit)+'.':'No security deposit is required.'));
  requireValue(!previous || (previous.document.premises===premises && previous.document.dates===dates),'NEW_CASE_REQUIRED');
  const changes = Object.keys(document).filter(key => digest(document[key]) !== (previous && digest(previous.document[key])));
  requireValue(changes.length, 'UNCHANGED');
  return {number:(previous?.number || 0)+1, digest:digest(document), document, matched, changes, approvals:[], signatures:[]};
}

export function openCase(db, actor, input, now) {
  requireValue(db.starts && actor.roles.includes('owner') && input.renter !== actor.id &&
    member(db,input.renter,now)?.roles.includes('renter'));
  const home=db.homes.find(h=>h.id===input.home && h.owner===actor.id && h.renter===input.renter);
  requireValue(home);
  const reason=home.country!=='LK' || input.country!=='LK' ? 'country-review' :
    input.title==='registered' || home.title==='registered' ? 'registered-title' :
    input.title!=='ordinary' || home.title!=='ordinary' ? 'unknown-title' :
    input.premises!=='home' || home.premises!=='home' ? 'premises-review' :
    input.localSigners!==true ? 'signer-review' :
    input.inDistrict!==true || home.district!==input.district ? 'district-review' : null;
  const route=reason?'refer':'LK-home-deed';
  const rule=route==='refer'?null:structuredClone(db.rule || null);
  const id = randomUUID();
  const c = {id, workspace:db.id, owner:actor.id, renter:input.renter, home:text(input.home),
    title:text(input.title), country:text(input.country), district:text(input.district), route,
    rule,ruleHash:digest(rule),versions:[version(input.package)],reviews:{owner:{state:'undecided'},renter:{state:'undecided'}},
    links:[],files:[],grants:[],tasks:{},history:[],charges:[],receipts:[],exceptions:[],filings:[],status:'draft'};
  for (const name of ['classification','authority','notary','duty','filing','handover']) {
    c.tasks[name]=step(db.handler,'pending',rule?.source || null);
  }
  c.tasks.classification.status=eligible(c,rule,now) ? 'classified' : 'refer';
  c.tasks.classification.reason=reason || (c.tasks.classification.status==='refer'?'rule-review':null);
  db.cases.push(c);
  return c;
}

export function issueReviewLink(c, actor, now, expires) {
  const side=sideOf(c,actor.id);
  requireValue(side && instant(expires)>now && expires<=actor.expires);
  const token=randomUUID();
  c.links=c.links.filter(l=>l.expires>now);
  c.links.push({hash:digest(token),actor:actor.id,version:current(c).number,expires});
  return token;
}
export function checkedVersion(c, actor, now, input) {
  const v=current(c);
  requireValue(c.links.some(l => l.hash===digest(input.token || '') && l.actor===actor.id && l.expires>now && l.version===v.number));
  requireValue(input.digest===v.digest && input.version===v.number,'REVISION_CHANGED');
  return v;
}
export function revise(c, input, now) {
  const old=current(c);
  requireValue(input.version===old.number && input.digest===old.digest,'REVISION_CHANGED');
  if (old.signatures.length || c.status==='active') {
    c.tasks.correction=step(c.tasks.notary.owner,'professional-review',c.rule?.source);
    return {frozen:true};
  }
  const next=version(input.package,old);
  c.versions.push(next);
  c.links=[];
  for (const g of c.grants) {if (!g.revoked) {g.revoked=now;}}
  for (const r of Object.values(c.reviews)) {
    if (r.state==='requested') {
      c.history.push({type:'prior-review',record:structuredClone(r)});
      r.engagement=null;
    }
  }
  c.history.push({type:'prior-checks',version:old.number,tasks:structuredClone(c.tasks),duty:c.duty,appointment:c.appointment,notaryChoices:c.notaryChoices});
  c.notaryChoices={};
  c.duty=null;
  c.appointment=null;
  for (const key of ['authority','duty','notary','filing','handover']) {
    c.tasks[key]=step(c.tasks.classification.owner,'pending',c.tasks[key].source);
  }
  return {version:next.number,changes:next.changes};
}

export function sharedView(c, actor, db, now) {
  const side=sideOf(c,actor.id);
  requireValue(side);
  const v=current(c);
  const property=db.homes.find(h=>h.id===c.home);
  const referral=c.country!=='LK' || property?.country!=='LK'?'country-review':
    !caseEligible(c,db,now)?c.tasks.classification.reason || 'rule-review':
    v.document.language!=='en'?'language-review':!v.matched?'amount-review':null;
  const shared={id:c.id,paused:!db.starts,viewer:side,version:v.number,referral,locked:Boolean(v.signatures.length),active:c.status==='active'};
  if (referral==='country-review') {return {...shared,next:'Local review required',required:[]};}
  // Share the next public milestone without exposing the other party's
  // review decision, selected professional, notes or signature evidence.
  const other=side==='owner'?'renter':'owner';
  const mine=c.notaryChoices?.[side],theirs=c.notaryChoices?.[other];
  const notaryChoice=!mine?'choose':!theirs?'waiting':mine.person!==theirs.person?'different':
    c.tasks.notary.owner===mine.person?'assigned':'agreed';
  const signing=v.signatures.length===2?'both':v.signatures.some(s=>s.person===actor.id)?'signed':
    c.appointment?.attendance?'attended':null;
  return {...shared,digest:v.digest,package:v.document,changes:v.changes,
    otherApproved:v.approvals.some(x=>x.actor===c[other]),signing,notaryChoice,
    dutyProofReceived:Boolean(c.duty?.receipt && c.duty.status==='awaiting-proof'),
    previous:c.versions.at(-2)?.document, approved:v.approvals.some(x=>x.actor===actor.id),
    bothApproved:v.approvals.length===2, advice:c.reviews[side].state,
    next:referral ? 'Professional classification required' :
      c.tasks.correction ? 'Professional correction required' :
      hasHold(c) ? 'Review in progress' :
        v.approvals.length!==2 ? 'Review this version' : 'Check the required formalities',
    required:Object.entries(c.tasks).filter(([,task])=>task.required).map(([name,task])=>({name,status:task.status}))};
}

export function partyCommand(ctx, action, data) {
  const {c,actor,now,db,side}=ctx;
  requireValue(side);
  const v=current(c);
  const review=c.reviews[side];
  switch(action) {
    case 'view': return sharedView(c,actor,db,now);
    case 'review': {
      const view=sharedView(c,actor,db,now);
      if (view.locked || view.referral) {return view;}
      const expires=new Date(Math.min(Date.parse(now)+900000,Date.parse(actor.expires))).toISOString();
      return {...view,token:issueReviewLink(c,actor,now,expires)};
    }
    case 'link': return issueReviewLink(c,actor,now,data.expires);
    case 'open-link': checkedVersion(c,actor,now,data); return sharedView(c,actor,db,now);
    case 'revise': return revise(c,data,now);
    case 'approve': {
      checkedVersion(c,actor,now,data);
      requireValue(data.confirm===true && !v.signatures.length && ctx.clear && v.matched && v.document.language==='en','REVIEW_REQUIRED');
      const amounts=balance(c,v);
      requireValue(!amounts.pending && !amounts.reconcile && !c.exceptions.some(e=>!e.resolved),'CHECK_CREDIT');
      if (!v.approvals.some(x=>x.actor===actor.id)) {v.approvals.push({actor:actor.id,at:now,digest:v.digest});}
      return {approved:true};
    }
    case 'advice': {
      if (data.version!==undefined) {checkedVersion(c,actor,now,data);}
      requireValue(data.choice!=='requested' || (db.starts && ctx.clear),'REVIEW_REQUIRED');
      requireValue(!v.signatures.length && ['declined','requested','withdrawn','closed'].includes(data.choice),'CHECK_CHOICE');
      const open=review.state==='requested';
      requireValue(open ? ['withdrawn','closed'].includes(data.choice) : ['declined','requested'].includes(data.choice),'CHECK_CHOICE');
      if (data.choice==='closed' && review.engagement) {
        requireValue(c.files.some(f=>f.kind==='advice' && f.client===actor.id &&
          f.version===v.number && f.assignment===review.engagement.id),'REVIEW_REQUIRED');
      }
      c.history.push({type:'advice',side,at:now,review:structuredClone(review)});
      for (const g of c.grants) {if (g.client===actor.id && !g.revoked) {g.revoked=now;}}
      c.reviews[side]={state:data.choice,at:now,engagement:null};
      return {choice:data.choice};
    }
    case 'private-file': {
      requireValue(['identity','advice','evidence'].includes(data.kind));
      const id=randomUUID();
      c.files.push({id,kind:data.kind,client:actor.id,version:v.number,content:text(data.content,60000)});
      return {id};
    }
    case 'revoke': {
      const g=c.grants.find(x=>x.id===data.id && x.client===actor.id);
      requireValue(g);
      g.revoked=now;
      return {revoked:true};
    }
    default: deny();
  }
}
