import {randomUUID} from 'node:crypto';
import {exact,guard,sameId} from './coordination.js';

// All times are supplied by SQL. Monetary amounts use the appointment's whole LKR unit.
export const day=86400000;
const validAmount=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
export const note=text=>{
  if(typeof text==='string'){text=text.replace(/\r\n?/g,'\n').trim();}
  guard(typeof text==='string'&&text.trim().length>=4&&text.length<=500&&!/\p{Cc}/u.test(text.replaceAll('\n','')),400);
  return text.trim();
};
const reference=value=>{
  guard(typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9./_-]{3,63}$/.test(value),400);
  return value.toUpperCase();
};
const businessDays=(now,n)=>{
  do {
    now+=day;
    const weekday=new Date(now+19800000).getUTCDay();
    if(weekday>0&&weekday<6){n--;}
  }while(n);
  return now;
};

// Read old settled and pending records without manufacturing a second receipt.
export const credits=s=>s.credits||(s.receipt?[{...s.receipt,amount:s.fee,reference:s.reference,method:s.method}]:[]);
const totalPaid=s=>credits(s).reduce((sum,c)=>sum+(c.reversed?0:c.amount),0);
export const balance=s=>(s.adjustedFee??s.fee)-totalPaid(s);
const localDay=now=>new Date(now+19800000).toISOString().slice(0,10);
const bankDay=(value,now)=>{
  guard(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value<=localDay(now)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,400);
  return value;
};
const attachment=image=>guard(typeof image==='string'&&image.length>0&&image.length<=220000,400);
const finding=c=>['confirmed','dismissed','adjusted'].includes(c?.stage);
const awaitingDelivery=c=>finding(c)&&!c.appealBy;
function issue(c,stage,now){
  c.stage=stage;c.decider=c.reviewer;c.decided=now;c.delivered={};
  delete c.plan;delete c.appealBy;
}
function deliver(c,recipient,now){
  guard(['broker','owner'].includes(recipient)&&!c.delivered?.[recipient],409);
  c.delivered={...c.delivered,[recipient]:now};
  // A late delivery can only extend the window, never shorten it.
  if(c.delivered.owner&&c.delivered.broker){c.appealBy=now+7*day;}
}
const sameHearing=(h,c,role)=>h.round===c.round&&h.role===role&&h.kind==='evidence'&&!!h.appeal===!!c.appealed;
const active=c=>c&&(awaitingDelivery(c)||['waiting','review','appeal','plan','confirmed','paused'].includes(c.stage));
const log=(c,role,kind,at,data={})=>{c.history=[...c.history,{role,kind,at,...data}];};
const reset=c=>{delete c.reviewer;delete c.assigned;delete c.updateBy;delete c.decideBy;delete c.lastUpdate;};
function open(s,role,reason,now) {
  const prior=s.dispute;
  const c={id:prior?.id||randomUUID(),round:(prior?.round||0)+1,stage:'waiting',opened:now,
    by:role,reason,notifyBy:now+3*day,history:prior?.history||[]};
  log(c,role,'open',now,{reason,amount:balance(s)});
  s.dispute=c;
}

export function caseView(s,now,audience){
  const c=s.dispute;
  if(!c){return null;}
  const {id,stage,opened,reason,by,replyBy,notifyBy,updateBy,decideBy,appealBy,plan,history,assigned,ack}=c;
  const target=by==='owner'?'broker':'owner';
  const deliveryTurn=audience&&!c.delivered?.[audience]?audience:!c.delivered?.owner?'owner':'broker';
  const late=stage==='waiting'?now>=(replyBy||notifyBy):stage==='plan'?now>=plan.until:
    ['review','appeal'].includes(stage)&&assigned&&now>=(c.lastUpdate?decideBy:updateBy);
  return {id,stage,opened,reason,by,replyBy,notifyBy,updateBy,decideBy,appealBy,plan,history:history.map(h=>{
      if(!audience||h.role===audience||!h.photo){return h;}
      const summary={...h};delete summary.photo;return summary;
    }),
    needsDelivery:awaitingDelivery(c),delivered:c.delivered,assigned,ack,late:!!late,reminder:stage==='waiting'&&replyBy&&now>=replyBy-day&&now<replyBy,
    turn:awaitingDelivery(c)?deliveryTurn:s.pending?'broker':plan&&!plan.accepted&&now<plan.until?'broker':stage==='waiting'&&!late?target:stage==='plan'&&!late?'owner':
      stage==='confirmed'||stage==='paused'?'owner':active(c)?'reviewer':null};
}

function reviewView(view,s,now){
  const {role}=view,until=s.handed+14*day;
  const own=s[role+'Score'];
  view.rating={submitted:!!own,until};
  if(!own&&now<until){view.actions.push('rateService');}
  if(role==='renter'){return;}
  if((s.ownerScore&&s.brokerScore)||now>=until){
    const scores={};
    if(s.ownerScore){scores.owner=s.ownerScore;}
    if(s.brokerScore){scores.broker=s.brokerScore;}
    if(Object.keys(scores).length){view.fee.scores=scores;}
  }
}

export function projectFee(view,f,s,now){
  if(!s.handed||!s.fee){return;}
  const {actions,role}=view;
  if(role==='renter'){reviewView(view,s,now);return;}
  const remaining=balance(s),paid=totalPaid(s);
  const fee=view.fee={amount:s.adjustedFee??s.fee,original:s.fee,broker:f.name,paid,remaining,credits:credits(s),
    status:!remaining?(s.receipt?'paid':'adjusted'):s.pending?'checking':s.mismatch?'mismatch':paid?'partial':'due'};
  reviewView(view,s,now);
  if(s.receipt){fee.receipt=s.receipt;fee.verified=true;}
  if(s.pending){fee.sentAt=s.sentAt;fee.pending=s.pending;fee.submitted=s.submitted??remaining;}
  if(s.reference){Object.assign(fee,{reference:s.reference,method:s.method});}
  if(s.unpaid&&remaining){fee.unpaid=true;}
  if(remaining){
    if(s.pending){
      if(role==='broker'){actions.push('matchCredit','reportMismatch');}
    }else if(role==='owner'){actions.push('sendSlip');}
  }
  const c=s.dispute;
  if(c){fee.dispute=caseView(s,now,role);}
  if(awaitingDelivery(c)&&!c.delivered?.[role]){actions.push('acknowledgeFinding');}
  if(active(c)){
    if(c.stage==='waiting'&&role!==c.by&&!c.ack){actions.push('acknowledgeCase');}
    const responding=['waiting','review','appeal'].includes(c.stage);
    if(responding){
      const submissions=c.history.filter(h=>sameHearing(h,c,role));
      if(submissions.length<10){
        actions.push('addEvidence');
        fee.canAttach=!submissions.some(h=>h.photo);
      }
    }
    if(!['appeal','plan','dismissed','adjusted'].includes(c.stage)&&!s.pending&&remaining){
      if(role==='owner'&&(!c.plan||now>=c.plan.until)){actions.push('proposePlan');}
      if(role==='broker'&&c.plan&&!c.plan.accepted&&now<c.plan.until){actions.push('acceptPlan');}
    }
  }else if(!c||c.stage==='settled'||(['adjusted','dismissed'].includes(c.stage)&&now>=c.appealBy)){
    if(remaining&&role==='broker'&&!s.pending){actions.push('reportUnpaid');}
    if((role==='owner'&&remaining)||s.pending||s.mismatch||paid||s.unpaid){actions.push('openDispute');}
  }
  if(finding(c)&&(!c.appealBy||now<c.appealBy)&&!c.appealed){actions.push('appealCase');}
}

function match(s,data,now,actor){
  const {amount,image}=data;
  attachment(image);
  guard(reference(data.reference)===s.reference,400);
  const creditedOn=bankDay(data.creditedOn,now);
  const remaining=balance(s);
  guard(s.pending&&validAmount(amount,remaining)&&amount===(s.submitted??remaining),400);
  guard(!credits(s).some(c=>c.reference===s.reference||c.proof===s.pending),409);
  const receipt={id:randomUUID(),at:now,amount,creditedOn,bankProof:s.version,method:s.method,reference:s.reference,proof:s.pending,confirmedBy:actor};
  s.credits=[...credits(s),receipt];
  delete s.pending;delete s.submitted;
  if(!balance(s)){
    s.receipt=receipt;delete s.unpaid;delete s.mismatch;
    if(s.dispute){s.dispute.stage='settled';delete s.dispute.plan;}
  }
  if(s.dispute?.plan){
    if(!s.dispute.plan.accepted){delete s.dispute.plan;}
    else{s.dispute.plan={...s.dispute.plan,amount:balance(s)};}
  }
  if(s.dispute){log(s.dispute,actor,'credit',now,{amount,receipt:receipt.id});}
}

export function feeChange(s,role,action,data,now){
  if(action==='rateService'){
    exact(data,['score']);
    guard(Number.isInteger(data.score)&&data.score>=1&&data.score<=5,400);
    s[role+'Score']=data.score;return;
  }
  if(s.dispute){s.dispute={...s.dispute};}
  const c=s.dispute;
  if(action==='sendSlip'){
    const fields=['reference','method','image'];
    if(Object.hasOwn(data||{},'amount')){fields.push('amount');}
    exact(data,fields);
    const amount=fields.length===4?data.amount:balance(s);
    guard(validAmount(amount,balance(s))&&['transfer','deposit'].includes(data.method),400);
    s.method=data.method;s.reference=reference(data.reference);
    guard(!credits(s).some(r=>r.reference===s.reference),409);
    s.pending=s.version;s.sentAt=now;s.submitted=amount;delete s.mismatch;
    if(c){
      log(c,role,'slip',now,{amount,proof:s.pending,reference:s.reference});
      if(c.stage==='waiting'&&c.by==='broker'){c.ack=c.ack||now;c.replyBy=c.replyBy||now+3*day;c.stage='review';}
    }
  }else if(action==='matchCredit'){
    exact(data,['amount','received','reference','creditedOn','image']);guard(data.received===true,400);
    match(s,data,now,'broker');
  }else if(action==='reportMismatch'){
    exact(data,[]);s.mismatch=now;s.returnedProof=s.pending;delete s.pending;delete s.submitted;
    if(c){log(c,role,'mismatch',now,{proof:s.returnedProof});}
  }else if(action==='reportUnpaid'){
    exact(data,['text','image']);attachment(data.image);
    s.unpaid=now;open(s,role,'unpaid',now);
    log(s.dispute,role,'shortfall',now,{round:s.dispute.round,photo:s.version,text:note(data.text),amount:balance(s)});
  }else if(action==='openDispute'){
    exact(data,['reason']);
    guard(['reference','terms','reversal'].includes(data.reason),400);
    guard(data.reason!=='reversal'||credits(s).some(r=>!r.reversed),400);
    open(s,role,data.reason,now);
  }else if(action==='acknowledgeFinding'){
    exact(data,[]);deliver(c,role,now);log(c,role,'acknowledgeFinding',now);
  }else if(action==='acknowledgeCase'){
    exact(data,[]);c.ack=now;c.replyBy=now+3*day;log(c,role,'seen',now);
  }else if(action==='addEvidence'){
    const photo=!!data?.image;
    exact(data,photo?['text','image']:['text']);
    guard(c.history.filter(h=>sameHearing(h,c,role)).length<10,409);
    const item={round:c.round,text:note(data.text),appeal:!!c.appealed};
    if(photo){
      attachment(data.image);guard(!c.history.some(h=>sameHearing(h,c,role)&&h.photo),409);
      item.photo=s.version;item.appeal=!!c.appealed;
    }
    log(c,role,'evidence',now,item);
    if(c.stage==='waiting'&&role!==c.by){c.ack=c.ack||now;c.stage='review';}
  }else if(action==='proposePlan'){
    exact(data,['days']);guard([7,14,30].includes(data.days),400);
    c.plan={until:now+data.days*day,amount:balance(s)};
    if(c.stage==='waiting'&&c.by==='broker'){c.ack=c.ack||now;c.replyBy=c.replyBy||now+3*day;c.stage='review';}
    log(c,role,'proposal',now,{...c.plan});
  }else if(action==='acceptPlan'){
    exact(data,[]);guard(c.plan.amount===balance(s),409);
    c.stage='plan';c.plan={...c.plan,accepted:now};reset(c);delete c.appealBy;
    log(c,role,'plan',now,{...c.plan});
  }else if(action==='appealCase'){
    exact(data,['text']);
    c.appealed=now;c.stage='appeal';c.previous=c.decider||c.reviewer;delete c.appealBy;delete c.plan;reset(c);
    log(c,role,'appeal',now,{text:note(data.text)});
  }else{guard(false);}
}

export function reviewerActions(s,actor,now){
  const c=s.dispute;
  if(!active(c)||sameId(c.previous,actor)){return [];}
  if(awaitingDelivery(c)){
    if(!sameId(c.reviewer,actor)){return now>=c.decided+3*day?['claim']:[];}
    return ['recordFindingDelivery',...(s.pending?['returnProof','verifyCredit']:[])];
  }
  if(c.stage==='plan'&&now>=c.plan.until){return ['claim'];}
  if(c.stage==='plan'){return [];}
  if(['paused','confirmed'].includes(c.stage)){
    if(!sameId(c.reviewer,actor)){return now>=c.appealBy?['claim']:[];}
    if(s.pending){return ['returnProof','restore','verifyCredit'];}
  }
  if(c.stage==='paused'){return ['restore'];}
  if(c.stage==='confirmed'){
    return now>=c.appealBy&&balance(s)>0&&!s.pending?['pause','restore']:['restore'];
  }
  if(!c.reviewer){return ['claim'];}
  if(!sameId(c.reviewer,actor)){return caseView(s,now).late?['claim']:[];}
  const actions=['requestProof','release'];
  if(c.stage==='waiting'&&!c.ack){actions.push('recordDelivery');}
  if(c.stage==='waiting'&&!c.ack&&now>=c.notifyBy&&!s.pending){actions.push('dismiss');}
  if(s.pending){
    actions.push('returnProof');
    actions.push('verifyCredit');
  }
  const heard=c.history.some(h=>h.kind==='evidence'&&h.role!==c.by&&h.round===c.round);
  if(!s.pending&&(heard||(c.replyBy&&now>=c.replyBy)||c.appealed||c.missedPlan)){
    actions.push('dismiss');
    if(balance(s)>0||s.adjustedFee!==undefined){actions.push('adjustFee');}
    if(c.reason==='reversal'&&c.history.some(h=>h.photo&&h.round===c.round)){
      if(!c.appealed&&credits(s).some(x=>!x.reversed)){actions.push('reverseCredit');}
      if(c.appealed&&credits(s).some(x=>x.reversed>=c.opened&&x.amount<=balance(s))){actions.push('restoreCredit');}
    }
    if(balance(s)&&c.history.some(h=>h.photo&&h.role==='broker'&&h.round===c.round)){actions.push('confirm');}
  }
  return actions;
}

// Reviewer actions use the same persisted revision as the owner and broker.
// Only an actual matched credit can generate a receipt. A finding cannot.
export function reviewChange(prev,actor,name,action,data,now){
  guard(reviewerActions(prev,actor,now).includes(action));
  const c={...prev.dispute},s={...prev,dispute:c,version:prev.version+1};
  if(action==='claim'){
    exact(data,[]);
    guard(name&&!name.includes('@'),400);
    reset(c);c.assigned=name;c.reviewer=actor;c.updateBy=businessDays(now,2);c.decideBy=businessDays(now,7);
    if(c.stage==='plan'){c.stage='review';c.missedPlan=c.plan;delete c.plan;}
    log(c,'reviewer',action,now,{name});return s;
  }
  const fields=({verifyCredit:['amount','reference','creditedOn','image'],recordFindingDelivery:['recipient'],
    adjustFee:['newFee'],reverseCredit:['receipt'],restoreCredit:['receipt']})[action]||[];
  exact(data,['text',...fields]);
  const text=note(data.text);
  if(action==='requestProof'){c.lastUpdate=now;}
  if(action==='recordDelivery'){c.ack=now;c.replyBy=now+3*day;}
  if(action==='release'){reset(c);}
  if(action==='recordFindingDelivery'){deliver(c,data.recipient,now);}
  if(action==='adjustFee'){
    guard(Number.isSafeInteger(data.newFee)&&data.newFee>=totalPaid(s)&&data.newFee<=s.fee&&
      data.newFee!==(s.adjustedFee??s.fee),400);
    s.adjustedFee=data.newFee;delete s.unpaid;delete s.mismatch;
    issue(c,'adjusted',now);
  }
  if(action==='verifyCredit'){
    match(s,data,now,'reviewer');
  }
  if(action==='returnProof'){
    s.returnedProof=s.pending;s.mismatch=now;delete s.pending;delete s.submitted;
  }
  if(action==='reverseCredit'){
    const entry=credits(s).find(r=>r.id===data.receipt&&!r.reversed);
    guard(entry&&c.history.some(h=>h.photo&&h.round===c.round)&&!s.pending,400);
    s.credits=credits(s).map(r=>r===entry||r.id===entry.id?{...r,reversed:now}:r);
    delete s.receipt;issue(c,'confirmed',now);
  }
  if(action==='restoreCredit'){
    const entry=credits(s).find(r=>r.id===data.receipt&&r.reversed>=c.opened);
    guard(entry&&entry.amount<=balance(s)&&!s.pending,400);
    s.credits=credits(s).map(r=>r.id===entry.id?{...r,reversed:null,restored:now}:r);
    if(!balance(s)){s.receipt=s.credits.find(r=>r.id===entry.id);c.stage='settled';}
    else{c.stage='dismissed';c.appealBy=now;}
  }
  if(action==='confirm'||action==='dismiss'){
    issue(c,action==='confirm'?'confirmed':'dismissed',now);
  }
  if(action==='pause'){c.stage='paused';}
  if(action==='restore'){c.stage='dismissed';c.appealBy=now;}
  log(c,'reviewer',action,now,{name,text,amount:balance(s),
    ...(action==='adjustFee'?{previousFee:prev.adjustedFee??prev.fee,newFee:data.newFee}:{}),
    ...(action==='recordFindingDelivery'?{recipient:data.recipient}:{}),...(data.receipt?{receipt:data.receipt}:{})});
  return s;
}
