import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyHandoffs} from './lease-handoff-checks.js';
import {fixture,admit,fullAdvice,home,now,prepare,until} from './lease-completion-fixture.js';
import {commands} from '../src/api/leaseCompletion/index.js';
import {professionalAccess} from '../src/api/leaseCompletion/professionals.js';
import {decorateReview,leaseNotices} from '../src/api/leaseCompletion/notices.js';
import {nextStep} from '../src/utils/leaseNextStep.js';

const desk=()=>fixture({handlers:commands,professionalAccess});

test('a confirmed advance survives an inventory edit and a return visit preserves the signed version',async()=>{
  const f=desk();
  await verifyHandoffs(f);
  const c=f.inspect().cases[1];
  assert.equal(c.versions.length,1);
  assert.equal(c.versions[0].signatures[0].evidence,'Original owner');
  assert.equal(c.history.filter(h=>h.type==='signing-continuation').length,1);
});

test('financial changes require finance to reconcile the existing booking before approval',async()=>{
  const f=desk(),id=await f.start();
  await f.act('finance',id,'post',{kind:'booking',version:1,confirmed:true,payer:'renter',
    payee:'owner',currency:'LKR',amount:1000000,reference:'Payment'});
  const before=await f.act('owner',id,'view');
  await f.act('owner',id,'revise',{...before,package:home({},{credit:'10000'}).package});
  assert.ok((await f.act('renter',id,'costs')).reconcile);
  await assert.rejects(f.approve(id),{code:'CHECK_CREDIT'});
  const payload={version:2,amount:1000000,instrument:(await f.act('owner',id,'view')).digest,confirm:true,evidence:'Checked'};
  await assert.rejects(f.act('owner',id,'reconcileCredit',payload));
  await assert.rejects(f.act('finance',id,'reconcileCredit',{...payload,amount:1}));
  const cleared=await f.act('finance',id,'reconcileCredit',payload);
  assert.equal(cleared.due,14000000);
  assert.equal(cleared.reconcile,false);
  await f.approve(id);
});

test('earlier private notes never take over a later conflict check with the same or another adviser',async()=>{
  for (const person of ['lawyer','second']) {
    const f=desk(),id=await f.start();
    await fullAdvice(f,id);
    await f.act('lawyer',id,'advise',{content:'Private previous advice'});
    await f.act('renter',id,'advice',{choice:'closed'});
    if (person==='second') {
      f.seed(db=>{db.people.find(p=>p.id===person).roles=['lawyer'];});
      await admit(f,id,person);
    }
    await f.act('renter',id,'advice',{choice:'requested'});
    await f.act('renter',id,'engage',{version:1,person,consent:true,until});
    const db=f.inspect(),c=db.cases[0],view=await f.act('renter',id,'review');
    decorateReview(view,db,c,'renter',now);
    assert.equal(view.previousNotes.length,1);
    assert.equal(view.notes.length,0);
    assert.equal(nextStep(view).office,'lawyer');
    await assert.rejects(f.act('renter',id,'advice',{choice:'closed'}),{code:'REVIEW_REQUIRED'});
    leaseNotices(db,c,'renter','engage',{},now);
    assert.deepEqual(c.notices.map(n=>[n.person,n.task]),[[person,'check-conflict']]);
    assert.doesNotMatch(JSON.stringify(await f.act('owner',id,'review')),/Private previous advice/);
  }
});

test('a missed unsigned appointment and an invalid witness remove both attendance prompts',async()=>{
  for (const expired of [true,false]) {
    const f=desk(),id=await f.start();
    await prepare(f,id);
    if (expired) {f.setTime('2027-02-02T00:00:00.000Z');}
    else {f.seed(db=>{db.people.find(p=>p.id==='witnessB').active=false;});}
    for (const side of ['owner','renter']) {
      const view=await f.act(side,id,'review');
      assert.equal(view.appointment,undefined);
      assert.equal(nextStep(view).office,'operations');
    }
  }
});
