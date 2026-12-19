import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,home,until} from './lease-completion-fixture.js';

test('Q21-1 unsupported routes stay editable but cannot get approval or a guessed clock',async()=>{
  for(const input of [{title:'unknown'},{title:'registered'},{localSigners:false},{premises:'shop'},{inDistrict:false}]) {
    const f=fixture();
    const id=await f.start(input);
    const {tasks,refreshRequired}=await f.act('operations',id,'tasks');
    assert.ok(refreshRequired);
    assert.equal(tasks.classification.status,'refer');
    assert.equal(tasks.filing.due,null);
    assert.equal(tasks.notary.owner,'operations');
    await assert.rejects(f.approve(id),{code:'REVIEW_REQUIRED'});
    const edit=await f.act('owner',id,'revise',{...await f.link(id),package:{...home().package,body:'Corrected description'}});
    assert.equal(edit.version,2);
  }
});

test('Q21-2 a withdrawn source or expired rule stops controlled changes and preserves the old rule',async()=>{
  for(const change of [{until:'2027-01-01T00:00:00.000Z'},{source:''},{id:'unreviewed'}]) {
    const f=fixture();
    const id=await f.start();
    f.seed(db=>Object.assign(db.rule,change));
    const audit=await f.act('operations',id,'tasks');
    assert.ok(audit.refreshRequired);
    assert.equal(audit.policy.source,'fictional review rule');
    assert.equal(audit.policy.until,until);
    await assert.rejects(f.approve(id),{status:409});
  }
});

test('Q22-1 package changes invalidate both approvals, dependent checks and old links',async()=>{
  for (const [key,value] of [['rent','80000'],['language','ta'],['annexes',[{name:'Inventory',content:'Three chairs'}]]]) {
    const f=fixture(),id=await f.start();
    const link=await f.link(id);
    await f.approve(id);
    f.seed(db=>{db.cases[0].duty={confirmed:true};});
    const original=await f.act('owner',id,'view');
    const edit={...link,package:{...original.package,[key]:value}};
    await f.act('owner',id,'revise',edit);
    await assert.rejects(f.act('owner',id,'revise',edit),{code:'REVISION_CHANGED'});
    await assert.rejects(f.act('owner',id,'approve',{...link,confirm:true}),{status:404});
    const next=await f.act('renter',id,'view');
    assert.notEqual(next.digest,original.digest);
    assert.deepEqual(next.previous,original.package);
    assert.deepEqual(next.changes,[key]);
    assert.equal(next.approved,false);
    assert.equal(f.inspect().cases[0].versions[0].approvals.length,2);
    assert.equal(f.inspect().cases[0].duty,null);
  }
});

test('Q22-2 partial signatures freeze the package and require correction',async()=>{
  const f=fixture(),id=await f.start();
  await f.approve(id);
  f.seed(db=>db.cases[0].versions[0].signatures.push({actor:'owner'}));
  const before=f.inspect().cases[0].versions;
  assert.deepEqual(await f.act('owner',id,'revise',{...await f.link(id),package:{...home().package,body:'Replacement'}}),{frozen:true});
  assert.deepEqual(f.inspect().cases[0].versions,before);
  assert.equal((await f.act('owner',id,'view')).next,'Professional correction required');
});

test('Q23-1 every private file operation checks client, case, workspace, revision and expiry',async()=>{
  const f=fixture(),id=await f.start(), other=await f.start();
  const doc=await f.act('renter',id,'private-file',{kind:'identity',content:'PRIVATE_NUMBER'});
  const ref={...doc,version:1};
  for(const action of ['read','download','preview']) {
    assert.equal((await f.act('renter',id,action,ref)).content,'PRIVATE_NUMBER');
    for (const person of ['owner','admin','operations','other','lawyer']) {
      await assert.rejects(f.act(person,id,action,ref),{status:404});
    }
    await assert.rejects(f.act('renter',other,action,ref),{status:404});
    await assert.rejects(f.act('renter',id,action,{...ref,version:2}),{status:404});
  }
  const foreign=fixture({authenticate:async()=>({workspace:'another',id:'renter'})});
  await assert.rejects(foreign.act('renter',id,'download',ref),{status:404});
  const short=await f.act('renter',id,'link',{expires:'2027-02-02T00:00:00.000Z'});
  const proof=await f.link(id,'renter');
  await assert.rejects(f.act('owner',id,'open-link',proof),{status:404});
  f.setTime('2027-02-03T00:00:00.000Z');
  await assert.rejects(f.act('renter',id,'open-link',{...proof,token:short}),{status:404});
  f.setTime(until);
  await assert.rejects(f.act('renter',id,'download',ref),{status:404});
  assert.ok(f.inspect().audit.some(a=>a.result==='denied'));
  assert.doesNotMatch(JSON.stringify(f.inspect().audit),/PRIVATE_NUMBER|Example Road/);
});

test('Q24-1 both advice choices are independent and a mandatory task survives both closures',async()=>{
  const f=fixture(), id=await f.start();
  const choose=(who,choice)=>f.act(who,id,'advice',{choice});
  await choose('owner','declined');
  await choose('owner','requested');
  await choose('renter','requested');
  await choose('owner','withdrawn');
  const view=await f.act('owner',id,'view');
  assert.equal(view.advice,'withdrawn');
  assert.equal(view.next,'Review in progress');
  assert.doesNotMatch(JSON.stringify(view),/requested|engagement/);
  await choose('renter','closed');
  assert.equal((await f.act('owner',id,'view')).next,'Review this version');
  assert.equal(f.inspect().cases[0].tasks.notary.status,'pending');
});

test('review links cannot approve mismatched figures, expired choices or a withdrawn role',async()=>{
  const f=fixture(),id=await f.start();
  const v=await f.act('owner',id,'review');
  f.setTime('2027-02-01T00:16:00.000Z');
  await assert.rejects(f.act('owner',id,'advice',{...v,choice:'declined'}),{status:404});
  await f.act('owner',id,'revise',{...await f.link(id),package:{...v.package,rent:'1000',body:v.package.body+'\nMonthly rent is LKR 1,000.00,'}});
  assert.equal((await f.act('renter',id,'review')).referral,'amount-review');
  await assert.rejects(f.approve(id),{code:'REVIEW_REQUIRED'});
  f.seed(db=>{db.people[1].roles=[];});
  await assert.rejects(f.act('renter',id,'view'),{status:404});
  f.seed(db=>{db.homes[0].country='BN';});
  assert.equal((await f.act('owner',id,'review')).package,undefined);
});
