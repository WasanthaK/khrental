import {digest, hasHold, instant, member, requireValue, step, text} from './cases.js';
import {qualified} from './professionals.js';
import {balance} from './balance.js';
import {dutyReady} from './costs.js';

const operations=({actor,db})=>requireValue(actor.id===db.handler && actor.strong && actor.roles.includes('operations'));
const activeOfficer=ctx=>qualified(ctx.db,ctx.c.tasks.notary.owner,'notary',ctx.c,ctx.now);
function officer(ctx) {
  requireValue(ctx.clear && !ctx.side && agreed(ctx.c,ctx.v,ctx.actor.id) && ctx.actor.id===ctx.c.tasks.notary.owner && activeOfficer(ctx));
}
function consentNotary(ctx,data) {
  const {db,c,now,side,v}=ctx;
  requireValue(ctx.clear && db.starts && side && data.version===v.number && data.confirm===true &&
    db.servicesCleared && !v.signatures.length && ![c.owner,c.renter].includes(data.person) &&
    qualified(db,data.person,'notary',c,now),'CHECK_NOTARY');
  c.notaryChoices ||= {};
  c.notaryChoices[side]={person:data.person,digest:v.digest,version:v.number,at:now};
  return {recorded:true};
}
function agreed(c,v,person) {
  return ['owner','renter'].every(side=>{
    const choice=c.notaryChoices?.[side];
    return choice?.person===person && choice.digest===v.digest && choice.version===v.number;
  });
}
function assign(ctx,data) {
  operations(ctx);
  const {db,c,now}=ctx;
  requireValue(ctx.clear && db.servicesCleared && agreed(c,ctx.v,data.person) && qualified(db,data.person,'notary',c,now) &&
    ![c.owner,c.renter].includes(data.person) && !ctx.v.signatures.length,'CHECK_NOTARY');
  if (c.tasks.notary.owner===data.person) {return {assigned:true};}
  if (c.appointment) {c.history.push({type:'notary-changed',at:ctx.now,appointment:c.appointment});}
  c.tasks.authority=step(data.person,'pending',c.rule.source);
  c.tasks.notary.status='pending';
  c.tasks.notary.owner=data.person;
  c.tasks.filing.owner=data.person;
  c.appointment=null;
  return {assigned:true};
}
function authority(ctx,data) {
  officer(ctx);
  const {c,actor}=ctx;
  requireValue(!ctx.v.signatures.length && data.confirm===true && data.title===c.title && data.home===c.home && data.owner===c.owner);
  Object.assign(c.tasks.authority,{status:'verified',reviewer:actor.id,evidence:text(data.evidence)});
  return {verified:true};
}
function ready(ctx) {
  const {c,db,v,now,clear}=ctx;
  const approved=[c.owner,c.renter].every(id=>member(db,id,now) &&
    v.approvals.some(x=>x.actor===id && x.digest===v.digest));
  const amounts=balance(c,v);
  return Boolean(db.starts && !amounts.pending && !amounts.reconcile && clear && db.servicesCleared && agreed(c,v,c.tasks.notary.owner) && approved && v.matched && !c.tasks.correction && !hasHold(c) &&
    Object.values(c.reviews).every(r=>['withdrawn','closed','declined'].includes(r.state)) &&
    !(c.proposals || []).some(p=>p.version===v.number && p.status!=='accepted') &&
    c.tasks.authority.status==='verified' && dutyReady(ctx) && activeOfficer(ctx) && v.document.language==='en');
}
// Only the LK home rehearsal reaches execution. Presence expires on the
// property's calendar day, independent of the server or browser timezone.
const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',dateStyle:'short'});
function validMeeting(ctx) {
  const {c,v,db,now}=ctx,a=c.appointment;
  return Boolean(a && c.tasks.notary.status==='booked' && ready(ctx) &&
    a.officer===c.tasks.notary.owner && a.digest===v.digest && a.version===v.number &&
    (a.time>now || localDay.format(Date.parse(a.time))===localDay.format(Date.parse(now))) &&
    a.witnesses.every(id=>member(db,id,now)?.roles.includes('witness')));
}

export function meetingView(ctx) {
  const {c,v}=ctx;
  if (c.status==='active' || v.attestation) {return {};}
  if (!validMeeting(ctx)) {
    if (v.signatures.length) {
      return {signingReview:activeOfficer(ctx)?'notary':'operations'};
    }
    return c.tasks.notary.status==='booked' ? {reschedule:true} : {};
  }
  const {time,venue}=c.appointment;
  return {appointment:{time,venue:venue || null},atMeeting:Boolean(c.appointment.attendance && time<=ctx.now)};
}

function book(ctx,data,continuation) {
  const {c,v,now}=ctx;
  officer(ctx);
  requireValue(ready(ctx) && v.signatures.length===(continuation?1:0) && data.originals===true && data.version===v.number &&
    instant(data.time)>=now && data.time<c.duty.until && data.time<c.rule.until && data.mode==='in-person','CHECK_APPOINTMENT');
  const witnesses=data.witnesses;
  requireValue(Array.isArray(witnesses) && witnesses.length===c.rule.witnesses &&
    new Set(witnesses).size===witnesses.length && witnesses.every(id=>
      ![c.owner,c.renter,ctx.actor.id].includes(id) && member(ctx.db,id,now)?.roles.includes('witness')),'CHECK_WITNESSES');
  const venue=data.venue==null?null:text(data.venue,300);
  if (continuation) {
    // Never change the sealed version or the first signature. Only the
    // assigned notary may record a decision to reconvene in this exercise.
    requireValue(!validMeeting(ctx) && data.confirm===true && data.digest===v.digest,'CHECK_CONTINUATION');
    c.history.push({type:'signing-continuation',at:now,by:ctx.actor.id,digest:v.digest,
      decision:text(data.evidence),prior:c.appointment});
  }
  c.appointment={time:data.time,venue,witnesses,officer:ctx.actor.id,version:v.number,digest:v.digest,continuation};
  c.tasks.notary.status='booked';
  return {booked:true};
}
function appointment(ctx,data) {return book(ctx,data,false);}
function reconvene(ctx,data) {return book(ctx,data,true);}
function present(ctx) {
  return validMeeting(ctx) && ctx.c.appointment.officer===ctx.actor.id && ctx.c.appointment.time<=ctx.now;
}
function attendance(ctx,data) {
  const {c,actor,now}=ctx;
  const a=c.appointment;
  requireValue(a && (actor.id===a.officer || (actor.id===ctx.db.handler && actor.roles.includes('operations') && actor.strong)));
  const continuing=ctx.v.signatures.length===1 && a.continuation && !a.attendance;
  requireValue(!ctx.v.signatures.length || continuing,'FROZEN');
  const reason=!activeOfficer(ctx)?'Credential expired':!present(ctx)?'Recheck appointment':
    data.originals!==true || !Array.isArray(data.here) || ![c.owner,c.renter,a.officer,...a.witnesses].every(id=>data.here.includes(id))?
      'Originals or participants missing':null;
  if (reason) {
    // A failed return visit must not erase the prior signed evidence.
    if (continuing) {
      c.history.push({type:'missed-continuation',at:now,reason,appointment:a});
      c.appointment=null;
      c.tasks.notary.status='review';
      return {reschedule:true,reason,owner:c.tasks.notary.owner};
    }
    c.history.push({type:'reschedule',reason,at:now,appointment:a});
    c.tasks.notary.status='reschedule';
    c.appointment=null;
    return {reschedule:true,reason,owner:ctx.db.handler};
  }
  officer(ctx);
  a.attendance={confirmedAt:now,evidence:text(data.evidence)};
  return {attended:true};
}
function signature(ctx,data) {
  const {c,v,now}=ctx;
  officer(ctx);
  requireValue(present(ctx) && c.appointment.attendance && data.mode==='paper' &&
    [c.owner,c.renter].includes(data.person) && data.digest===v.digest && !v.attestation,'CHECK_SIGNATURE');
  const existing=v.signatures.find(s=>s.person===data.person);
  if (existing) {requireValue(existing.evidence===data.evidence,'FROZEN');}
  else {v.signatures.push({person:data.person,evidence:text(data.evidence),at:now,officer:ctx.actor.id});}
  return {count:v.signatures.length};
}
function attest(ctx,data) {
  const {c,actor,v,now}=ctx;
  officer(ctx);
  requireValue(present(ctx) && v.signatures.length===2 && !v.attestation,'CHECK_ATTESTATION');
  if (digest(data.document)!==v.digest || data.addition!=='attestation') {
    c.tasks.correction=step(actor.id,'professional-review',c.rule.source);
    return {held:true};
  }
  // Build the readable practice copy from the frozen package. A supplied
  // evidence reference must never replace the approved text or annexes.
  const copy=['Practice copy · Version '+v.number,v.document.body,
    ...v.document.annexes.map(a=>a.name+'\n'+a.content),'Fictional example. No legal effect.'].join('\n\n');
  v.attestation={at:now,officer:actor.id,copy,copyHash:digest(copy),copyReference:text(data.copy),
    original:text(data.original),binding:v.digest};
  Object.assign(c.tasks.notary,{status:'attested',evidence:v.attestation.copyHash,reviewer:actor.id});
  Object.assign(c.tasks.filing,{status:'confirm-deadline',trigger:now});
  return {attested:true};
}
function filing(ctx,data) {
  const {c,actor,v,now}=ctx;
  officer(ctx);
  const task=c.tasks.filing;
  requireValue(v.attestation && !c.tasks.correction && data.digest===v.digest,'CHECK_FILING');
  if (data.outcome==='clock') {
    requireValue(!task.originalDue && instant(data.due)>=task.trigger && data.source===c.rule.filingSource &&
      data.calendar===c.rule.calendar && Boolean(data.calendar),'CHECK_DEADLINE');
    Object.assign(task,{originalDue:data.due,due:data.due,calendar:data.calendar,source:data.source,status:'open'});
  } else {
    const transitions={open:['submitted'],submitted:['rejected','registered'],rejected:['submitted']};
    requireValue(transitions[task.status]?.includes(data.outcome),'CHECK_FILING');
    task.status=data.outcome;
    task.evidence=text(data.receipt);
    task.registry=text(data.registry);
    task.reviewer=actor.id;
  }
  c.filings.push({at:now,by:actor.id,...task});
  return {status:task.status,originalDue:task.originalDue};
}
function followUp(ctx) {
  operations(ctx);
  const {c,now}=ctx;
  const task=c.tasks.filing;
  if (task.originalDue && now>task.originalDue && task.status!=='registered' && !task.escalated) {
    task.escalated=now;
    ctx.db.incidents.push({caseId:c.id,at:now,owner:task.owner,task:'overdue-filing',escalate:ctx.db.handler});
  }
  return {status:task.status,owner:task.owner,escalated:Boolean(task.escalated),originalDue:task.originalDue};
}
function activate(ctx) {
  operations(ctx);
  const {c,db,now,v}=ctx;
  if (c.status==='active') {return {active:true,replay:true};}
  const home=db.homes.find(x=>x.id===c.home);
  const checks=[
    [db.starts && ready(ctx),'Check the parties and execution requirements.'],
    [v.signatures.length===2 && v.attestation?.binding===v.digest && digest(v.attestation.copy)===v.attestation.copyHash && c.tasks.notary.status==='attested','Verify the signed copy.'],
    [c.tasks.filing.status==='registered' && c.tasks.filing.evidence,'Confirm the filing outcome.'],
    [home && home.owner===c.owner && home.renter===c.renter && home.membership && home.reservationUntil>now,'Check the reservation and renter access.'],
    [home?.start<=now && home?.end>now,'Check the tenancy dates.'],
    [Number(v.document.deposit)===0 || (home?.depositReference && home.deposit===v.document.deposit),'Verify the deposit.'],
    [home?.checklist && home?.keys,'Complete the move-in checks.'],
    [!db.occupancy.some(o=>o.home===c.home),'Review the existing occupancy.']
  ];
  const missing=checks.find(([ok])=>!ok);
  if (missing) {return {active:false,next:missing[1]};}
  // This transaction changes only the disposable workspace. It never writes
  // the real occupancy, membership, signature, billing or notification tables.
  c.status='active';
  c.tasks.handover.status='complete';
  db.occupancy.push({caseId:c.id,home:c.home,at:now,by:ctx.actor.id,version:v.number});
  db.effects.push({caseId:c.id,type:'handover',parties:[c.owner,c.renter],digest:v.attestation.copyHash});
  return {active:true,replay:false};
}
export const executionActions={consentNotary,assign,authority,appointment,reconvene,attendance,signature,attest,filing,followUp,activate,
  instrument(ctx) {
    officer(ctx);
    const {c,v}=ctx;
    return {version:v.number,digest:v.digest,document:v.document,home:c.home,owner:c.owner,title:c.title,
      duty:c.duty,appointment:c.appointment,filing:c.tasks.filing};
  },
  callback(ctx,data) {
    operations(ctx);
    const key=digest(text(data.reference));
    if (!ctx.c.history.some(entry=>entry.type==='ignored-provider' && entry.key===key)) {
      ctx.c.history.push({type:'ignored-provider',key,at:ctx.now});
    }
    return {ignored:true};
  },
  copy({c,side,v}) {
    requireValue(side && c.status==='active' && v.attestation?.copyHash===digest(v.attestation?.copy));
    return {copy:v.attestation.copy,digest:v.attestation.copyHash,version:v.number};
  },
  renewal({side,c,db,now}) {
    requireValue(side && c.status==='active' && db.starts);
    c.renewal ||= {requestedBy:side,at:now,approvals:[],tasks:{
      classification:step(db.handler,'pending',null),authority:step(db.handler,'pending',null)}};
    return {requires:['new-case','current-rules','authority'],carryApprovals:false};
  }
};
