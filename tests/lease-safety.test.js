import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../src/api/leaseCompletion/index.js';
import {professionalAccess} from '../src/api/leaseCompletion/professionals.js';
import {fixture,prepare,fileCase,assessment,until} from './lease-completion-fixture.js';

const desk=()=>fixture({handlers:commands,professionalAccess});
test('Q62-1 unsupported markets cannot borrow an LK rule, even with altered requests or locale',async()=>{
  for (const fields of [{years:6,option:2},{years:7},{years:3,previousInterest:true}]) {
    const f=desk();
    f.seed(db=>{db.homes[0].country='BN';});
    for (const country of ['BN','LK']) {
      const id=await f.start({country,locale:'ms',...fields});
      const view=await f.act('renter',id,'view');
      assert.equal(view.referral,'country-review');
      assert.equal((await f.act('operations',id,'tasks')).policy,null);
      await assert.rejects(f.approve(id));
      await assert.rejects(f.act('finance',id,'assess',{...assessment,exemption:true}));
      await assert.rejects(f.act('operations',id,'assign',{person:'notary',consent:true}));
      await assert.rejects(f.act('notary',id,'appointment',{}));
      assert.equal((await f.act('operations',id,'activate')).active,false);
    }
  }
});
test('Q63-1 pause preserves staff follow-up, copies, evidence and audit after a recovery',async()=>{
  const f=desk(),id=await f.start();
  await prepare(f,id);
  const clock=await fileCase(f,id);
  await assert.rejects(f.act('renter',id,'private-file',{kind:'advice',content:''}));
  assert.equal(f.inspect().cases[0].files.length,0);
  await assert.rejects(f.act('admin',id,'pause'));
  await f.act('operations',id,'pause');
  const backup=f.inspect();
  const resumed=desk();
  resumed.seed(db=>Object.assign(db,structuredClone(backup)));
  await assert.rejects(resumed.start());
  await assert.rejects(resumed.act('operations',id,'manual-sign'));
  await assert.rejects(resumed.act('renter',id,'workList'));
  resumed.setTime('2027-02-04T00:00:00.000Z');
  for (let i=0;i<2;i++) {await resumed.act('operations',id,'followUp');}
  const list=await resumed.act('operations',id,'workList');
  assert.equal(list.newStarts,false);
  assert.equal(list.incidents.length,1);
  const filing=list.items.find(t=>t.task==='filing');
  assert.equal(filing.owner,'notary');
  assert.equal(filing.originalDue,clock.due);
  assert.ok(filing.overdue);
  assert.doesNotMatch(JSON.stringify(list),/Example Road|Sample tenant|Fictional original|receipt/);
  assert.deepEqual(resumed.inspect().audit.slice(0,backup.audit.length),backup.audit);
  assert.deepEqual(resumed.inspect().cases[0].versions,backup.cases[0].versions);
  await resumed.act('notary',id,'filing',{digest:clock.digest,outcome:'registered',receipt:'Outcome',registry:'Example registry'});
  assert.equal((await resumed.act('operations',id,'activate')).active,false);
  assert.equal(resumed.inspect().occupancy.length,0);
});
test('Q64-1 evidence and retest owners are required, a complete simulation never enables live use',async()=>{
  const f=desk(),id=await f.start();
  const result=()=>f.act('operations',id,'decision',{passed:true,live:true});
  await assert.rejects(f.act('owner',id,'decision'));
  const {blockers}=await result();
  assert.equal(blockers.length,8);
  assert.ok(blockers.every(b=>b.owner && b.retest));
  f.seed(db=>{
    db.people.push({...db.people.find(p=>p.id==='operations'),id:'backup'});
    db.rehearsalEvidence=Object.fromEntries(blockers.map(b=>[b.id,{passed:true,until,reference:'Synthetic only'}]));
    db.rehearsalEvidence.D5.checks=35;
    db.rehearsalEvidence.defects.open=0;
    db.rehearsalEvidence.support.backup='backup';
  });
  assert.deepEqual(await result(),{status:'human-review',blockers:[],live:false});
  for (const [key,field,value] of [['D5','checks',34],['D1','passed',false],['support','backup','operations'],['defects','open',1]]) {
    const original=f.inspect().rehearsalEvidence[key][field];
    f.seed(db=>{db.rehearsalEvidence[key][field]=value;});
    const report=await result();
    assert.equal(report.status,'hold');
    assert.equal(report.live,false);
    assert.deepEqual(report.blockers.map(b=>b.id),[key]);
    f.seed(db=>{db.rehearsalEvidence[key][field]=original;});
  }
});
