import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../src/api/leaseCompletion/index.js';
import {admit,attendees,complete,fileCase,fixture,meeting,now,prepare,sign} from './lease-completion-fixture.js';

const desk=()=>fixture({handlers:commands});
test('Q51-1 missing attendance and expired credentials require a new appointment',async()=>{
  for (const expired of [false,true]) {
    const f=desk(),id=await f.start();
    await prepare(f,id);
    if (expired) {f.seed(db=>{db.credentials[0].until=now;});}
    const a=await f.act(expired?'operations':'notary',id,'attendance',{here:expired?attendees:attendees.slice(1,4),originals:true});
    assert.ok(a.reschedule);
    assert.equal(a.owner,'operations');
    assert.match(a.reason,expired?/Credential/:/missing/);
    assert.equal(f.inspect().cases[0].versions[0].signatures.length,0);
    await assert.rejects(sign(f,id));
    if (!expired) {await f.act('notary',id,'appointment',meeting);}
    else {await assert.rejects(f.act('notary',id,'appointment',meeting));}
  }
});

test('Q51-2 altered wording or unsupported additions stop attestation, preserving the signed version',async()=>{
  for (const field of ['document','addition']) {
    const f=desk(),id=await f.start();
    await prepare(f,id);
    const item=await sign(f,id);
    if (field==='document') {item.document.body+=' New commercial clause.';}
    else {item.addition='new clause';}
    assert.deepEqual(await f.act('notary',id,'attest',item),{held:true});
    const c=f.inspect().cases[0];
    assert.equal(c.tasks.correction.status,'professional-review');
    assert.doesNotMatch(c.versions[0].document.body,/New commercial/);
    assert.equal(c.versions[0].attestation,undefined);
    assert.equal((await f.act('operations',id,'activate')).active,false);
  }
});

test('Q52-1 old callbacks are idempotent and neither manual nor provider reports execute a deed',async()=>{
  const f=desk(),id=await f.start();
  await prepare(f,id);
  const before=f.inspect().cases[0];
  for (let n=0;n<2;n++) {await f.act('operations',id,'callback',{reference:'fictional'});}
  for (const action of ['manual-sign','manual-signature','send-to-provider']) {
    await assert.rejects(f.act('operations',id,action),{status:404});
  }
  await assert.rejects(f.act('notary',id,'signature',{mode:'provider',person:'owner',digest:before.versions[0].digest}));
  const db=f.inspect();
  assert.equal(db.cases[0].history.filter(h=>h.type==='ignored-provider').length,1);
  for (const field of ['versions','tasks','appointment']) {assert.deepEqual(db.cases[0][field],before[field]);}
  assert.deepEqual(db.occupancy,[]);
  assert.deepEqual(db.effects,[]);
});

test('Q53-1 rejected filing retains the first clock and replacement receipt, with one escalation',async()=>{
  const f=desk(),id=await f.start();
  await prepare(f,id);
  const clock=await fileCase(f,id);
  const submit=(outcome,receipt)=>f.act('notary',id,'filing',{...clock,outcome,receipt,registry:'Registry'});
  await submit('rejected','Return');
  await assert.rejects(submit('clock','Reset'),{code:'CHECK_DEADLINE'});
  f.setTime('2027-02-04T00:00:00.000Z');
  await submit('submitted','Replacement');
  for (let i=0;i<2;i++) {
    const task=await f.act('operations',id,'followUp');
    assert.deepEqual(task,{owner:'notary',status:'submitted',escalated:true,originalDue:clock.due});
  }
  assert.equal((await f.act('operations',id,'activate')).active,false);
  const db=f.inspect();
  assert.equal(db.incidents.length,1);
  assert.deepEqual(db.cases[0].filings.map(x=>x.evidence),[null,'First submission','Return','Replacement']);
  assert.equal((await submit('registered','Outcome')).originalDue,clock.due);
});

test('Q53-2 registered title and out-of-area files have distinct referrals, never a guessed filing clock',async()=>{
  for (const [input,reason] of [[{title:'registered'},'registered-title'],[{inDistrict:false},'district-review']]) {
    const f=desk(),id=await f.start(input);
    assert.equal((await f.act('owner',id,'view')).referral,reason);
    await assert.rejects(f.act('notary',id,'filing',{outcome:'registered',receipt:'unrelated'}));
    assert.equal((await f.act('operations',id,'tasks')).tasks.filing.due,null);
    assert.equal((await f.act('operations',id,'activate')).active,false);
  }
});

test('Q54-1 recheck every required item inside activation and return a single next step',async()=>{
  const f=desk(),id=await f.start();
  await complete(f,id);
  const before=f.inspect();
  const edits=['depositReference','checklist','keys','membership','reservationUntil','end','owner','renter','country']
    .map(key=>db=>{delete db.homes[0][key];});
  edits.push(db=>{delete db.cases[0].tasks.filing.evidence;},db=>{db.cases[0].versions[0].attestation.copy='changed';},
    db=>{db.cases[0].receipts[0].reversed=now;},db=>{db.rule.source=null;},db=>{db.people[1].active=false;});
  for (const edit of edits) {
    f.seed(db=>{Object.assign(db,structuredClone(before));edit(db);});
    const result=await f.act('operations',id,'activate');
    assert.equal(result.active,false);
    assert.equal(typeof result.next,'string');
    assert.deepEqual(f.inspect().occupancy,[]);
    assert.deepEqual(f.inspect().effects,[]);
  }
});

test('Q54-2 concurrent activation has one effect, both parties get the same copy, renewal needs new checks',async()=>{
  const f=desk(),id=await f.start();
  await complete(f,id);
  const actions=await Promise.all([0,1].map(()=>f.act('operations',id,'activate')));
  assert.deepEqual(actions.map(x=>x.replay).sort(),[false,true]);
  assert.equal(f.inspect().occupancy.length,1);
  assert.equal(f.inspect().effects.length,1);
  assert.deepEqual(await f.act('owner',id,'copy'),await f.act('renter',id,'copy'));
  const {copy}=await f.act('owner',id,'copy');
  assert.match(copy,/Two chairs/);
  assert.match(copy,/Monthly rent is LKR 75,000.00/);
  await assert.rejects(f.act('other',id,'copy'),{status:404});
  assert.deepEqual(await f.act('owner',id,'renewal'),{requires:['new-case','current-rules','authority'],carryApprovals:false});
  await f.act('renter',id,'renewal');
  const work=await f.act('operations',id,'workList');
  assert.equal(work.items.filter(x=>x.task.startsWith('renewal-')).length,2);
  assert.deepEqual(f.inspect().cases[0].renewal.approvals,[]);
});

test('operator assertions cannot substitute for both choices and a suspended officer needs fresh consent',async()=>{
  const f=desk(),id=await f.start();
  const record=()=>admit(f,id,'notary',{role:'notary',warrant:'Example warrant'});
  const choose=who=>f.act(who,id,'consentNotary',{person:'notary',version:1,confirm:true});
  const assign=()=>f.act('operations',id,'assign',{person:'notary',consent:true});
  await record();
  await assert.rejects(assign(),{code:'CHECK_NOTARY'});
  await choose('owner');
  await assert.rejects(assign(),{code:'CHECK_NOTARY'});
  await choose('renter');
  await assign();
  await f.act('operations',id,'suspend',{person:'notary'});
  await record();
  await assert.rejects(assign(),{code:'CHECK_NOTARY'});
});
