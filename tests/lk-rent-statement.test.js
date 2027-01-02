import assert from 'node:assert/strict';
import test from 'node:test';
import {nextDraftMonth,rentStatement,statementCsv} from '../src/components/broker/rentStatement.js';
import {advanceHandover,handoverView} from '../src/api/enquiries/homeHandover.js';

const now=Date.UTC(2027,0,1),day=86400000;
const facts={agreement:'lease',title:'Garden house',authorised:true,rent:48000,deposit:100000,ready:true};
const initial={version:5,handed:now,started:now,fee:48000,receipt:{id:'paid',amount:48000},
  credits:[{amount:48000,id:'paid'}]};
const owner=(state,f=facts,at=now)=>handoverView(f,state,'owner',at);
const choose=(state,action,data={},role='owner',at=now,f=facts)=>advanceHandover(f,state,role,{
  revision:handoverView(f,state,role,at).revision,action,data},at);

test('Interest is voluntary and reversible. Neither preference changes the trial, fees, broker view or renter view',()=>{
  const saved=choose(initial,'expressInterest');
  const records=choose(saved,'keepRecords');
  assert.deepEqual(owner(saved).trialChoice,{value:'interest',at:now});
  assert.deepEqual(owner(records).trialChoice,{value:'records',at:now});
  for(const state of [saved,records]){
    assert.deepEqual(owner(state).trial,owner(initial).trial);
    assert.deepEqual(owner(state).fee,owner(initial).fee);
    for(const role of ['broker','renter']){
      assert.deepEqual(handoverView(facts,state,role,now),handoverView(facts,initial,role,now));
      assert.throws(()=>choose(state,'keepRecords',{},role),{status:404});
    }
  }
  assert.throws(()=>choose(initial,'expressInterest',{price:0}),{status:400});
  assert.throws(()=>advanceHandover(facts,saved,'owner',{revision:owner(initial).revision,action:'keepRecords',data:{}},now),{status:409});
  assert.equal(owner(records,facts,now+45*day).trialChoice.value,'records');
  assert.throws(()=>choose(records,'expressInterest',{},'owner',now+45*day),{status:404});
  assert.throws(()=>choose(records,'expressInterest',{},'owner',now,{...facts,covered:true}),{status:404});
});

test('No sales prompt before acceptance, on an outstanding fee, during a proof check or after closure',()=>{
  for(const [state,f] of [[{...initial,started:null},facts],[{version:3,started:now,handed:now,fee:48000},facts],
    [initial,{...facts,paymentReview:true}],[initial,{...facts,closed:true}],[{...initial,review:true},facts]]){
    assert.equal(owner(state,f).actions.includes('expressInterest'),false);
    assert.throws(()=>choose(state,'expressInterest',{},'owner',now,f),{status:404});
  }
  assert.equal(choose(choose(initial,'expressInterest'),'keepRecords',{},'owner',now,{...facts,paymentReview:true}).trialChoice.value,'records');
});

const row={period:'2027-01',status:'pending',total:48000,paid:18000,receipts:1,due:'2027-01-05T00:00:00Z'};
test('Statements separate draft credits, pending proof, verified partial payments, corrections and overdue rent',()=>{
  const {items,credited,open,receipts}=rentStatement([row,
    {...row,period:'2027-02',status:'draft',paid:9500,receipts:0},
    {...row,period:'2026-12',paid:0,awaiting:1,receipts:0},
    {...row,period:'2026-11',paid:48000,status:'paid',receipts:2}], '2027-01-06');
  assert.equal(credited,75500);assert.equal(open,78000);assert.equal(receipts,3);
  assert.deepEqual(items.map(i=>i.task),['review','overdue','draft','settled']);
  assert.equal(items[0].balance,48000);
  assert.equal(rentStatement([row],'2027-01-05').items[0].task,'due');
  assert.equal(rentStatement([{...row,correction:1}],'2027-01-06').items[0].task,'correct');
  assert.equal(rentStatement([{...row,paid:48001}]).check,true);
  assert.equal(rentStatement([{...row,total:0.3,paid:0.1}]).open,0.2);
});

test('CSV is limited to customer statement fields in each language and never executes a listing title as a formula',()=>{
  const {items}=rentStatement([{...row,id:'internal',proof:'private',reference:'secret',period:'=1+1'}]);
  for(const si of [true,false]){
    const text=statementCsv('=1+2,"test"\n@home',items,si);
    assert.ok(text.startsWith(si?'\uFEFF"නිවස"':'\uFEFF"Home"'));
    assert.equal(text.trim().split('\n').length,2);
    assert.match(text,/30000.00/);
    assert.doesNotMatch(text,/internal|secret|private|=1\+1|^"=/m);
  }
});

test('Prepare the first unbilled month, including gaps and December rollovers',()=>{
  const rows=[{period:'2026-12'},{period:'2027-02'}];
  assert.equal(nextDraftMonth('2026-12',rows),'2027-01');
  assert.equal(nextDraftMonth('2026-11',rows),'2026-11');
  assert.equal(nextDraftMonth('2026-12',[...rows,{period:'2027-01'}]),'2027-03');
});
