import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,until,office,admit,requestAdvice,fee,fullAdvice} from './lease-completion-fixture.js';
import {professionalActions,professionalAccess,qualified} from '../src/api/leaseCompletion/professionals.js';

const desk=()=>fixture({handlers:professionalActions,professionalAccess});
test('Q31-1 independent verifiers, office, role, warrant, district and language are checked',async()=>{
  const f=desk(),id=await f.start();
  const k=await f.act('reviewer',id,'credential',{...office,person:'lawyer'});
  await assert.rejects(f.act('reviewer',id,'countersign',{...k,confirm:true}),{status:404});
  await f.act('checker',id,'countersign',{...k,confirm:true});
  await assert.rejects(admit(f,id,'notary',{role:'notary'}),{code:'CHECK_CREDENTIAL'});
  await admit(f,id,'notary',{role:'notary',warrant:'Fictional warrant',district:'Elsewhere'});
  const db=f.inspect();
  assert.ok(qualified(db,'lawyer','lawyer',db.cases[0],db.rule.from));
  for (const person of ['lawyer','notary']) {
    assert.equal(qualified(db,person,'notary',db.cases[0],db.rule.from),false);
  }
});
test('Q31-2 suspension immediately revokes grants, preserves obligations and requires consent',async()=>{
  const f=desk(),id=await f.start();
  const {doc}=await fullAdvice(f,id);
  assert.equal((await f.act('lawyer',id,'download',doc)).content,'Private sample');
  const before=f.inspect().cases[0].tasks;
  await f.act('operations',id,'suspend',{person:'lawyer'});
  await assert.rejects(f.act('lawyer',id,'download',doc),{status:404});
  await assert.rejects(f.act('lawyer',id,'fileList'),{status:404});
  assert.equal(f.inspect().incidents.length,1);
  assert.deepEqual(f.inspect().cases[0].tasks,before);
  assert.equal((await f.act('owner',id,'view')).next,'Review in progress');
  await admit(f,id,'second');
  await assert.rejects(f.act('renter',id,'engage',{person:'second',version:1,until}),{status:404});
});
test('Q32-1 a conflict, refusal or missed deadline allows no full access or automatic transfer',async()=>{
  for (const decision of ['declined','conflict','timeout']) {
    const f=desk(),id=await f.start();
    const e=await requestAdvice(f,id,{until:'2027-02-04T00:00:00.000Z'});
    assert.deepEqual(Object.keys(await f.act('lawyer',id,'screen',e)),['client','propertyRef','parties']);
    if (decision==='timeout') {f.setTime('2027-02-05T00:00:00.000Z');}
    else {await f.act('lawyer',id,'screen',{...e,decision});}
    await assert.rejects(f.act('lawyer',id,'quote',{...e,...fee}),{status:404});
    await admit(f,id,'second');
    await f.act('renter',id,'engage',{person:'second',version:1,consent:true,until});
    for (const who of ['lawyer','second']) {await assert.rejects(f.act(who,id,'fileList'),{status:404});}
    assert.equal((await f.act('owner',id,'view')).next,'Review in progress');
  }
});
test('Q33-1 one signature, another payer and an expired quote cannot grant access',async()=>{
  const f=desk(),id=await f.start(),e=await requestAdvice(f,id);
  await f.act('lawyer',id,'screen',{...e,decision:'clear'});
  const q=await f.act('lawyer',id,'quote',{...e,...fee,expires:'2027-02-02T00:00:00.000Z'});
  const decision={...e,...q,confirm:true};
  await assert.rejects(f.act('payer',id,'acceptQuote',decision),{status:404});
  assert.equal((await f.act('renter',id,'acceptQuote',decision)).engaged,false);
  await assert.rejects(f.act('lawyer',id,'fileList'),{status:404});
  f.setTime('2027-02-03T00:00:00.000Z');
  await assert.rejects(f.act('lawyer',id,'acceptQuote',decision),{code:'QUOTE_EXPIRED'});
  const renewal=await f.act('lawyer',id,'quote',{...e,...fee});
  assert.notEqual(renewal.hash,q.hash);
  assert.equal((await f.act('lawyer',id,'acceptQuote',{...decision,...renewal})).engaged,false);
});
test('Q34-1 only a client-authorised amendment reaches negotiation and rejection is private',async()=>{
  const f=desk(),id=await f.start(),{e,doc,grant}=await fullAdvice(f,id);
  const note=await f.act('lawyer',id,'advise',{content:'Private legal feedback'});
  assert.ok((await f.act('renter',id,'read',{...note,version:1})).content);
  await assert.rejects(f.act('owner',id,'read',{...note,version:1}),{status:404});
  const change={...e,version:1,change:'Share water equally.'};
  await assert.rejects(f.act('renter',id,'releaseChange',{...change,confirm:false}),{status:404});
  assert.deepEqual(await f.act('owner',id,'proposals'),[]);
  const release=await f.act('renter',id,'releaseChange',{...change,confirm:true});
  const visible=await f.act('owner',id,'proposals');
  assert.equal(visible[0].change,change.change);
  assert.doesNotMatch(JSON.stringify([visible,f.inspect().audit]),/Private legal feedback|Private sample/);
  await f.act('owner',id,'respond',{...release,accept:false});
  assert.equal((await f.act('owner',id,'view')).bothApproved,false);
  await f.act('renter',id,'revoke',grant);
  await assert.rejects(f.act('lawyer',id,'preview',doc),{status:404});
  await f.act('renter',id,'advice',{choice:'closed'});
  await assert.rejects(f.act('lawyer',id,'fileList'),{status:404});
});
