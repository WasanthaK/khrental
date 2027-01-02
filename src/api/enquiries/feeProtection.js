import {randomUUID} from 'node:crypto';
import {exact,guard,sameId} from './coordination.js';

// All times are supplied by SQL. Monetary amounts use the appointment's whole LKR unit.
export const day=86400000;
const validAmount=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const note=text=>{
  guard(typeof text==='string'&&text.trim().length>=4&&text.length<=500&&!/\p{Cc}/u.test(text),400);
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
export const balance=s=>s.fee-credits(s).reduce((sum,c)=>sum+(c.reversed?0:c.amount),0);
const active=c=>c&&['waiting','review','appeal','plan','confirmed','paused'].includes(c.stage);
const log=(c,role,kind,at,data={})=>{c.history=[...c.history,{role,kind,at,...data}];};
const reset=c=>{delete c.reviewer;delete c.assigned;delete c.updateBy;delete c.decideBy;delete c.lastUpdate;};
function open(s,role,reason,now) {
  const prior=s.dispute;
  const c={id:prior?.id||randomUUID(),round:(prior?.round||0)+1,stage:'waiting',opened:now,
    by:role,reason,notifyBy:now+3*day,history:prior?.history||[]};
  log(c,role,'open',now,{reason,amount:balance(s)});
  s.dispute=c;
}

export function caseView(s,now){
  const c=s.dispute;
  if(!c){return null;}
  const {id,stage,opened,reason,by,replyBy,notifyBy,updateBy,decideBy,appealBy,plan,history,assigned,ack}=c;
  const target=by==='owner'?'broker':'owner';
  const late=stage==='waiting'?now>=(replyBy||notifyBy):stage==='plan'?now>=plan.until:
    ['review','appeal'].includes(stage)&&assigned&&now>=(c.lastUpdate?decideBy:updateBy);
  return {id,stage,opened,reason,by,replyBy,notifyBy,updateBy,decideBy,appealBy,plan,history,
    assigned,ack,late:!!late,reminder:stage==='waiting'&&replyBy&&now>=replyBy-day&&now<replyBy,
    turn:s.pending?'broker':plan&&!plan.accepted&&now<plan.until?'broker':stage==='waiting'&&!late?target:stage==='plan'&&!late?'owner':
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
  const remaining=balance(s),paid=s.fee-remaining;
  const fee=view.fee={amount:s.fee,broker:f.name,paid,remaining,credits:credits(s),
    status:!remaining?'paid':s.pending?'checking':s.mismatch?'mismatch':paid?'partial':'due'};
  reviewView(view,s,now);
  if(s.receipt){fee.receipt=s.receipt;fee.verified=true;}
  if(s.pending){fee.pending=s.pending;fee.submitted=s.submitted??remaining;}
  if(s.reference){Object.assign(fee,{reference:s.reference,method:s.method});}
  if(s.unpaid&&remaining){fee.unpaid=true;}
  if(remaining){
    if(s.pending){
      if(role==='broker'){actions.push('matchCredit','reportMismatch');}
    }else if(role==='owner'){actions.push('sendSlip');}
  }
  const c=s.dispute;
  if(c){fee.dispute=caseView(s,now);}
  if(active(c)){
    if(c.stage==='waiting'&&role!==c.by&&!c.ack){actions.push('acknowledgeCase');}
    const responding=['waiting','review','appeal'].includes(c.stage);
    if(responding){
      const submissions=c.history.filter(h=>h.round===c.round&&h.role===role&&h.kind==='evidence');
      if(submissions.length<10){
        actions.push('addEvidence');
        fee.canAttach=!submissions.some(h=>h.photo&&!!h.appeal===!!c.appealed);
      }
    }
    if(c.stage!=='appeal'&&c.stage!=='plan'&&!s.pending&&remaining){
      if(role==='owner'&&(!c.plan||now>=c.plan.until)){actions.push('proposePlan');}
      if(role==='broker'&&c.plan&&!c.plan.accepted&&now<c.plan.until){actions.push('acceptPlan');}
    }
  }else if(!c||c.stage==='settled'||(c.stage==='dismissed'&&now>=c.appealBy)){
    if(remaining&&role==='broker'&&!s.pending){actions.push('reportUnpaid');}
    if(s.pending||s.mismatch||paid||s.unpaid){actions.push('openDispute');}
  }
  if(c?.appealBy&&now<c.appealBy&&!c.appealed&&['confirmed','dismissed'].includes(c.stage)){actions.push('appealCase');}
}

function match(s,amount,now,actor){
  const remaining=balance(s);
  guard(s.pending&&validAmount(amount,remaining)&&amount===(s.submitted??remaining),400);
  guard(!credits(s).some(c=>c.reference===s.reference||c.proof===s.pending),409);
  const receipt={id:randomUUID(),at:now,amount,method:s.method,reference:s.reference,proof:s.pending,confirmedBy:actor};
  s.credits=[...credits(s),receipt];
  delete s.pending;delete s.submitted;
  if(!balance(s)){
    s.receipt=receipt;delete s.unpaid;delete s.mismatch;
    if(s.dispute){s.dispute.stage='settled';delete s.dispute.plan;}
  }
  if(s.dispute?.plan&&!s.dispute.plan.accepted){delete s.dispute.plan;}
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
    s.pending=s.version;s.submitted=amount;delete s.mismatch;
    if(c){
      log(c,role,'slip',now,{amount,proof:s.pending,reference:s.reference});
      if(c.stage==='waiting'&&c.by==='broker'){c.ack=c.ack||now;c.replyBy=c.replyBy||now+3*day;c.stage='review';}
    }
  }else if(action==='matchCredit'){
    exact(data,['amount','received']);guard(data.received===true,400);
    match(s,data.amount,now,'broker');
  }else if(action==='reportMismatch'){
    exact(data,[]);s.mismatch=now;s.returnedProof=s.pending;delete s.pending;delete s.submitted;
    if(c){log(c,role,'mismatch',now,{proof:s.returnedProof});}
  }else if(action==='reportUnpaid'){
    exact(data,[]);s.unpaid=now;open(s,role,'unpaid',now);
  }else if(action==='openDispute'){
    exact(data,['reason']);
    guard(['reference','terms','reversal'].includes(data.reason),400);
    guard(data.reason!=='reversal'||credits(s).some(r=>!r.reversed),400);
    open(s,role,data.reason,now);
  }else if(action==='acknowledgeCase'){
    exact(data,[]);c.ack=now;c.replyBy=now+3*day;log(c,role,'seen',now);
  }else if(action==='addEvidence'){
    const photo=!!data?.image;
    exact(data,photo?['text','image']:['text']);
    guard(c.history.filter(h=>h.round===c.round&&h.role===role&&h.kind==='evidence').length<10,409);
    const item={round:c.round,text:note(data.text)};
    if(photo){
      guard(!c.history.some(h=>h.round===c.round&&h.role===role&&h.photo&&!!h.appeal===!!c.appealed),409);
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
    c.appealed=now;c.stage='appeal';c.previous=c.reviewer;reset(c);
    log(c,role,'appeal',now,{text:note(data.text)});
  }else{guard(false);}
}

export function reviewerActions(s,actor,now){
  const c=s.dispute;
  if(!active(c)||sameId(c.previous,actor)){return [];}
  if(c.stage==='plan'&&now>=c.plan.until){return ['claim'];}
  if(c.stage==='plan'){return [];}
  if(['paused','confirmed'].includes(c.stage)){
    if(!sameId(c.reviewer,actor)){return now>=c.appealBy?['claim']:[];}
    if(s.pending){return ['returnProof','restore',...(c.history.some(h=>h.photo&&h.role==='broker'&&h.round===c.round)?['verifyCredit']:[])];}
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
    if(c.history.some(h=>h.photo&&h.round===c.round&&h.role==='broker')){actions.push('verifyCredit');}
  }
  const heard=c.history.some(h=>h.kind==='evidence'&&h.role!==c.by&&h.round===c.round);
  if(!s.pending&&(heard||(c.replyBy&&now>=c.replyBy)||c.appealed||c.missedPlan)){
    actions.push('dismiss');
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
  const fields=action==='verifyCredit'?['amount','reference']:['reverseCredit','restoreCredit'].includes(action)?['receipt']:[];
  exact(data,['text',...fields]);
  const text=note(data.text);
  if(action==='requestProof'){c.lastUpdate=now;}
  if(action==='recordDelivery'){c.ack=now;c.replyBy=now+3*day;}
  if(action==='release'){reset(c);}
  if(action==='verifyCredit'){
    guard(s.reference===reference(data.reference)&&c.history.some(h=>h.photo&&h.round===c.round&&h.role==='broker'),400);
    match(s,data.amount,now,'reviewer');
  }
  if(action==='returnProof'){
    s.returnedProof=s.pending;s.mismatch=now;delete s.pending;delete s.submitted;
  }
  if(action==='reverseCredit'){
    const entry=credits(s).find(r=>r.id===data.receipt&&!r.reversed);
    guard(entry&&c.history.some(h=>h.photo&&h.round===c.round)&&!s.pending,400);
    s.credits=credits(s).map(r=>r===entry||r.id===entry.id?{...r,reversed:now}:r);
    delete s.receipt;c.stage='confirmed';c.appealBy=now+7*day;delete c.plan;
  }
  if(action==='restoreCredit'){
    const entry=credits(s).find(r=>r.id===data.receipt&&r.reversed>=c.opened);
    guard(entry&&entry.amount<=balance(s)&&!s.pending,400);
    s.credits=credits(s).map(r=>r.id===entry.id?{...r,reversed:null,restored:now}:r);
    if(!balance(s)){s.receipt=s.credits.find(r=>r.id===entry.id);c.stage='settled';}
    else{c.stage='dismissed';c.appealBy=now;}
  }
  if(action==='confirm'||action==='dismiss'){
    c.stage=action==='confirm'?'confirmed':'dismissed';
    c.appealBy=now+7*day;delete c.plan;
  }
  if(action==='pause'){c.stage='paused';}
  if(action==='restore'){c.stage='dismissed';c.appealBy=now;}
  log(c,'reviewer',action,now,{name,text,amount:balance(s),...(data.receipt?{receipt:data.receipt}:{})});
  return s;
}
