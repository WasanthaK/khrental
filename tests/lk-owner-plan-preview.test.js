import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerPlanPreview,ownerPlanRates,previewTerms} from '../src/api/enquiries/ownerPlanPreview.js';
import {advanceHandover,handoverView} from '../src/api/enquiries/homeHandover.js';

const env={NODE_ENV:'test',LK_OWNER_PLAN_REVIEW_ENABLED:'true'};
const rates=ownerPlanRates(env);
const now=Date.parse('2027-01-01T04:00:00Z'),end=now+45*86400000;
const facts={ready:true,title:'Lake house',agreement:'a',planPreview:previewTerms(rates,0,end),authorised:true};
const trial={version:4,handed:now,started:now};
const choice={...trial,trialChoice:{value:'interest',at:now}};
const view=(s=choice,f=facts,role='owner',at=now)=>handoverView(f,s,role,at);
const confirm={action:'saveOwnerPlan',revision:view().revision,data:{acknowledged:true}};

test('Plan review is opt-in. No billing query unless explicitly enabled',async()=>{
  for(const setting of [undefined,{}, {NODE_ENV:'production'},{LK_OWNER_PLAN_REVIEW_ENABLED:'1'},{NODE_ENV:'test'},{...env,LK_OWNER_PLAN_REVIEW_ENABLED:'false'}]){
    assert.equal(await ownerPlanPreview(assert.fail,{},setting,end),null);
  }
  assert.equal(await ownerPlanPreview(async()=>[],{},env,end),null);
  assert.deepEqual(await ownerPlanPreview(async()=>[{otherHomes:0}],{},env,end),facts.planPreview);
});

test('Monthly LKR owner pilot counts the current rental once and no rent surcharge',()=>{
  for(const [homes,amount] of [[1,750],[2,900],[5,1350],[10,2100],[50,8100]]){
    const terms=previewTerms(rates,homes-1,end);
    assert.deepEqual([terms.homes,terms.monthly,terms.currency,terms.period],[homes,amount,'LKR','month']);
  }
  for(const n of [null,-1,0.6,NaN,Number.MAX_SAFE_INTEGER]){assert.equal(previewTerms(rates,n,end),null);}
});

test('A separate owner confirmation is required and reversible without changing trial or fee',()=>{
  assert.equal(view(trial).planPreview,undefined);
  const saved=advanceHandover(facts,trial,'owner',{action:'expressInterest',revision:view(trial).revision,data:{}},now);
  assert.deepEqual(saved,choice);
  assert.equal(view().planPreview.selected,false);
  for(const data of [{},{acknowledged:false},{acknowledged:1},{acknowledged:true,amount:100},{acknowledged:true,charge:true}]){
    assert.throws(()=>advanceHandover(facts,saved,'owner',{...confirm,data},now));
  }
  const result=advanceHandover(facts,saved,'owner',confirm,now+1);
  assert.deepEqual(result,{...choice,trialChoice:{...choice.trialChoice,selection:{...facts.planPreview,at:now+1}}});
  assert.equal(view(result).planPreview.selected,true);
  assert.throws(()=>advanceHandover(facts,result,'owner',confirm,now+2));
  assert.throws(()=>advanceHandover(facts,result,'owner',{...confirm,revision:view(result).revision},now+2));
  const records=advanceHandover(facts,result,'owner',{action:'keepRecords',revision:view(result).revision,data:{}},now+2);
  assert.deepEqual(records,{...trial,trialChoice:{value:'records',at:now+2}});
  assert.equal(view(records).planPreview,undefined);
  assert.deepEqual(view(choice,facts,'renter'),view(result,facts,'renter'));
  assert.deepEqual(view({...choice,fee:100},facts,'broker'),view({...result,fee:100},facts,'broker'));
  assert.deepEqual(view(result,{...facts,planPreview:null}),view(choice,{...facts,planPreview:null}));
});

test('Revalidate the exact terms, home, trial, review state and role before saving the owner’s choice',()=>{
  for(const overrides of [{agreement:'b'},{title:'Hill house'},{planPreview:previewTerms(rates,1,end)},
    {planPreview:{...facts.planPreview,monthly:850}},{planPreview:null},{closed:true},{covered:true},{paymentReview:true}]){
    assert.throws(()=>advanceHandover({...facts,...overrides},choice,'owner',confirm,now));
  }
  for(const s of [{...choice,review:true},{...choice,fee:500}]){
    assert.equal(view(s).planPreview,undefined);
    assert.ok(view(s).actions.includes('keepRecords'));
  }
  assert.equal(view(choice,{...facts,paymentReview:true}).planPreview,undefined);
  assert.equal(view(choice,facts,'owner',end).planPreview,undefined);
  assert.throws(()=>advanceHandover(facts,choice,'owner',confirm,end));
  assert.throws(()=>advanceHandover(facts,choice,'renter',{...confirm,revision:view(choice,facts,'renter').revision},now));
});
