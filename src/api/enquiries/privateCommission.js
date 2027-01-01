import {practiceDate} from './privateDates.js';
import {exact,guard} from './coordination.js';

// Entirely synthetic, including the bank, reviewer and deadlines. This module
// has no access to real bank files, listings, payment providers or reputations.
const examples={
  paid:['transfer','credit','rateBroker','rateOwner'],
  unpaid:['late','claim','challenge','review','appeal','decision','deposit','credit','rateBroker','rateOwner']
};
const parties=['owner','broker'];
const methods=['transfer','deposit'];
const ratings=['rateBroker','rateOwner'];
const directions={
  due:{owner:['transfer','deposit','late']},
  overdue:{broker:['claim'],owner:methods},
  claim:{owner:['challenge',...methods]},
  review:{reviewer:['review']},
  finding:{owner:['appeal',...methods]},
  appeal:{reviewer:['decision']},
  unpaid:{owner:methods},
  checking:{broker:['credit','missing']},
  correction:{broker:['credit']},
  rating:{owner:['rateBroker'],broker:['rateOwner']},
  complete:{}
};

function fixture(route,kind,action,home,date) {
  const id=(route==='simple'?'S':'N')+'-'+(home?.toUpperCase()||({paid:'1',unpaid:'2',group:'3'})[kind]);
  if (action==='challenge') {
    return {method:'transfer',amount:48000,recipient:'Maya',date:date??'2027-01-04',ref:'RENT-'+id};
  }
  return {method:action,amount:50000,recipient:'Saman',date:date??(action==='deposit'?'2027-01-12':'2027-01-04'),
    ref:(action==='deposit'?'DEP-':'TX-')+id};
}

// A payer slip alone is not a bank credit. Match the independent sample
// receipt and bank record, including the transaction and its destination.
export function matchesCredit(amount,proof,credit,receipt) {
  return !!(proof&&credit&&receipt&&credit.posted===true&&proof.amount===amount&&proof.recipient==='Saman'&&
    methods.includes(proof.method)&&proof.ref&&proof.date&&receipt.number&&
    ['ref','amount','recipient','date','method'].every(k=>proof[k]===credit[k]&&proof[k]===receipt[k]));
}

function actionsFor(state,role) {
  if (state.rated[role]) {return [];}
  return directions[state.stage][role]||[];
}
function move(state,route,kind,event,home,events) {
  const {actor,task,stars}=event;
  const invoice='FEE-'+(home?home.toUpperCase()+'-':'')+route.toUpperCase();
  guard(actionsFor(state,actor).includes(task),409);
  if (ratings.includes(task)) {
    guard(Number.isInteger(stars)&&stars>=1&&stars<=5,400);
    state.rated[actor]=stars;
    state.stage=state.rated.broker&&state.rated.owner?'complete':'rating';
    return;
  }
  guard(stars===null,400);
  switch (task) {
  case 'late':
    state.stage='overdue';break;
  case 'claim':
    // Evidence of a fee due and a missing credit, never a fictitious paid receipt.
    state.claim={invoice,amount:state.amount,statement:'noCredit'};
    state.dispute='open';state.stage='claim';break;
  case 'challenge':
    state.challenge=fixture(route,kind,task,home,event.date);
    state.dispute='review';state.stage='review';break;
  case 'review':
    guard(state.claim&&state.challenge&&state.challenge.recipient!=='Saman'&&state.challenge.amount!==state.amount,409);
    state.dispute='finding';state.stage='finding';break;
  case 'appeal':
    state.dispute='appeal';state.stage='appeal';break;
  case 'decision':
    guard(state.claim?.statement==='noCredit'&&state.challenge?.ref.startsWith('RENT-'),409);
    state.dispute='upheld';state.paused=true;state.stage='unpaid';break;
  case 'transfer':
  case 'deposit':
    state.proof=fixture(route,kind,task,home,event.date);
    state.stage='checking';break;
  case 'missing':
    // Trace the original transfer instead of asking the owner to pay twice.
    state.claim={invoice,amount:state.amount,statement:'noCredit'};
    state.dispute='tracing';state.stage='correction';break;
  case 'credit': {
    // Rebuild the sample bank record from the original payment event, even if
    // the broker checks it on another day or after tracing a missing credit.
    const payment=events.find(e=>methods.includes(e.task));
    const sample=fixture(route,kind,payment.task,home,payment.date);
    const bank={...sample,posted:true};
    const receipt={...sample,number:'RC-'+sample.ref};
    guard(matchesCredit(state.amount,state.proof,bank,receipt),409);
    state.receipt=receipt.number;
    if (state.claim) {state.dispute='resolved';}
    state.paused=false;state.stage='rating';break;
  }
  default:guard(false,400);
  }
}

function reconstruct(track,route,kind,amount) {
  const events=track.fees?.[route]?.[kind]||[];
  guard(Array.isArray(events)&&events.length<=18,409);
  const state={stage:'due',amount,paused:false,rated:{},dispute:null};
  for (const event of events) {move(state,route,kind,event,track.home,events);}
  return {state,events};
}

function demoEvent(kind,index) {
  const task=examples[kind][index];
  if (!task) {return null;}
  const actor=['review','decision'].includes(task)?'reviewer':['claim','credit','rateOwner'].includes(task)?'broker':'owner';
  const stars=task==='rateBroker'?5:task==='rateOwner'?(kind==='paid'?5:3):null;
  return {actor,task,stars};
}

export function feeView(track,route,example,role,amount) {
  if (!parties.includes(role)) {return undefined;}
  const cases=example?['paid','unpaid']:['group'];
  return Object.fromEntries(cases.map(kind=>{
    const {state,events}=reconstruct(track,route,kind,amount);
    const {rated,...visible}=state;
    const available=actionsFor(state,role);
    const next=example?demoEvent(kind,events.length):null;
    const actor=example?next?.actor:available.length?role:parties.find(person=>actionsFor(state,person).length);
    const tasks=example?(next?[next.task]:[]):available;
    return [kind,{...visible,actor,tasks,history:events.map(({actor,task})=>({actor,task})),
      scores:state.stage==='complete'?{broker:rated.owner,owner:rated.broker}:null}];
  }));
}

export function advanceFee(track,route,body,role,amount,now) {
  guard(parties.includes(role));
  const {kind,task,stars}=body;
  guard(['paid','unpaid','group'].includes(kind),400);
  const {state,events}=reconstruct(track,route,kind,amount);
  const demo=kind!=='group';
  let entry;
  if (demo) {
    guard(task==='play'&&stars===null,400);
    entry=demoEvent(kind,events.length);
    guard(entry,409);
  } else {
    guard(actionsFor(state,role).includes(task));
    entry={actor:role,task,stars};
    if (methods.includes(task)||task==='challenge') {entry.date=practiceDate(now);}
  }
  move(state,route,kind,entry,track.home,events);
  const updated=[...events,entry];
  if (!demo&&['review','appeal'].includes(state.stage)) {
    const review={actor:'reviewer',task:state.stage==='review'?'review':'decision',stars:null};
    move(state,route,kind,review,track.home,events);
    updated.push(review);
  }
  guard(updated.length<=18,409);
  return {...track.fees,[route]:{...track.fees?.[route],[kind]:updated}};
}

export function commissionCommand(body,role,version,revision) {
  exact(body,['action','route','mode','version','kind','task','stars',...(revision?['revision']:[])]);
  guard(body.action==='privateTest'&&body.mode==='fee'&&['simple','notary'].includes(body.route),400);
  guard(revision?body.revision===revision:body.version===version,409);
  guard(parties.includes(role));
}
