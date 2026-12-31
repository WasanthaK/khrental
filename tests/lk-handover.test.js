import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceHandover,handoverView,trialView} from '../src/api/enquiries/homeHandover.js';

const day=86400000,now=Date.parse('2026-12-31T07:00:00Z');
const home={agreement:'lease',required:true,rent:48000,deposit:100000,fee:50000,ready:true,authorised:true,name:'Sample broker'};
const view=(s,role='owner',at=now,f=home)=>handoverView(f,s,role,at);
const act=(s,role,action,data={},at=now,f=home)=>advanceHandover(f,s,role,
  {action,data,revision:view(s,role,at,f).revision},at);
const given=act({},'owner','giveKeys',{complete:true});
const received=act(given,'renter','receiveKeys',{received:true});
const done=act(received,'owner','confirmHandover',{fee:50000});

test('Only the owner can consent during the seven days and gets a full 45 days even at the last instant',()=>{
  const late=now+7*day-1;
  const data={endDate:view(done,'owner',late).trial.endDate};
  assert.equal(data.endDate,'2027-02-21');
  for (const role of ['broker','renter']) {assert.throws(()=>act(done,role,'startTrial',data,late),{status:404});}
  const started=act(done,'owner','startTrial',data,late);
  assert.equal(view(started,'owner',late+45*day-1).trial.status,'active');
  assert.equal(view(started,'owner',late+45*day).trial.status,'ended');
  assert.equal(view(done,'owner',late+1).trial.status,'missed');
  assert.throws(()=>act(done,'owner','startTrial',data,late+1));
  assert.throws(()=>act(started,'owner','startTrial',data,late));
  assert.throws(()=>act(done,'owner','startTrial',{endDate:'2027-12-31'}));
  assert.throws(()=>act(done,'owner','startTrial',{...data,actor:'owner'}));
});
test('Trial cannot overwrite a plan, restart after decline, follow another home or survive a stale preview',()=>{
  assert.equal(trialView(done,now,true,false).status,'existing');
  assert.equal(trialView(done,now,false,true).status,'used');
  const declined=act(done,'owner','declineTrial');
  assert.equal(view(declined).trial.status,'declined');
  assert.deepEqual(view(declined).actions,['sendSlip']);
  const before=view(done);
  const body={action:'startTrial',revision:before.revision,data:{endDate:before.trial.endDate}};
  for(const facts of [{...home,agreement:'other'},{...home,covered:true},{...home,used:true}]) {
    assert.throws(()=>advanceHandover(facts,done,'owner',body,now),{status:409});
  }
  assert.throws(()=>advanceHandover(home,done,'owner',body,Date.parse('2026-12-31T18:30:00Z')),{status:409});
});
test('No early fee. A self-managed home earns none and a changed broker requires review',()=>{
  assert.deepEqual(view({},'owner',now,{...home,ready:false}).actions,[]);
  assert.equal(view(given).trial,null);
  assert.throws(()=>act(given,'owner','confirmHandover',{fee:50000}));
  assert.throws(()=>act(received,'owner','confirmHandover',{fee:51000}));
  assert.equal(view(received).due,50000);
  assert.throws(()=>act(done,'owner','confirmHandover',{fee:50000}));
  for(const review of [true,false]) {
    const f={...home,fee:null,review};
    const closed=act(received,'owner','confirmHandover',{fee:null},now,f);
    assert.equal(closed.fee,null);
    assert.equal(closed.review,review);
    if (review) {assert.equal(view(closed,'broker',now,f).review,true);}
    else {assert.throws(()=>view(closed,'broker',now,f));}
  }
});
test('Renter sees neither the fee nor changing metadata. A slip is not credit and scores stay blind',()=>{
  const slip=act(done,'owner','sendSlip',{method:'deposit',reference:'TEST-ONE',image:'redacted'});
  assert.equal(slip.receipt,undefined);
  assert.throws(()=>act(slip,'owner','matchCredit',{received:true,amount:50000}));
  const paid=act(slip,'broker','matchCredit',{received:true,amount:50000});
  const scored=act(paid,'broker','rateService',{score:4});
  assert.equal(view(scored).fee.scores,undefined);
  const both=act(scored,'owner','rateService',{score:5});
  assert.deepEqual(view(both).fee.scores,{owner:5,broker:4});
  assert.deepEqual(view(done,'renter'),view(both,'renter'));
  assert.equal(view(both,'broker').agreement,undefined);
  assert.throws(()=>view(done,'broker',now,{...home,authorised:false}));
});
test('A missing paper page goes back to the owner before either person can confirm keys',()=>{
  const f={...home,paper:true};
  const go=(s,role,action,data={})=>act(s,role,action,data,now,f);
  const sent=go({},'owner','sendCopy',{complete:true,pages:3});
  assert.throws(()=>go(sent,'owner','giveKeys',{complete:true}));
  assert.throws(()=>go(sent,'renter','receiveKeys',{received:true}));
  assert.throws(()=>go(sent,'renter','acceptCopy',{pages:2}));
  const back=go(sent,'renter','returnCopy');
  const fixed=go(back,'owner','sendCopy',{complete:true,pages:4});
  const ok=go(fixed,'renter','acceptCopy',{pages:4});
  assert.deepEqual(view(ok,'owner',now,f).actions,['giveKeys']);
  assert.equal(go(ok,'owner','giveKeys',{complete:true}).pages,4);
});

test('Only the person expected to act is named at handover, and email addresses stay private',()=>{
  const f={...home,names:{owner:'Example owner',renter:'Example renter'}};
  assert.equal(view({},'renter',now,f).nextName,'Example owner');
  assert.equal(view(given,'owner',now,f).nextName,'Example renter');
  assert.equal(view(received,'renter',now,f).nextName,'Example owner');
  assert.equal(view(done,'broker',now,f).nextName,undefined);
  assert.equal(view(given,'owner',now,{...f,names:{renter:'test@example.invalid'}}).nextName,undefined);
});

test('Each recorded credit needs separate renter evidence and an owner check. Disputes keep the keys blocked',()=>{
  const credits=[{key:'d1',kind:'deposit',amount:40000},{key:'d2',kind:'deposit',amount:60000},{key:'r',kind:'rent',amount:48000}];
  const f={...home,credits};
  let state={};
  const move=(role,action,data={})=>act(state,role,action,data,now,f);
  for (const {kind,amount} of credits) {
    const data={kind,amount,reference:'EXAMPLE',method:'transfer',image:'redacted'};
    assert.equal(view(state,'renter',now,f).payment.amount,amount);
    assert.throws(()=>move('owner','sendMoveSlip',data));
    assert.throws(()=>move('renter','sendMoveSlip',{...data,account:'unnecessary'}));
    state=move('renter','sendMoveSlip',data);
    assert.throws(()=>move('renter','confirmMoveCredit',{amount,received:true}));
    assert.throws(()=>move('owner','giveKeys',{complete:true}));
    state=move('owner','returnMoveSlip');
    assert.throws(()=>move('owner','giveKeys',{complete:true}));
    state=move('renter','sendMoveSlip',data);
    state=move('owner','confirmMoveCredit',{amount,received:true});
  }
  assert.deepEqual(view(state,'owner',now,f).actions,['giveKeys']);
  assert.doesNotMatch(JSON.stringify(view(state,'owner',now,f)),/EXAMPLE|image|matched/);
});

test('Closing a lease leaves only the fee workflow and receipt history',()=>{
  const f={...home,closed:true};
  assert.deepEqual(view(done,'owner',now,f).actions,['sendSlip']);
  assert.deepEqual(view(done,'renter',now,f).actions,[]);
  assert.equal(view(done,'owner',now,f).trial,undefined);
  assert.throws(()=>act(done,'owner','startTrial',{endDate:'2027-02-14'},now,f));
  assert.throws(()=>act(done,'owner','giveKeys',{complete:true},now,f));
});
