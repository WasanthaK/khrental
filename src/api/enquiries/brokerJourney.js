// One fictional LK unit, one current enquiry and two independently verified parties.
// This reducer is shared by the practice API and the offline walkthrough. No side effects.
const day = 86400000;
const hour = 3600000;
const stages = {
  appoint: ['owner','invite','selfManage'],
  invitation: ['invited','acceptWork','declineWork'],
  advert: ['lead','prepareAdvert'],
  permission: ['owner','approveAdvert','returnAdvert'],
  publish: ['lead','publish'],
  visits: ['lead','bookVisit','inviteApplicant','changeAdvert'],
  visiting: ['lead','inviteApplicant','bookVisit','changeAdvert'],
  applying: ['renter','apply','applyWithoutCheck'],
  checking: ['lead','recommend','reportPending'],
  choosing: ['owner','issue','waitForCheck','decline'],
  offered: ['renter','acceptOffer','counter','decline'],
  negotiating: ['lead','relay'],
  countered: ['owner','issue','keepRent','decline'],
  expired: ['owner','issue','decline'],
  draft: ['lead','prepareDraft'],
  ownerReview: ['owner','shareDraft','returnDraft'],
  renterReview: ['renter','approveDraft','correct'],
  schedule: ['lead','scheduleSigning'],
  ownerSign: ['owner','sign','correct'],
  renterSign: ['renter','sign','correct'],
  paper: ['owner','returnCopy'],
  checkingCopy: ['reviewer','acceptCopy','missingPage'],
  payment: ['renter','provideSlips'],
  credit: ['owner','checkDeposit','checkRent'],
  keys: ['owner','giveKeys'],
  received: ['renter','confirmKeys'],
  delivered: ['owner','confirmKeys'],
  closed: [null],
  declined: [null]
};
const finished = new Set(['paper','checkingCopy','payment','credit','keys','received','delivered','closed']);
export const practiceRoles = ['owner','broker','renter','relief','reviewer'];
const fault = (code='NOT_ASSIGNED',status=404)=>{
  throw Object.assign(new Error(status===404?'This practice task is unavailable.':'Check the latest task and try again.'),{status,code});
};
const check = (ok)=>{if (!ok) {fault('INVALID_ACTION',400);}};
const exact = (object,keys)=>{
  check(object && Object.getPrototypeOf(object)===Object.prototype &&
    Object.keys(object).length===keys.length && keys.every(k=>Object.hasOwn(object,k)));
};
const money = value=>{check(Number.isSafeInteger(value) && value>0 && value<=99999999);return value;};
const deadline = (value,now)=>{
  check(Number.isSafeInteger(value) && value>now && value<=now+90*day);
  return value;
};

export function newLetting(now) {
  return {phase:'appoint',revision:0,changedAt:now,lead:'owner',invited:null,
    fee:50000,deposit:100000,rent:50000,version:0,offerNumber:0,
    signed:[],confirmed:[],receipts:[],events:[],reminder:null,revoked:[],fees:[]};
}

function move(s,phase,now) {
  s.phase=phase;
  s.nextBy=now+day;
  s.reminder=null;
}
function record(s,actor,action,now,note) {
  s.revision+=1;
  s.changedAt=now;
  const event={action,actor,at:now,revision:s.revision};
  if (action==='update') {event.note=note;}
  if (action==='bookVisit') {event.visit=s.visit;}
  if (['issue','keepRent','counter','changeAdvert','prepareAdvert'].includes(action)) {
    event.amount=action==='counter'?s.requested:s.rent;
  }
  if (['prepareDraft','sign','correct','returnDraft'].includes(action)) {event.version=s.version;}
  s.events.push(event);
}
function handBack(s,now) {
  const old=s.lead;
  if (old!=='owner' && !s.revoked.includes(old)) {s.revoked.push(old);}
  s.invited=null;
  s.lead='owner';
  s.endAt=null;
  // Unpublish the old broker's draft and links. A reserved unit stays reserved.
  if (['advert','permission','publish','visits','visiting'].includes(s.phase)) {
    s.live=false;
    move(s,'advert',now);
  }
  s.reminder=null;
  s.question=false;
}
function refresh(state,now) {
  const s=structuredClone(state);
  if (s.invited && now>=s.endAt) {
    s.invited=null;
    s.endAt=null;
    if (s.phase==='invitation') {move(s,'appoint',now);}
    record(s,'system','invitationExpired',now);
  }
  if (s.lead!=='owner' && !finished.has(s.phase) && now>=s.endAt) {
    handBack(s,now);
    record(s,'system','appointmentExpired',now);
  }
  if (['offered','countered','negotiating'].includes(s.phase) && now>=s.offerUntil) {
    s.requested=null;move(s,'expired',now);
    record(s,'system','offerExpired',now);
  }
  if (s.phase==='declined') {s.live=false;s.question=false;}
  return s;
}
function turn(s) {
  const [who]=stages[s.phase];
  if (s.invited) {return s.invited;}
  return who==='lead'?s.lead:who;
}
function by(s) {
  if (s.invited) {return s.endAt;}
  if (['offered','negotiating','countered'].includes(s.phase)) {return s.offerUntil;}
  return s.nextBy;
}
function rights(s,role) {
  if (!practiceRoles.includes(role) || s.revoked.includes(role)) {return false;}
  if (role==='broker'||role==='relief') {return role===s.lead || role===s.invited;}
  if (role==='reviewer') {return s.phase==='checkingCopy';}
  if (role==='renter') {return !['appoint','invitation','advert','permission','publish','visits'].includes(s.phase);}
  return true;
}
function permitted(s,role,now) {
  if (!rights(s,role)) {return [];}
  const open=!finished.has(s.phase) && s.phase!=='declined';
  let list=turn(s)===role?stages[s.phase].slice(1):[];
  if (s.invited) {
    list=role===s.invited?['acceptWork','declineWork']:role==='owner'?['takeOver']:[];
    return list;
  }
  if (s.phase==='credit') {list=list.filter(a=>!s.receipts.includes(a)&&(a!=='checkRent'||s.firstRentBeforeKeys!==false));}
  if (!s.referenceConsent || s.check==='checked') {list=list.filter(a=>!['reportPending','waitForCheck'].includes(a));}
  if (role==='owner' && s.lead!=='owner' && open) {
    if (!s.question) {list.push('ask');}
    list.push('takeOver');
    if (s.lead==='broker' && !s.revoked.includes('relief')) {list.push('replace');}
  }
  if (s.removalPending && role===(finished.has(s.phase)?'owner':s.lead)) {list.push('removeAdverts');}
  if (role===s.lead && s.question && open) {list.push('update');}
  if (role==='renter' && s.referenceConsent && ['checking','choosing'].includes(s.phase)) {list.push('withdrawConsent');}
  if (role===s.lead && open && role!==turn(s) && (now>=by(s) || ['ownerSign','renterSign'].includes(s.phase)) &&
      (!s.reminder || now-s.reminder.at>=day)) {list.push('remind');}
  return list;
}
function command(s,role,action,v,now) {
  const go=stage=>move(s,stage,now);
  const noInput=()=>exact(v,[]);
  switch (action) {
  case 'invite':
  case 'replace':
    exact(v,['fee','endAt','agree']);
    check(v.agree===true);
    if (action==='replace') {handBack(s,now);}
    s.invited=action==='invite'?'broker':'relief';
    s.endAt=deadline(v.endAt,now);
    s.fee=money(v.fee);
    if (action==='invite') {go('invitation');}
    break;
  case 'acceptWork':
    exact(v,['agree']);check(v.agree===true);
    s.lead=s.invited;
    s.invited=null;
    s.appointment={broker:s.lead,accepted:now,endAt:s.endAt,fee:s.fee};
    if (s.phase==='invitation') {go('advert');}
    break;
  case 'declineWork':
    noInput();s.invited=null;s.endAt=null;
    if (s.phase==='invitation') {go('appoint');}
    break;
  case 'selfManage':noInput();go('advert');break;
  case 'takeOver':
    noInput();handBack(s,now);
    if (s.phase==='invitation') {go('appoint');}
    break;
  case 'ask':noInput();s.question=true;break;
  case 'removeAdverts':noInput();s.removalPending=false;s.removedAt=now;break;
  case 'update':
    exact(v,['note']);check(['onTime','waiting','delayed'].includes(v.note));
    s.question=false;break;
  case 'remind':noInput();s.reminder={target:turn(s),at:now};break;
  case 'prepareAdvert':
  case 'changeAdvert':
    exact(v,['rent','channel']);
    check(['social','web','both'].includes(v.channel));
    s.rent=money(v.rent);s.channel=v.channel;s.live=false;
    s.advertVersion=(s.advertVersion||0)+1;
    go('permission');break;
  case 'returnAdvert':noInput();go('advert');break;
  case 'approveAdvert':noInput();s.approved=s.advertVersion;go('publish');break;
  case 'publish':
    noInput();check(s.approved===s.advertVersion);s.live=true;go('visits');break;
  case 'bookVisit':
    exact(v,['at']);s.visit=deadline(v.at,now);go('visiting');s.nextBy=s.visit+hour;break;
  case 'inviteApplicant':
    exact(v,['consent']);check(v.consent===true);
    s.introduction={broker:s.lead,fee:s.lead==='owner'?0:s.fee,at:now};
    go('applying');break;
  case 'apply':
  case 'applyWithoutCheck':
    exact(v,['consent']);check(v.consent===true);
    s.referenceConsent=action==='apply';s.appliedAt=now;
    go('checking');break;
  case 'withdrawConsent':
    noInput();s.referenceConsent=false;s.check=null;go('checking');break;
  case 'recommend':
  case 'reportPending':
    noInput();s.check=s.referenceConsent?(action==='recommend'?'checked':'pending'):'notRequested';
    go('choosing');break;
  case 'waitForCheck':noInput();go('checking');break;
  case 'decline':noInput();s.live=false;go('declined');break;
  case 'issue':
  case 'keepRent':
    exact(v,Object.hasOwn(v,'firstRentBeforeKeys')?['until','firstRentBeforeKeys']:['until']);
    if (Object.hasOwn(v,'firstRentBeforeKeys')) {
      check(typeof v.firstRentBeforeKeys==='boolean');s.firstRentBeforeKeys=v.firstRentBeforeKeys;
    }
    s.offerUntil=deadline(v.until,now);
    if (s.phase==='countered' && action==='issue') {s.rent=s.requested;}
    s.requested=null;s.offerNumber++;go('offered');break;
  case 'counter':
    exact(v,['rent']);s.requested=money(v.rent);check(s.requested!==s.rent);go('negotiating');break;
  case 'relay':noInput();go('countered');break;
  case 'acceptOffer':
    noInput();s.live=false;s.removalPending=true;s.reserved=now;s.accepted={offer:s.offerNumber,deposit:s.deposit,rent:s.rent,at:now};
    go('draft');break;
  case 'prepareDraft':
    exact(v,['limit','route']);
    check(['simple','notary'].includes(v.route));
    s.limit=v.limit===null?null:money(v.limit);
    s.route=v.route;s.version++;s.signingAt=null;s.signed=[];s.approvals=[];
    go('ownerReview');break;
  case 'shareDraft':noInput();s.approvals=['owner'];go('renterReview');break;
  case 'returnDraft':
  case 'correct':
    noInput();
    s.voided??=[];
    s.voided.push({version:s.version,approvals:s.approvals,signed:s.signed,at:now});
    s.approvals=[];s.signed=[];s.signingAt=null;go('draft');break;
  case 'approveDraft':noInput();s.approvals.push('renter');go('schedule');break;
  case 'scheduleSigning':
    exact(v,['at']);s.signingAt=deadline(v.at,now);go('ownerSign');s.nextBy=s.signingAt;break;
  case 'sign':
    exact(v,['version','confirm']);
    check(v.version===s.version && v.confirm===true && s.approvals.length===2 && !s.signed.includes(role));
    s.signed.push(role);
    if (role==='owner') {go('renterSign');s.nextBy=s.signingAt;}
    else {
      s.question=false;
      go(s.route==='notary'?'paper':'payment');
    }
    break;
  case 'returnCopy':noInput();go('checkingCopy');break;
  case 'missingPage':noInput();go('paper');break;
  case 'acceptCopy':noInput();s.copyAccepted=now;go('payment');break;
  case 'provideSlips':
    // Only practice references. Never accept an account number, image or real bank data here.
    noInput();s.proof=s.firstRentBeforeKeys===false?['DP-300']:['DP-300','TX-301'];go('credit');break;
  case 'checkDeposit':
  case 'checkRent':
    noInput();s.receipts.push(action);
    if (s.receipts.length===s.proof.length) {go('keys');}
    break;
  case 'giveKeys':
    noInput();
    check(s.receipts.includes('checkDeposit') && (s.firstRentBeforeKeys===false||s.receipts.includes('checkRent')) && s.signed.length===2 && (s.route==='simple'||s.copyAccepted));
    go('received');break;
  case 'confirmKeys':
    noInput();s.confirmed.push(role);
    if (role==='renter') {go('delivered');}
    else {
      check(s.confirmed[0]==='renter');
      go('closed');
      // A replacement must never silently redirect or duplicate the original broker's claim.
      if (s.introduction.broker!=='owner') {
        s.fees.push({...s.introduction,status:s.introduction.broker===s.lead?'due':'review'});
      }
    }
    break;
  default:fault();
  }
}

// No raw state goes on the wire. A broker finishing a placement has no bank or lease view.
function project(s,role,now) {
  if (!rights(s,role)) {fault();}
  const task=turn(s);
  const due=by(s);
  const own=role==='owner';
  const broker=['broker','relief'].includes(role);
  const short=broker && finished.has(s.phase);
  const answer={role,revision:s.revision,phase:short && s.phase!=='closed'?'handover':s.phase,
    actor:short?null:task,actions:permitted(s,role,now),lead:finished.has(s.phase)?'owner':s.lead,
    nextBy:!short && task?due:null,late:!short && !!task && due<=now,
    reminder:s.reminder?.target===role,question:role===s.lead && s.question===true};
  if (role===s.invited) {return {...answer,phase:'invitation',fee:s.fee,endAt:s.endAt};}
  if (own || broker) {
    const claim=s.fees.find(f=>own || f.broker===role);
    answer.fee=s.phase==='closed'?(claim?.fee??0):s.fee;
    answer.endAt=s.endAt;
    answer.feeStatus=claim?.status;
    if (own && claim) {answer.feeRecipient=claim.broker;}
  }
  if (short) {return answer;}
  answer.rent=s.rent;answer.deposit=s.deposit;
  if (own || broker) {
    answer.removalPending=s.removalPending;
    Object.assign(answer,{channel:s.channel,live:s.live,check:s.check,referenceConsent:s.referenceConsent});
  }
  if (s.phase==='visiting') {answer.visit=s.visit;}
  if (s.requested && s.phase!=='expired') {answer.requested=s.requested;}
  if (s.version && (own || broker || !['draft','ownerReview'].includes(s.phase))) {
    Object.assign(answer,{version:s.version,limit:s.limit,route:s.route,signingAt:s.signingAt,signed:s.signed});
  }
  if (own || role==='renter') {
    answer.receipts=s.receipts;
    answer.proof=s.proof;
    answer.trialAvailable=own && s.phase==='closed';
    answer.appointed=s.invited || s.lead;
  }
  // Only decisions and milestones, never documents, contact details or private advice.
  if (own) {
    answer.activity=s.events.slice(-12);
    answer.awaitingUpdate=s.question===true;
    if (s.invited) {answer.phase='invitation';}
  }
  return answer;
}

export function runLetting(state,role,input,now) {
  check(Number.isSafeInteger(now) && now>0);
  const s=refresh(state,now);
  if (!rights(s,role)) {fault();}
  if (input?.action==='view') {
    exact(input,['action']);
    return {state:s,view:project(s,role,now)};
  }
  exact(input,['revision','action','data']);
  if (input.revision!==s.revision) {fault('TASK_CHANGED',409);}
  if (!permitted(s,role,now).includes(input.action)) {fault();}
  command(s,role,input.action,input.data,now);
  record(s,role,input.action,now,input.data.note);
  return {state:s,view:rights(s,role)?project(s,role,now):null};
}
