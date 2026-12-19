// Use exactly the same commands with both the isolated SQL and in-memory stores.
import assert from 'node:assert/strict';
import {attendees,home,meeting,prepare} from './lease-completion-fixture.js';
import {nextStep} from '../src/utils/leaseNextStep.js';

export async function verifyHandoffs(f) {
  const id=await f.start(home({},{credit:'10000'}));
  const balance=async who=>(await f.act(who,id,'review')).costs;
  const initial=await balance('renter');
  assert.equal(initial.estimate,14000000);
  assert.equal(initial.pending,1000000);
  assert.equal(initial.credit,0);
  assert.equal(initial.due,15000000);
  await assert.rejects(f.approve(id),{code:'CHECK_CREDIT'});
  const booking={version:1,kind:'booking',currency:'LKR',amount:1000000,
    payer:'renter',payee:'owner',confirmed:true,reference:'Test booking'};
  const posted=await f.act('finance',id,'post',booking);
  assert.deepEqual(await f.act('finance',id,'post',booking),posted);
  const before=await f.act('owner',id,'view');
  await f.act('owner',id,'revise',{...before,package:{...before.package,
    annexes:[{name:'Inventory',content:'Three chairs'}]}});
  for (const who of ['owner','renter']) {
    const costs=await balance(who);
    assert.equal(costs.due,14000000);
    assert.equal(costs.pending,0);
    assert.equal(costs.items.length,1);
    assert.equal(costs.reconcile,false);
  }
  await assert.rejects(f.act('finance',id,'post',{...booking,version:2}),{code:'CHECK_REFERENCE'});
  const reversal=await f.act('finance',id,'exception',{id:posted.id,state:'reversed',reference:'Returned'});
  assert.equal((await balance('owner')).credit,0);
  await f.act('checker',id,'resolve',{...reversal,confirmed:true,evidence:'Return confirmed'});
  await assert.rejects(f.approve(id),{code:'CHECK_CREDIT'});

  const caseId=await f.start();
  await prepare(f,caseId);
  const act=(who,action,data)=>f.act(who,caseId,action,data);
  const review=()=>act('renter','review');
  const appointment={...meeting,time:'2027-02-01T18:25:00.000Z',venue:'Example office'};
  await act('notary','appointment',appointment);
  await act('operations','assign',{person:'notary'});
  assert.deepEqual((await review()).appointment,{time:appointment.time,venue:appointment.venue});
  const incident=await act('finance','exception',{state:'disputed',reference:'Example dispute'});
  const held=await review();
  assert.equal(held.appointment,undefined);
  assert.equal(nextStep(held).office,'finance');
  await act('checker','resolve',{...incident,confirmed:true,evidence:'Example clearance'});
  assert.equal(nextStep(await review()).task,'attend');
  f.setTime('2027-02-01T18:28:00.000Z');
  const attendance={here:attendees,originals:true,evidence:'All present'};
  await act('notary','attendance',attendance);
  const {digest,document}=await act('notary','instrument');
  const sign=person=>act('notary','signature',{digest,person,mode:'paper',evidence:'Original '+person});
  await sign('owner');
  assert.equal(nextStep(await review()).task,'sign');
  // Midnight in Colombo, still the same UTC day.
  f.setTime('2027-02-01T18:30:00.000Z');
  assert.equal(nextStep(await review()).office,'notary');
  assert.equal((await review()).appointment,undefined);
  assert.ok((await act('operations','workList')).items.some(t=>t.status==='review-signing' && t.owner==='notary'));
  await assert.rejects(sign('renter'),{code:'CHECK_SIGNATURE'});
  const again={...appointment,time:'2027-02-02T05:00:00.000Z',digest,confirm:true,evidence:'Practice notary decision'};
  await assert.rejects(act('notary','appointment',again));
  await assert.rejects(act('renter','reconvene',again));
  await assert.rejects(act('notary','reconvene',{...again,digest:'changed'}));
  await assert.rejects(act('notary','reconvene',{...again,confirm:false}));
  await act('notary','reconvene',again);
  await assert.rejects(act('notary','reconvene',again));
  assert.equal(nextStep(await act('owner','review')).task,'attend');
  f.setTime(again.time);
  await assert.rejects(sign('renter'),{code:'CHECK_SIGNATURE'});
  await act('notary','attendance',attendance);
  assert.equal(nextStep(await act('owner','review')).actor,'renter');
  await assert.rejects(act('notary','signature',{digest,person:'owner',mode:'paper',evidence:'Changed'}),{code:'FROZEN'});
  assert.equal((await sign('renter')).count,2);
  assert.equal((await act('notary','attest',{document,addition:'attestation',copy:'Sample',original:'Example'})).attested,true);

  const pending=await f.start();
  await f.act('renter',pending,'advice',{choice:'declined'});
  await f.act('operations',pending,'pause');
  assert.equal(nextStep(await f.act('renter',pending,'review')).title,'Lease paused');
  await assert.rejects(f.approve(pending),{code:'PAUSED'});
  assert.equal((await f.act('renter',pending,'review')).approved,false);
}
