import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,assessment,assessed,assessor} from './lease-completion-fixture.js';
import {professionalActions} from '../src/api/leaseCompletion/professionals.js';
import {costActions} from '../src/api/leaseCompletion/costs.js';
const desk=()=>fixture({handlers:{...professionalActions,...costActions}});
test('Q41-1 a confirmed booking credit applies once and external charges remain separate',async()=>{
  const f=desk(),id=await f.start();
  const credit={version:1,amount:1000000,payer:'renter',payee:'owner',confirmed:true,currency:'LKR',
    reference:'Example bank',kind:'booking'};
  await f.act('finance',id,'post',credit);
  const result=await f.act('finance',id,'post',credit);
  assert.equal(result.due,14000000);
  assert.equal(result.security,7500000);
  await f.act('finance',id,'post',{...credit,payee:'lawyer',kind:'advice',reference:'Example lawyer'});
  await assert.rejects(f.act('finance',id,'post',{...credit,payee:'platform',kind:'advice'}),{code:'CHECK_RECIPIENT'});
  const costs=await f.act('renter',id,'costs');
  assert.equal(costs.items.length,2);
  assert.equal(costs.due,result.due);
  assert.equal((await f.act('owner',id,'costs')).items.length,1);
});
test('Q42-1 fictional duty estimates round the assessed base up and never assert payment',async()=>{
  for (const [basis,amount] of [[90000000,1800000],[90000100,1802000]]) {
    const f=desk(),id=await f.start();
    const d=await f.act('finance',id,'assess',{...assessment,basis});
    assert.equal(d.amount,amount);
    assert.equal(d.status,'estimate');
    assert.equal(f.inspect().cases[0].receipts.length,0);
  }
});
test('Q42-2 stepped rent, premiums, unclear advances and exemption claims require review',async()=>{
  for (const key of ['stepped','premium','unclearAdvance','exemption']) {
    const f=desk(),id=await f.start();
    const d=await f.act('finance',id,'assess',{...assessment,[key]:true});
    assert.equal(d.status,'review');
    assert.equal(d.amount,null);
    await assessor(f,id);
    const input={confirm:true,instrument:d.instrument,exemption:true};
    await assert.rejects(f.act('notary',id,'confirm',input),{code:'CHECK_EXEMPTION'});
    if (key==='exemption') {
      await f.act('notary',id,'confirm',{...input,rule:'Synthetic exemption',reason:'Example only',evidence:'Example decision'});
      assert.equal(f.inspect().cases[0].tasks.duty.status,'exempt');
      assert.equal(f.inspect().cases[0].tasks.notary.status,'pending');
    }
  }
});
test('Q43-1 official proof binds to one case and amount with a separate stamping decision',async()=>{
  const f=desk(),a=await f.start(),b=await f.start();
  await assessor(f,a);
  f.seed(db=>{db.cases[1].tasks.notary.owner='notary';});
  const first=await assessed(f,a),second=await assessed(f,b);
  const id=await f.act('finance',a,'proof',first);
  assert.deepEqual(await f.act('finance',a,'proof',first),id);
  for (const [caseId,proof] of [[b,second],[b,{...second,reference:'Second reference'}],[a,{...first,amount:1}]]) {
    await assert.rejects(f.act('finance',caseId,'proof',proof),{code:'CHECK_OFFICIAL_PROOF'});
  }
  assert.equal(f.inspect().cases[0].receipts.length,1);
  assert.equal((await f.act('owner',a,'costs')).duty.status,'awaiting-proof');
  await f.act('notary',a,'stamp',{...id,confirm:true});
  assert.equal((await f.act('owner',a,'costs')).duty.status,'verified');
});
test('Q43-2 a subscription invoice and a fee receipt cannot prove stamping',async()=>{
  const f=desk(),id=await f.start();
  await assessor(f,id);
  const proof=await assessed(f,id);
  for (const kind of ['subscription','advice']) {
    await assert.rejects(f.act('finance',id,'proof',{...proof,kind}),{code:'CHECK_OFFICIAL_PROOF'});
  }
  assert.equal(f.inspect().cases[0].receipts.length,0);
});
test('Q44-1 unknown payment holds retries and a reversal survives cancellation and review',async()=>{
  const f=desk(),id=await f.start();
  await assessor(f,id);
  const proof=await assessed(f,id);
  const incident=state=>({state,reference:'Contact the recipient'});
  const hold=await f.act('finance',id,'exception',incident('unknown'));
  await assert.rejects(f.act('finance',id,'proof',proof),{code:'CHECK_OFFICIAL_PROOF'});
  const answer={id:hold.id,confirmed:true,evidence:'Response received'};
  await assert.rejects(f.act('finance',id,'resolve',answer),{status:404});
  await f.act('checker',id,'resolve',answer);
  const receipt=await f.act('finance',id,'proof',proof);
  await f.act('notary',id,'stamp',{...receipt,confirm:true});
  await f.act('finance',id,'exception',{...incident('reversed'),...receipt});
  assert.match((await f.act('finance',id,'exception',incident('cancelled'))).next,/Ask the recipient/);
  assert.equal((await f.act('renter',id,'costs')).duty.status,'reversed');
  assert.ok(f.inspect().cases[0].receipts[0].reversed);
});
