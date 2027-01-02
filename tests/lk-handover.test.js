import {reviewerActions,reviewChange} from '../src/api/enquiries/feeProtection.js';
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

const shortfall={text:'No further credit through 31 December',image:'redacted'};
const entry=(s,amount)=>({received:true,amount,reference:s.reference,creditedOn:'2026-12-31',image:'bank '+s.version});
const notify=(s,at)=>act(act(s,'owner','acknowledgeFinding',{},at),'broker','acknowledgeFinding',{},at);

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
  assert.deepEqual(view(declined).actions,['rateService','sendSlip','openDispute']);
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
  const paid=act(slip,'broker','matchCredit',entry(slip,50000));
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

test('Closing a lease preserves fee history and time-limited service reviews',()=>{
  const f={...home,closed:true};
  assert.deepEqual(view(done,'owner',now,f).actions,['rateService','sendSlip','openDispute']);
  assert.deepEqual(view(done,'renter',now,f).actions,['rateService']);
  assert.equal(view(done,'owner',now,f).trial,undefined);
  assert.throws(()=>act(done,'owner','startTrial',{endDate:'2027-02-14'},now,f));
  assert.throws(()=>act(done,'owner','giveKeys',{complete:true},now,f));
});

test('Two bank payments produce two dated receipts and one final recognition',()=>{
  const pending=act(done,'owner','sendSlip',{reference:'TX-201',amount:20000,image:'slip',method:'transfer'});
  assert.equal(view(pending).fee.remaining,50000);
  assert.throws(()=>act(pending,'broker','matchCredit',entry(pending,50000)));
  const partial=act(pending,'broker','matchCredit',entry(pending,20000));
  assert.equal(view(partial).fee.remaining,30000);
  assert.equal(view(partial).fee.paid,20000);
  assert.equal(view(partial).fee.verified,undefined);
  assert.throws(()=>act(partial,'broker','matchCredit',entry(partial,20000)));
  for(const amount of [-100,0,0.5,30001,'1',null]){
    assert.throws(()=>act(partial,'owner','sendSlip',{method:'transfer',amount,reference:'TX-202',image:'slip'}));
  }
  assert.throws(()=>act(partial,'owner','sendSlip',{reference:'tx-201',method:'transfer',image:'other'}),{status:409});
  const next=act(partial,'owner','sendSlip',{reference:'DP-402',method:'deposit',image:'new'});
  const final=act(next,'broker','matchCredit',entry(next,30000));
  assert.equal(view(final).fee.remaining,0);
  assert.equal(view(final).fee.verified,true);
  assert.equal(new Set(final.credits.map(r=>r.id)).size,2);
  assert.deepEqual(final.credits.map(c=>c.amount),[20000,30000]);
  assert.equal(view(final).fee.receipt.id,final.credits[1].id);
  assert.deepEqual(view(done,'renter'),view(final,'renter'));
  assert.throws(()=>act(final,'owner','sendSlip',{reference:'TX-203',method:'transfer',image:'slip'}));
});

test('Service scores are single use and independent of proof and complaint status',()=>{
  const unpaid=act(done,'broker','reportUnpaid',shortfall);
  const broker=act(unpaid,'broker','rateService',{score:2});
  assert.equal(view(broker).fee.scores,undefined);
  assert.deepEqual(view(broker,'owner',now+14*day).fee.scores,{broker:2});
  assert.throws(()=>act(broker,'broker','rateService',{score:3}));
  assert.throws(()=>act(broker,'owner','rateService',{score:3},now+14*day));
  assert.throws(()=>act(received,'renter','rateService',{score:5}));
  assert.throws(()=>act(broker,'renter','rateService',{score:5,owner:true}));
  const renter=act(broker,'renter','rateService',{score:5});
  assert.equal(view(renter,'renter').rating.submitted,true);
  assert.throws(()=>act(renter,'renter','rateService',{score:1}));
  assert.deepEqual(view(renter).fee,view(broker).fee);
  const both=act(renter,'owner','rateService',{score:4});
  assert.deepEqual(view(both).fee.scores,{owner:4,broker:2});
  assert.equal(view(both).fee.verified,undefined);
  assert.deepEqual(view(renter,'renter'),view(both,'renter'));
});

test('One private case, acknowledgment, evidence, decision, independent appeal and full restoration',()=>{
  const filed=act(done,'broker','reportUnpaid',shortfall);
  assert.throws(()=>act(filed,'broker','reportUnpaid'));
  assert.throws(()=>act(filed,'owner','openDispute',{reason:'terms'}));
  assert.throws(()=>act(filed,'renter','addEvidence',{text:'private note'}));
  const acknowledged=act(filed,'owner','acknowledgeCase',{},now+day);
  assert.equal(acknowledged.dispute.replyBy,now+4*day);
  const claimed=reviewChange(acknowledged,'admin1','Alex','claim',{},now+day);
  assert.ok(!reviewerActions(claimed,'admin1',now+2*day).includes('confirm'));
  const proof=act(claimed,'broker','addEvidence',{text:'Masked statement',image:'proof'},now+day);
  assert.deepEqual(view(proof,'renter'),view(done,'renter'));
  assert.ok(!JSON.stringify(view(proof)).includes('admin1'));
  const reply=act(proof,'owner','addEvidence',{text:'Check the terms'},now+day);
  const decision=reviewChange(reply,'admin1','Alex','confirm',{text:'Statement supports the fee'},now+day);
  assert.equal(decision.dispute.id,filed.dispute.id);
  assert.throws(()=>reviewChange(decision,'admin1','Alex','pause',{text:'Too soon'},now+7*day));
  const appeal=act(decision,'owner','appealCase',{text:'Please check again'},now+6*day);
  assert.deepEqual(reviewerActions(appeal,'admin1',now+6*day),[]);
  const assigned=reviewChange(appeal,'admin2','Robin','claim',{},now+6*day);
  const result=reviewChange(assigned,'admin2','Robin','confirm',{text:'Agreed fee still due'},now+6*day);
  assert.throws(()=>act(result,'owner','appealCase',{text:'Try again'},now+7*day));
  const paused=reviewChange(notify(result,now+6*day),'admin2','Robin','pause',{text:'Checked overdue amount'},now+13*day);
  assert.equal(paused.dispute.stage,'paused');
  const fund=act(paused,'owner','sendSlip',{reference:'DP-402',method:'deposit',image:'slip'},now+13*day);
  const paid=act(fund,'broker','matchCredit',entry(fund,50000),now+13*day);
  assert.equal(paid.dispute.stage,'settled');
  assert.equal(view(paid).fee.remaining,0);
  assert.ok(!reviewerActions(paid,'admin2',now+20*day).length);
  assert.deepEqual(view(paid,'renter'),view(done,'renter'));
});

test('Silent party, evidence request, agreed extension and missed plan never cause an automatic pause',()=>{
  const filed=act(done,'broker','reportUnpaid',shortfall);
  const delayed=view(filed,'owner',now+15*day);
  assert.equal(delayed.fee.dispute.late,true);
  assert.equal(delayed.fee.dispute.turn,'reviewer');
  const claimed=reviewChange(filed,'a','Case worker','claim',{},now);
  assert.throws(()=>reviewChange(claimed,'a','Case worker','confirm',{text:'No evidence'},now+20*day));
  const proposal=act(claimed,'owner','proposePlan',{days:14});
  const plan=act(proposal,'broker','acceptPlan');
  assert.equal(view(plan).fee.dispute.stage,'plan');
  assert.deepEqual(reviewerActions(plan,'a',now+day),[]);
  assert.deepEqual(reviewerActions(plan,'a',now+14*day),['claim']);
  assert.equal(view(plan,'owner',now+14*day).fee.dispute.turn,'reviewer');
});

test('Reversal is evidenced, removes recognition and retains the original receipt for an appeal',()=>{
  const payment=act(done,'owner','sendSlip',{reference:'DP-402',method:'deposit',image:'proof'});
  const paid=act(payment,'broker','matchCredit',entry(payment,50000));
  const filed=act(paid,'broker','openDispute',{reason:'reversal'});
  const assigned=reviewChange(filed,'first','First','claim',{},now);
  const evidence=act(assigned,'broker','addEvidence',{image:'statement',text:'Returned by bank'});
  const reason={text:'Bank reversal checked',receipt:paid.receipt.id};
  assert.throws(()=>reviewChange(evidence,'first','First','reverseCredit',reason,now));
  const reply=act(evidence,'owner','addEvidence',{text:'Please verify'});
  const reversed=reviewChange(reply,'first','First','reverseCredit',reason,now);
  assert.equal(view(reversed).fee.remaining,50000);
  assert.equal(view(reversed).fee.verified,undefined);
  assert.equal(view(reversed).fee.credits[0].id,paid.receipt.id);
  const appealed=act(reversed,'owner','appealCase',{text:'Wrong transaction checked'});
  const newReview=reviewChange(appealed,'second','Second','claim',{},now);
  const restored=reviewChange(newReview,'second','Second','restoreCredit',{...reason,text:'Bank confirmed original payment'},now);
  assert.equal(view(restored).fee.remaining,0);
  assert.equal(restored.receipt.id,paid.receipt.id);
});

test('Existing paid bills remain paid and time cannot turn a slip into money',()=>{
  const legacy={...done,reference:'DEPOSIT-01',method:'deposit',receipt:{at:now,id:'old'}};
  assert.equal(view(legacy).fee.remaining,0);
  assert.equal(view(legacy).fee.credits[0].id,'old');
  const pending={...done,reference:'TX-OLD',method:'transfer',pending:1};
  assert.equal(view(pending,'broker',now+30*day).fee.remaining,50000);
  assert.equal(view(pending).fee.submitted,50000);
  assert.equal(act(pending,'broker','matchCredit',entry(pending,50000)).credits.length,1);
});

test('Verified delivery starts 72 hours. A balance needs evidence, an explicit finding and a separate hold decision',()=>{
  const filed=act(done,'broker','reportUnpaid',shortfall);
  const claimed=reviewChange(filed,'ops','Reviewer','claim',{},now);
  const delivered=reviewChange(claimed,'ops','Reviewer','recordDelivery',{text:'Signed delivery on Monday, ref 221'},now+day);
  const at=now+4*day;
  assert.equal(view(delivered,'owner',at-1).fee.dispute.reminder,true);
  assert.equal(view(delivered,'owner',at).fee.dispute.late,true);
  const legacy={...delivered,dispute:{...delivered.dispute,history:delivered.dispute.history.filter(h=>!h.photo)}};
  assert.throws(()=>reviewChange(legacy,'ops','Reviewer','confirm',{text:'No proof'},at));
  const proof=act(delivered,'broker','addEvidence',{text:'Bank letter covering the due date',image:'proof'},now+day);
  assert.throws(()=>reviewChange(proof,'ops','Reviewer','confirm',{text:'Too soon'},at-1));
  const decision=reviewChange(proof,'ops','Reviewer','confirm',{text:'No matching deposit'},at);
  assert.throws(()=>reviewChange(decision,'unassigned','Stranger','pause',{text:'Wrong agent'},at+7*day));
  assert.throws(()=>reviewChange(decision,'ops','Reviewer','pause',{text:'Without delivery'},at+20*day));
  const hold=reviewChange(notify(decision,at),'ops','Reviewer','pause',{text:'Rechecked after appeal period'},at+7*day);
  const requested=act(hold,'owner','proposePlan',{days:7},at+8*day);
  assert.equal(requested.dispute.stage,'paused');
  const agreed=act(requested,'broker','acceptPlan',{},at+8*day);
  assert.equal(agreed.dispute.stage,'plan');
  assert.equal(view(agreed,'owner',at+8*day).fee.remaining,50000);
  assert.equal(view(agreed,'owner',at+8*day).fee.receipt,undefined);
});

test('A reviewer must check the actual reference and cannot settle against a payer photo alone',()=>{
  const pending=act(done,'owner','sendSlip',{reference:'TX-201',amount:20000,method:'transfer',image:'redacted'});
  const filed=act(pending,'owner','openDispute',{reason:'reference'});
  const assigned=reviewChange(filed,'ops','Reviewer','claim',{},now);
  const check={reference:'TX-201',amount:20000,text:'Reference and credit verified'};
  assert.throws(()=>reviewChange(assigned,'ops','Reviewer','verifyCredit',check,now));
  check.image='independent';check.creditedOn='2026-12-31';
  const statement=act(assigned,'broker','addEvidence',{text:'Credit in statement',image:'proof'});
  assert.throws(()=>reviewChange(statement,'ops','Reviewer','verifyCredit',{...check,reference:'TX-111'},now));
  const credited=reviewChange(statement,'ops','Reviewer','verifyCredit',check,now);
  assert.equal(view(credited).fee.remaining,30000);
  assert.throws(()=>reviewChange(credited,'ops','Reviewer','verifyCredit',check,now));
});

test('Marketing checks use the payer and all unresolved holds, with no dependency on star scores',async()=>{
  const {checkMarketing}=await import('../src/api/enquiries/feeAccess.js');
  const holds=new Set(['late-A','late-B']);
  const q=async(sql,p)=>{
    if(sql.includes('OBJECT_ID')){return [{available:true}];}
    assert.match(sql,/principal=@payer/);assert.match(sql,/dispute.stage/);
    assert.doesNotMatch(sql,/score/i);
    return p.payer==='payer'&&holds.size?[{agreement_id:[...holds][0]}]:[];
  };
  await checkMarketing(q,'different');
  await assert.rejects(checkMarketing(q,'payer'),{code:'FEE_REVIEW_REQUIRED'});
  holds.delete('late-A');
  await assert.rejects(checkMarketing(q,'payer'),{code:'FEE_REVIEW_REQUIRED'});
  holds.clear();await checkMarketing(q,'payer');
});

test('Credit requires a dated matching bank record. A silent broker cannot block an independent check',()=>{
  assert.throws(()=>act(done,'broker','reportUnpaid'));
  const pending=act(done,'owner','sendSlip',{reference:'TX-201',amount:20000,method:'transfer',image:'redacted'});
  for(const invalid of [{creditedOn:'2027-01-01'},{creditedOn:'2026-02-31'},{image:''},{reference:'OTHER'}]){
    assert.throws(()=>act(pending,'broker','matchCredit',{...entry(pending,20000),...invalid}));
  }
  const filed=act(pending,'owner','openDispute',{reason:'reference'});
  const assigned=reviewChange(filed,'ops','Reviewer','claim',{},now);
  const check={reference:'TX-201',amount:20000,text:'Bank confirmed this credit',creditedOn:'2026-12-31',image:'independent'};
  const paid=reviewChange(assigned,'ops','Reviewer','verifyCredit',check,now);
  assert.equal(paid.credits[0].confirmedBy,'reviewer');
  assert.equal(view(paid).fee.remaining,30000);
  assert.throws(()=>reviewChange(paid,'ops','Reviewer','verifyCredit',check,now));
});
test('Terms can be challenged before payment. Adjustments and waivers make no bank receipts',()=>{
  const filed=act(done,'owner','openDispute',{reason:'terms'});
  const claimed=reviewChange(filed,'ops','Reviewer','claim',{},now);
  const heard=act(claimed,'broker','addEvidence',{text:'We agreed to reduce it.\r\nPlease check.',image:'masked'});
  assert.equal(view(heard).fee.dispute.history.at(-1).photo,undefined);
  assert.ok(view(heard,'broker').fee.dispute.history.at(-1).photo);
  assert.equal(view(heard).fee.dispute.history.at(-1).text,'We agreed to reduce it.\nPlease check.');
  for(const newFee of [0,30000]){
    const changed=reviewChange(heard,'ops','Reviewer','adjustFee',{newFee,text:'Checked signed fee terms'},now);
    const fee=view(changed).fee;
    assert.equal(fee.remaining,newFee);assert.equal(fee.original,50000);
    assert.equal(fee.receipt,undefined);assert.equal(fee.paid,0);assert.equal(fee.verified,undefined);
    assert.equal(view(changed).actions.includes('sendSlip'),!!newFee);
    assert.ok(view(changed,'broker').actions.includes('appealCase'));
  }
});
test('Delivery to both people starts the appeal period. Reassignment cannot bypass independent review',()=>{
  const filed=act(done,'broker','reportUnpaid',shortfall);
  const claimed=reviewChange(filed,'first','One','claim',{},now);
  let replies=claimed;
  for(let i=0;i<10;i++){
    replies=act(replies,'owner','addEvidence',{text:'Owner reply '+i,...(i?{}:{image:'proof'})});
  }
  assert.throws(()=>act(replies,'owner','addEvidence',{text:'Too many'}));
  const decision=reviewChange(replies,'first','One','confirm',{text:'No payment'},now);
  const seen=act(decision,'broker','acknowledgeFinding');
  assert.equal(seen.dispute.appealBy,undefined);
  const later=now+12*day;
  const reassigned=reviewChange(seen,'other','Two','claim',{},later);
  const delivered=reviewChange(reassigned,'other','Two','recordFindingDelivery',{text:'Delivery receipt 102',recipient:'owner'},later);
  assert.equal(delivered.dispute.appealBy,later+7*day);
  assert.ok(!reviewerActions(delivered,'other',later+7*day-1).includes('pause'));
  assert.ok(reviewerActions(delivered,'other',later+7*day).includes('pause'));
  const appeal=act(delivered,'owner','appealCase',{text:'Please look at the new record'},later+day);
  assert.deepEqual(reviewerActions(appeal,'first',later+day),[]);
  assert.equal(view(appeal,'owner',later+day).fee.canAttach,true);
  const fresh=act(appeal,'owner','addEvidence',{text:'New bank record',image:'fresh'},later+day);
  assert.equal(view(fresh,'owner',later+day).fee.canAttach,false);
});
