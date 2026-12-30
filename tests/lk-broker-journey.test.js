import test from 'node:test';
import assert from 'node:assert/strict';
import {newLetting,runLetting} from '../src/api/enquiries/brokerJourney.js';
import {practiceDraft} from '../src/components/broker/practiceDraft.js';
import {actions,headings,people,choose,milestones,progressNotes} from '../src/components/broker/lettingText.js';

const start=Date.parse('2026-12-25T04:30:00Z'),day=86400000;
const offered={fee:50000,agree:true,endAt:start+30*day};
const posting={rent:50000,channel:'both'};
const until={until:start+3*day};
const yes={confirm:true,version:1};
const invite=[['owner','invite',offered],['broker','acceptWork',{agree:true}]];
const advert=[...invite,['broker','prepareAdvert',posting],['owner','approveAdvert'],['broker','publish']];
const visit=[...advert,['broker','bookVisit',{at:start+day}],['broker','inviteApplicant',{consent:true}]];
const recommend=[...visit,['renter','apply',{consent:true}],['broker','recommend']];
const offeredSteps=[...recommend,['owner','issue',until]];
const reserve=[...offeredSteps,['renter','acceptOffer']];
const draft=route=>[...reserve,['broker','prepareDraft',{limit:2500,route}],['owner','shareDraft'],
  ['renter','approveDraft'],['broker','scheduleSigning',{at:start+2*day}]];
const sign=route=>[...draft(route),['owner','sign',yes],['renter','sign',yes]];
const bank=[['renter','provideSlips'],['owner','checkDeposit'],['owner','checkRent']];
const handover=[['owner','giveKeys'],['renter','confirmKeys'],['owner','confirmKeys']];
const close=[...sign('notary'),['owner','returnCopy'],['reviewer','acceptCopy'],...bank,...handover];

function exercise(steps=[]) {
  let state=newLetting(start),clock=start;
  const api={
    advance:days=>{clock+=days*day;},
    state:()=>structuredClone(state),
    view:role=>runLetting(state,role,{action:'view'},clock).view,
    act(role,action,data={},revision=state.revision) {
      const saved=runLetting(state,role,{action,data,revision},clock);
      state=saved.state;
      return saved.view;
    },
    attempts(role,action,v={},rev=state.revision,code=404) {
      const copy=structuredClone(state);
      assert.throws(()=>api.act(role,action,v,rev),{status:code});
      assert.deepEqual(state,copy);
    }
  };
  for (const row of steps) {api.act(...row);}
  return api;
}

test('BC1 · no access before assignment. A visit is an update, a changed advert needs a new decision',()=>{
  const a=exercise();
  for (const who of ['broker','relief','reviewer','renter','stranger']) {assert.throws(()=>a.view(who),{status:404});}
  a.attempts('owner','invite',{...offered,agree:false},0,400);
  a.act('owner','invite',offered);
  a.attempts('broker','prepareAdvert',posting);
  assert.equal(a.view('broker').rent,undefined);
  for (const row of visit.slice(1,6)) {a.act(...row);}
  assert.equal(a.view('owner').actor,'broker');
  assert.equal(a.view('owner').visit,start+day);
  a.act('broker','changeAdvert',{rent:52000,channel:'social'});
  assert.equal(a.view('owner').live,false);
  assert.equal(a.view('owner').actor,'owner');
  a.attempts('broker','publish');a.attempts('broker','approveAdvert');
  a.act('owner','approveAdvert');a.act('broker','publish');
  assert.equal(a.view('owner').live,true);
});

test('BC2 · no proxy submission, consent override, owner impersonation or duplicate reservation',()=>{
  const a=exercise(visit);
  a.attempts('broker','apply',{consent:true});
  a.attempts('renter','apply',{consent:false},a.state().revision,400);
  a.act('renter','applyWithoutCheck',{consent:true});
  a.attempts('broker','reportPending');
  a.act('broker','recommend');
  assert.equal(a.view('owner').check,'notRequested');
  a.attempts('broker','issue',until);
  a.act('owner','issue',until);
  const revision=a.state().revision;
  a.act('renter','counter',{rent:48000});
  a.attempts('renter','acceptOffer',{},revision,409);
  a.act('broker','relay');a.attempts('broker','issue',until);
  assert.equal(a.view('owner').rent,50000);
  a.act('owner','issue',until);
  a.attempts('broker','acceptOffer');
  a.act('renter','acceptOffer');
  assert.deepEqual(a.state().accepted,{offer:2,at:start,deposit:100000,rent:48000});
  assert.equal(a.state().live,false);
  a.attempts('renter','acceptOffer');
});

test('BC2 · keep original terms, ask for more information or withdraw consent',()=>{
  const a=exercise(visit);a.act('renter','apply',{consent:true});
  a.act('broker','reportPending');a.act('owner','waitForCheck');a.act('broker','reportPending');
  a.act('renter','withdrawConsent');
  assert.equal(a.view('broker').referenceConsent,false);
  assert.equal(a.view('owner').check,null);
  a.act('broker','recommend');a.act('owner','issue',until);
  a.act('renter','counter',{rent:48000});a.act('broker','relay');a.act('owner','keepRent',until);
  assert.equal(a.view('renter').rent,50000);
  a.act('renter','decline');assert.equal(a.view('owner').phase,'declined');
});

test('BC3 · only named parties sign the current reviewed copy. A correction cancels both approvals',()=>{
  const a=exercise(draft('notary'));
  a.attempts('broker','sign',yes);a.attempts('renter','sign',yes);
  a.act('owner','sign',yes);
  const stale=a.state().revision;
  a.act('broker','remind');assert.equal(a.view('renter').reminder,true);
  a.attempts('broker','remind');
  a.act('renter','correct');
  assert.deepEqual(a.state().signed,[]);assert.deepEqual(a.state().approvals,[]);
  assert.deepEqual(a.state().voided[0].signed,['owner']);
  a.act('broker','prepareDraft',{limit:5000,route:'simple'});
  assert.equal(a.view('renter').limit,undefined);
  a.act('owner','shareDraft');a.act('renter','approveDraft');
  a.act('broker','scheduleSigning',{at:start+day});
  a.attempts('owner','sign',yes,stale,409);
  a.attempts('owner','sign',yes,a.state().revision,400);
  a.act('owner','sign',{...yes,version:2});a.act('renter','sign',{...yes,version:2});
  assert.equal(a.view('owner').phase,'payment');assert.deepEqual(a.view('broker').actions,[]);
});

test('BC3 · a missing paper page returns to Maya, never to the signer or broker for another signature',()=>{
  const a=exercise(sign('notary'));
  a.attempts('broker','returnCopy');a.attempts('renter','provideSlips');
  a.act('owner','returnCopy');a.attempts('owner','acceptCopy');
  a.act('reviewer','missingPage');a.act('owner','returnCopy');a.act('reviewer','acceptCopy');
  assert.equal(a.state().signed.length,2);
  assert.equal(a.view('owner').phase,'payment');
  assert.throws(()=>a.view('reviewer'),{status:404});
});

test('BC4 · no consent through silence. Expired offers and overdue requests show the right next person',()=>{
  const a=exercise(offeredSteps);
  a.advance(3);const task=a.view('owner');
  assert.equal(task.phase,'expired');assert.equal(task.actor,'owner');
  a.attempts('renter','acceptOffer',{},a.state().revision,409);
  a.act('owner','issue',{until:start+5*day},task.revision);
  assert.equal(a.state().offerNumber,2);assert.equal(a.state().accepted,undefined);
  const b=exercise(visit.slice(0,6));b.advance(2);assert.equal(b.view('owner').late,true);
  b.act('owner','ask');assert.ok(b.view('broker').question);
  b.act('broker','update',{note:'waiting'});assert.equal(b.view('broker').question,false);
});

test('BC4 · replacement revokes open screens, cancels reminders and requires independent acceptance',()=>{
  const a=exercise(draft('simple'));
  a.act('broker','remind');
  const old=a.state().revision;
  a.act('owner','replace',{...offered,fee:30000});
  a.attempts('broker','remind',{},old);
  assert.equal(a.view('relief').phase,'invitation');
  assert.equal(a.view('relief').version,undefined);
  assert.equal(a.view('renter').reminder,false);
  a.attempts('relief','scheduleSigning',{at:start+day});
  a.act('relief','acceptWork',{agree:true});
  assert.equal(a.view('renter').lead,'relief');assert.equal(a.state().version,1);
  for (const row of [...sign('simple').slice(-2),...bank,...handover]) {a.act(...row);}
  assert.deepEqual(a.state().fees,[{broker:'broker',fee:50000,at:start,status:'review'}]);
  assert.equal(a.view('relief').feeStatus,undefined);
  assert.equal(a.view('owner').fee,50000);assert.equal(a.view('owner').feeRecipient,'broker');
  assert.equal(a.view('relief').fee,0);
});

test('BC4 · owner can finish an existing reservation when appointment expires',()=>{
  const a=exercise(reserve);
  a.advance(30);assert.throws(()=>a.view('broker'),{status:404});
  const next=a.view('owner');assert.equal(next.actor,'owner');
  a.act('owner','prepareDraft',{route:'simple',limit:null},next.revision);
  assert.equal(a.state().accepted.rent,50000);
  assert.equal(a.state().limit,null);
});

test('BC5 · no payment information, bank action, early keys, double confirmation or early fee',()=>{
  const a=exercise(sign('simple'));
  assert.equal(a.state().fees.length,0);
  const short=a.view('broker');
  for (const key of ['signed','rent','deposit','version','proof','receipts','activity','trialAvailable']) {
    assert.equal(Object.hasOwn(short,key),false,key);
  }
  a.attempts('owner','giveKeys');a.act('renter','provideSlips');
  a.attempts('broker','checkDeposit');a.attempts('renter','checkRent');
  a.act('owner','checkRent');a.attempts('owner','checkRent');a.attempts('owner','giveKeys');
  a.act('owner','checkDeposit');a.act('owner','giveKeys');
  a.attempts('owner','confirmKeys');a.attempts('broker','confirmKeys');
  a.act('renter','confirmKeys');assert.equal(a.state().fees.length,0);
  a.attempts('renter','confirmKeys');
  const rev=a.state().revision;
  a.act('owner','confirmKeys');a.attempts('owner','confirmKeys',{},rev,409);
  assert.equal(a.view('owner').trialAvailable,true);
  assert.equal(a.view('broker').feeStatus,'due');
  assert.equal(a.state().fees.length,1);
});

test('Direct route skips appointment and does not create a broker fee',()=>{
  const direct=[['owner','selfManage'],...close.slice(2).map(([role,...args])=>[role==='broker'?'owner':role,...args])];
  const a=exercise(direct);
  assert.equal(a.state().phase,'closed');assert.deepEqual(a.state().fees,[]);
  assert.equal(a.view('owner').fee,0);assert.equal(a.view('renter').trialAvailable,false);
  assert.throws(()=>a.view('broker'),{status:404});
});

test('Only known commands and bound fields are accepted. Malformed input cannot change state',()=>{
  const a=exercise();
  for (const value of [0,-1,NaN,Infinity,'100',1.5,1e16,null]) {a.attempts('owner','invite',{...offered,fee:value},0,400);}
  for (const input of [{action:'view',actor:'owner'},null,{},[],{action:'invite',data:offered,revision:0,role:'owner'}]) {
    assert.throws(()=>runLetting(a.state(),'owner',input,start),{status:400});
  }
  a.attempts('owner','invite',{...offered,recipient:'other'},0,400);
  for (const command of ['constructor','__proto__','sign','activate','issue']) {a.attempts('broker',command);}
});

test('Every role sees translated prompts for the full paper route. Lease uses existing fields',()=>{
  const a=exercise();
  for (const row of close) {
    const view=a.view(row[0]);assert.ok(view.actions.includes(row[1]));
    for (const key of [people[row[0]],headings[view.phase],...view.actions.map(action=>actions[action])]) {
      assert.ok(choose(key,false));assert.match(choose(key,true),/[\u0D80-\u0DFF]/u);
    }
    if (view.phase==='ownerReview') {
      const doc=practiceDraft(view);assert.deepEqual(doc.issues,[]);
      const text=JSON.stringify(doc.clauses);
      assert.match(text,/50,000/);assert.match(text,/100,000/);assert.match(text,/2500/);assert.match(text,/Maya/);
    }
    a.act(...row);
  }
  assert.equal(a.state().phase,'closed');
});


test('BC1 · owner can withdraw an unanswered invitation and invite Saman again',()=>{
  const a=exercise();
  a.act('owner','invite',offered);a.act('owner','takeOver');
  assert.equal(a.view('owner').phase,'appoint');
  assert.throws(()=>a.view('broker'),{status:404});
  for (const row of invite) {a.act(...row);}
  assert.equal(a.view('owner').lead,'broker');
});
test('BC1 · status and appointment changes are dated, scoped and available in both languages',()=>{
  assert.deepEqual(Object.keys(milestones).sort(),Object.keys(actions).sort());
  for (const word of [...Object.values(milestones),...Object.values(progressNotes)]) {
    assert.match(choose(word,true),/[\u0D80-\u0DFF]/u);assert.ok(choose(word,false));
  }
  const a=exercise(visit.slice(0,6));
  a.act('broker','bookVisit',{at:start+day*2});
  assert.deepEqual(a.view('owner').activity.slice(-2).map(e=>e.visit),[start+day,start+2*day]);
  a.act('owner','ask');
  a.attempts('broker','update',{note:'owner approved'},a.state().revision,400);
  a.act('broker','update',{note:'delayed'});
  assert.equal(a.view('owner').activity.at(-1).note,'delayed');
  assert.equal(a.view('owner').awaitingUpdate,false);
  assert.equal(a.view('renter').activity,undefined);
  assert.equal(a.view('owner').actor,'broker');
});
test('BC2 · reservation pauses Quixo once and tracks removal of outside adverts through takeover',()=>{
  const a=exercise(reserve);
  assert.equal(a.view('owner').live,false);assert.equal(a.view('owner').removalPending,true);
  a.attempts('renter','removeAdverts');a.attempts('owner','removeAdverts');
  a.act('owner','takeOver');a.attempts('broker','removeAdverts');
  a.act('owner','removeAdverts');a.attempts('owner','removeAdverts');
  assert.equal(a.view('owner').removalPending,false);assert.equal(a.view('owner').phase,'draft');
});
test('BC4 · an expired counteroffer cannot change the rent',()=>{
  const a=exercise(offeredSteps);
  a.act('renter','counter',{rent:48000});a.act('broker','relay');a.advance(4);
  const view=a.view('owner');
  assert.equal(view.requested,undefined);assert.equal(view.phase,'expired');
  a.act('owner','issue',{until:start+day*5},view.revision);
  assert.equal(a.view('renter').rent,50000);
});

test('Practice names follow the active role and selected language, including a changed roster',()=>{
  const names={owner:'Nimali|නිමාලි',renter:'Kamal|කමල්',broker:'Asha|ආශා'};
  const message='{actor} needs to sign the agreement.|{actor} ගිවිසුමට අත්සන් කළ යුතුයි.';
  assert.equal(choose(message,false,'owner',names),'Nimali needs to sign the agreement.');
  assert.equal(choose(message,true,'renter',names),'කමල් ගිවිසුමට අත්සන් කළ යුතුයි.');
  assert.equal(choose(people.broker,false,'owner',names),'Asha · Broker');
  assert.equal(choose(actions.shareDraft,true,'owner',names),'අනුමත කර කමල්ට යවන්න');
  assert.equal(choose(milestones.inviteApplicant,false,'broker',names),'Kamal invited to apply');
});
