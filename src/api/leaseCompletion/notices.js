import {balance} from './balance.js';
import {meetingView} from './execution.js';
import {nextStep} from '../../utils/leaseNextStep.js';
import {caseEligible,current,digest,member,requireValue,sharedView} from './cases.js';
import {qualified} from './professionals.js';

// Use the same private projection for the current participant and the
// next-action calculation. No other participant's review is exported.
export function decorateReview(result,db,review,who,now) {
  const engagement=review.reviews[who].engagement;
  const directory=role=>db.people.filter(p=>p.roles.includes(role) && qualified(db,p.id,role,review,now))
    .map(p=>({person:p.id,name:p.screenName,until:p.expires}));
  const grant=review.grants.find(g=>g.client===who && !g.revoked && g.until>now && g.assignment===engagement?.id);
  if (result.advice==='requested' && db.servicesCleared) {
    result.lawyers=directory('lawyer');
    if (engagement) {
      const selected=result.lawyers.find(person=>person.person===engagement.person);
      const available=selected && engagement.until>now;
      const quote=available?engagement.quotes.at(-1):null;
      result.privateReview={id:engagement.id,person:selected?.name,status:available?engagement.status:'expired',
        until:engagement.until,quote,quoteExpired:Boolean(quote && quote.terms.expires<=now),grant:grant?.id};
    }
    const notes=review.files.filter(f=>f.client===who && f.kind==='advice' && f.version===result.version);
    const currentNote=f=>Boolean(engagement && f.assignment===engagement.id);
    const display=({id,content})=>({id,content});
    result.notes=notes.filter(currentNote).map(display);
    result.previousNotes=notes.filter(f=>!currentNote(f)).map(display);
  }
  if (result.bothApproved && !result.locked && db.servicesCleared) {
    result.notaries=directory('notary');
    result.chosen=review.notaryChoices?.[who]?.person;
  }
}

// This is a capture-only mailbox. The stored recipient is a server-bound
// case alias, never an address supplied in a request. No mail provider runs.
function emailFor(person) {
  const page=person==='owner'?'Enquiries':person==='renter'?'Offers & agreements':'your assigned work';
  return {
    subject:'A lease needs your attention',
    text:'Sign in to Quixo Homes and open '+page+' to see your next step. This is a practice notification.',
    delivery:'preview'
  };
}

function officeAssignment(db,c,view,role,now) {
  if (role==='lawyer') {
    const e=c.reviews[view.viewer].engagement;
    if (!e || e.until<=now || !qualified(db,e.person,role,c,now)) {return;}
    const task=view.privateReview?.grant?'review-lease':view.privateReview?.quoteExpired?'replace-quote':
      e.status==='screening'?'check-conflict':e.status==='quoted'?'confirm-quote':'send-quote';
    return [e.person,task,[e.id,view.privateReview?.grant,view.privateReview?.quote?.hash]];
  }
  if (role==='finance') {
    const staff=db.people.filter(p=>p.roles.includes('finance') && p.strong && member(db,p.id,now));
    // No broadcast when the test host has not identified a single assignee.
    if (staff.length===1) {
      const incident=c.exceptions.find(item=>!item.resolved);
      return [staff[0].id,incident?'check-payment':view.costs.pending || view.costs.reconcile?'check-advance':'assess-duty',incident?.id];
    }
  }
  if (view.signingReview===role) {
    return [role==='operations'?db.handler:c.tasks.notary.owner,'review-signing',c.appointment?.time];
  }
  if (role==='operations') {
    return [db.handler,c.tasks.filing.status==='registered'?'handover':
      view.reschedule || c.tasks.notary.status==='reschedule'?'reschedule':'assign-notary',c.appointment?.time];
  }
  if (role==='notary') {
    const person=c.tasks.notary.owner;
    if (!qualified(db,person,role,c,now)) {return;}
    if (c.tasks.correction) {return [person,'correction'];}
    if (c.tasks.notary.status==='attested') {return [person,'filing',c.filings.length];}
    if (view.signing==='both') {return [person,'attest'];}
    if (c.tasks.authority.status!=='verified') {return [person,'authority'];}
    if (view.dutyProofReceived) {return [person,'verify-duty',c.duty.receipt];}
    return [person,['verified','exempt'].includes(c.tasks.duty.status)?'book-appointment':'confirm-duty'];
  }
}

function dueActions(db,c,now) {
  const due=new Map();
  const v=current(c);
  if (!db.practiceOnly || !db.starts || c.status==='active' || !caseEligible(c,db,now) ||
      !v.matched || v.document.language!=='en') {return due;}
  for (const side of ['owner','renter']) {
    const actor=member(db,c[side],now);
    if (!actor || !actor.roles.includes(side)) {continue;}
    const view=sharedView(c,actor,db,now);
    decorateReview(view,db,c,side,now);
    Object.assign(view,meetingView({db,c,v,now,clear:true}));
    view.costs={...balance(c,v),hold:c.exceptions.some(e=>!e.resolved),duty:c.duty && {payer:c.duty.payer}};
    const turn=nextStep(view);
    let person=actor.id,task=turn.task,ref;
    if (turn.office) {
      const assignment=officeAssignment(db,c,view,turn.office,now);
      if (!assignment) {continue;}
      [person,task,ref]=assignment;
    } else {
      // The author is already in review when sharing. Their handoff occurs
      // when the renter approves first, never when a private hold changes.
      if (!task || (side==='owner' && task==='review' && !view.otherApproved)) {continue;}
      if (task==='quote' || task==='release') {ref=view.privateReview?.quote?.hash;}
      if (task==='note') {ref=view.notes.at(-1).id;}
      if (task==='attend' || task==='sign') {ref=c.appointment?.time;}
    }
    const target=member(db,person,now);
    if (!target || (turn.office && (!target.strong || !target.roles.includes(turn.office)))) {continue;}
    const id=digest([db.id,c.id,v.number,v.digest,person,task,ref]);
    due.set(id,{person,task,version:v.number,message:turn.office?
      'A lease needs your attention. Check your assigned work.':turn.message});
  }
  return due;
}

// Only the active task is visible. Keep the stable receipts for retries and
// read state, including an unchanged task made temporarily unavailable.
export function leaseNotices(db,c,who,action,data,now) {
  const due=dueActions(db,c,now);
  const ledger=c.notices ||= [];
  const inbox=action==='notices' || action==='markNoticeRead';
  if (action!=='markNoticeRead') {
    for (const [id,entry] of due) {
      // Time can change the next task between commands. Only hydrate the
      // authenticated reader's own mailbox on a time-driven transition.
      if (inbox && entry.person!==who) {continue;}
      if (!ledger.some(n=>n.id===id)) {
        ledger.push({id,person:entry.person,task:entry.task,version:entry.version,createdAt:now,
          readAt:null,email:emailFor(entry.person)});
      }
    }
  }
  const mine=ledger.filter(n=>n.person===who && due.get(n.id)?.person===who);
  if (action==='markNoticeRead') {
    const item=mine.find(n=>n.id===data.id);
    requireValue(item);
    item.readAt ||= now;
  }
  if (inbox) {
    return {items:mine.map(n=>({id:n.id,version:n.version,createdAt:n.createdAt,read:Boolean(n.readAt),
      message:due.get(n.id).message,email:n.email}))};
  }
}
