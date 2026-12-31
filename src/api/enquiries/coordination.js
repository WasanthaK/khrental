// A broker appointment adds decisions and follow-up to one existing LK enquiry.
// Authoritative applications, reservations, signatures and payments stay in their own stores.
import {createHash} from 'node:crypto';
import {enquiryError,isUuid} from './contract.js';
import {parseViewingAction} from './viewingContract.js';

const day=86400000;
export const guard=(ok,status=404)=>{
  if (!ok) {
    const errors={
      404:['COORDINATION_UNAVAILABLE','No current task is available.'],
      400:['INVALID_COORDINATION','Check the details and try again.'],
      409:['COORDINATION_CHANGED','This task changed. Check the latest update.']
    };
    throw enquiryError(status,...errors[status]);
  }
};
export const exact=(value,keys)=>{
  guard(value && Object.getPrototypeOf(value)===Object.prototype && Object.keys(value).length===keys.length &&
    keys.every(k=>Object.hasOwn(value,k)),400);
};
const amount=n=>Number.isSafeInteger(n) && n>0 && n<=99999999;
const expiry=(until,now)=>Number.isSafeInteger(until) && until>now && until<=now+day*365;
const oneOf=(choice,choices)=>guard(choices.includes(choice),400);
export const sameId=(a,b)=>typeof a==='string' && !!a && typeof b==='string' && a.toLowerCase()===b.toLowerCase();

export function progress(f,s,now) {
  const closed=f.signed || f.agreement==='active';
  const expired=f.hold && f.hold<=now && ['accepted','agreement'].includes(f.offer);
  const stopped=!['pending','responded'].includes(f.enquiry) ||
    ['declined','withdrawn'].includes(f.application) || ['withdrawn','declined','expired','invalidated'].includes(f.offer) ||
    f.agreement==='cancelled' || expired || (f.offer==='offered' && f.offerEnd<=now);
  const eligible=!!s && f.authorised && s.end>now && !stopped && !closed;
  const pendingConsent=eligible && s.status==='awaitingRenter';
  const invited=eligible && s.status==='invited';
  const accepted=eligible && s.status==='accepted';
  const active=accepted && now>=s.start;
  const lead=active?'broker':'owner';
  let phase,turn;
  if (closed) {[phase,turn]=['handover','owner'];}
  else if (stopped) {[phase,turn]=['stopped',null];}
  else if (pendingConsent) {[phase,turn]=['brokerConsent','renter'];}
  else if (invited) {[phase,turn]=['invitation','broker'];}
  else if (accepted && !active) {[phase,turn]=['scheduled','owner'];}
  else if (f.offer==='agreement') {
    if (f.paused) {[phase,turn]=['paused',null];}
    else if (f.signer) {[phase,turn]=['signature',f.signer];}
    else if (f.waiting) {[phase,turn]=['review',f.waiting];}
    else if (f.approved || f.sent) {[phase,turn]=['signing',lead];}
    else if (f.prepared || (s && s.draft===f.document)) {[phase,turn]=['checkDraft','owner'];}
    else {[phase,turn]=['prepare',lead];}
  } else if (f.offer==='accepted') {
    const proposed=active && s.proposal && f.templates?.some(t=>t.key===s.proposal.key);
    if (!proposed) {[phase,turn]=['draft',lead];}
    else if (s.checklist!=='ready' || f.draftMissing) {[phase,turn]=['correctDraft','broker'];}
    else {[phase,turn]=['reviewProposal','owner'];}
  }
  else if (f.offer==='offered') {
    if (s?.request && s.request.offer===f.offerVersion) {
      [phase,turn]=s.request.relayed || !active?['respond','owner']:['relay',lead];
    } else {[phase,turn]=['offer','renter'];}
  } else if (f.application==='accepted') {[phase,turn]=['terms','owner'];}
  else if (f.application==='submitted') {
    [phase,turn]=active && s.recommendation?.version!==f.applicationVersion?['recommend','broker']:['choose','owner'];
  } else if (f.viewing==='completed'||f.application==='needs_information') {[phase,turn]=['apply','renter'];}
  else {[phase,turn]=['viewing',f.viewing==='proposed'?'renter':lead];}
  return {lead,phase,turn,active,pendingConsent,invited,accepted,closed,stopped};
}

// Revisions also cover changes from other screens, including a replaced lease draft.
function token(f,s,p) {
  return createHash('sha256').update(JSON.stringify([f,s?.revision||0,p.phase,p.turn])).digest('hex');
}

export function project(f,s,role,now) {
  const p=progress(f,s,now);
  const owner=role==='owner',broker=role==='broker',renter=role==='renter';
  guard(owner||broker||renter);
  if (broker) {guard(p.invited||p.accepted);}
  const actions=[];
  if (!p.stopped && !p.closed) {
    if (owner) {
      if (!p.accepted && !p.invited && !p.pendingConsent) {actions.push('invite');}
      if (p.active && !s.question) {actions.push('ask');}
      if (p.accepted || p.invited || p.pendingConsent) {actions.push('replace');}
      if (s && ['awaitingRenter','invited','accepted'].includes(s.status)) {actions.push('takeOver');}
    }
    if (renter && p.pendingConsent) {actions.push('allowBroker','keepOwner');}
    if (broker && p.invited) {actions.push('acceptWork','declineWork');}
    if (broker && p.active) {
      if (p.phase==='viewing' && f.viewingsEnabled) {actions.push('viewing');}
      if (p.phase==='recommend') {actions.push('recommend');}
      if (p.phase==='draft' || p.phase==='correctDraft') {actions.push('proposeDraft');}
      if (p.phase==='prepare') {actions.push('prepare');}
      if (p.phase==='signing') {actions.push('schedule');}
      if (['signature','review','offer','apply','choose'].includes(p.phase) &&
          (!s.reminder || s.reminder.phase!==p.phase || s.reminder.turn!==p.turn ||
            s.reminder.document!==f.document || now-s.reminder.at>=day)) {actions.push('remind');}
      if (p.phase==='relay') {actions.push('relay');}
      if (s.question) {actions.push('update');}
    }
    if (renter && p.active && p.phase==='offer') {actions.push('counter');}
  }
  const view={phase:p.phase,turn:p.turn,lead:p.lead,role,actions,revision:token(f,s,p)};
  if (typeof f.firstRentBeforeKeys==='boolean' && (owner||renter||p.active)) {view.firstRentBeforeKeys=f.firstRentBeforeKeys;}
  if (actions.includes('proposeDraft')) {
    if (p.phase==='correctDraft' && f.draftMissing) {view.draftMissing=true;}
    view.templates=(f.templates||[]).map(({id,name,version})=>({id,name,version}));
    view.dates=f.dates;
    view.fees=f.fees;
  }
  if (owner) {view.appointed=!!s;}
  if (owner || broker) {
    if (s) {Object.assign(view,{fee:s.fee,start:s.start,end:s.end,status:s.status});}
    if (broker && !p.active) {return view;}
    if (s?.question && p.active) {view.question=true;}
    if (s?.latest && !p.stopped && !p.closed &&
        (!['counter','relay'].includes(s.latest.action) || ['relay','respond'].includes(p.phase)) &&
        (!['prepare','schedule','remind','recommend'].includes(s.latest.action) ||
          (s.latest.action==='prepare' && p.phase==='checkDraft') ||
          (s.latest.action==='schedule' && s.appointment?.document===f.document) ||
          (s.latest.action==='recommend' && s.recommendation?.version===f.applicationVersion) ||
          (s.latest.action==='remind' && s.reminder?.phase===p.phase && s.reminder.document===f.document))) {
      view.latest=s.latest;
    }
    if (s?.recommendation && s.recommendation.version===f.applicationVersion && f.application==='submitted') {
      view.recommendation=s.recommendation.result;
    }
    if (s && s.draft===f.document && p.phase==='checkDraft') {view.checklist=s.checklist;}
  }
  if (p.active || owner || (renter && p.pendingConsent)) {view.broker=f.name;}
  if (s?.question && p.active && (owner || broker)) {
    view.replyBy=s.question+day;
    view.late=now>=view.replyBy;
  }
  if (s?.request && s.request.offer===f.offerVersion && ['relay','respond'].includes(p.phase)) {view.requested=s.request.rent;}
  if (p.active && s?.appointment && s.appointment.document===f.document && ['signing','signature'].includes(p.phase)) {
    view.meeting=s.appointment.at;
    if (s.appointment.place) {view.meetingPlace=s.appointment.place;}
  }
  if (p.active && (s?.reminder?.turn===role || (s?.reminder?.turn==='both' && !broker)) && s.reminder.phase===p.phase && s.reminder.document===f.document) {view.reminder=true;}
  if (!p.closed && !p.stopped) {
    if (f.offer==='offered') {view.deadline=f.offerEnd;}
    if (['agreement','accepted'].includes(f.offer)) {view.deadline=f.hold;}
    if (f.rent && f.offer) {view.rent=f.rent;view.deposit=f.deposit;}
    if (f.viewingAt && p.phase==='viewing') {view.visit=f.viewingAt;}
  }
  return view;
}

export function change(f,previous,role,body,now) {
  exact(body,['action','revision','data']);
  const {revision,action,data}=body;
  const v=project(f,previous,role,now);
  guard(revision===v.revision,409);
  guard(v.actions.includes(action));
  let s=structuredClone(previous||{});
  let viewing;
  const event={action,at:now};
  switch (action) {
  case 'invite':
  case 'replace':{
    exact(data,['broker','start','end','fee','agree']);
    const start=data.start===null?now:data.start;
    guard(isUuid(data.broker) && expiry(data.end,now) && Number.isSafeInteger(start) &&
      start>=now && start<data.end && amount(data.fee) && data.agree===true,400);
    guard(action!=='replace'||!sameId(data.broker,s.profile),409);
    // Replacement needs new consent. Previous fee and introduction history remain in the log.
    s={profile:data.broker,status:'awaitingRenter',start,end:data.end,fee:data.fee};
    if (previous?.request && previous.request.offer===f.offerVersion && f.offer==='offered') {s.request={...previous.request,relayed:true};}
    Object.assign(event,{start,end:s.end,fee:s.fee});
    break;
  }
  case 'allowBroker':
  case 'keepOwner':
    exact(data,[]);
    s.status=action==='allowBroker'?'invited':'declined';
    event.profile=s.profile;
    break;
  case 'acceptWork':
    exact(data,['agree']);guard(data.agree===true,400);s.status='accepted';
    Object.assign(event,{start:s.start,end:s.end,fee:s.fee});break;
  case 'declineWork':
  case 'takeOver':
    exact(data,[]);s.status=action==='takeOver'?'revoked':'declined';
    delete s.question;delete s.reminder;delete s.appointment;delete s.proposal;
    if (s.request) {s.request.relayed=true;}
    break;
  case 'ask':exact(data,[]);s.question=now;break;
  case 'update':
    exact(data,['note']);oneOf(data.note,['onTime','delayed','waiting']);
    event.note=data.note;delete s.question;break;
  case 'viewing':
    viewing=parseViewingAction(data,true);event.outcome=viewing.action;break;
  case 'recommend':
    exact(data,['result']);oneOf(data.result,['proceed','check','wait']);
    s.recommendation={version:f.applicationVersion,result:data.result};event.result=data.result;break;
  case 'counter':
    exact(data,['rent']);guard(amount(data.rent)&&data.rent!==f.rent,400);
    s.request={offer:f.offerVersion,rent:data.rent,relayed:false};event.rent=data.rent;break;
  case 'relay':exact(data,[]);s.request.relayed=true;event.rent=s.request.rent;break;
  case 'proposeDraft':{
    exact(data,['templateId','checklist']);
    oneOf(data.checklist,['ready','correction']);
    const template=f.templates?.find(item=>sameId(item.id,data.templateId));
    guard(template,400);
    s.proposal={key:template.key,version:f.offerVersion,content:template.content};
    s.checklist=data.checklist;event.checklist=data.checklist;break;
  }
  case 'prepare':
    exact(data,['checklist']);oneOf(data.checklist,['ready','correction']);
    s.draft=f.document;s.checklist=data.checklist;event.checklist=data.checklist;break;
  case 'schedule':{
    // Older clients suggest a time only. Never store a free-text address here.
    const hasPlace=data!=null&&Object.hasOwn(data,'place');
    exact(data,hasPlace?['at','place']:['at']);
    if (hasPlace) {oneOf(data.place,['home','notary','other']);}
    guard(expiry(data.at,now) && data.at<s.end && data.at<f.hold,400);
    s.appointment={at:data.at,document:f.document,place:data.place??'other'};
    event.meeting=data.at;break;
  }
  case 'remind':
    exact(data,[]);s.reminder={at:now,turn:v.turn,phase:v.phase,document:f.document};event.turn=v.turn;break;
  default:guard(false);
  }
  s.latest=event;s.revision=(previous?.revision||0)+1;
  return {state:s,event,viewing};
}
