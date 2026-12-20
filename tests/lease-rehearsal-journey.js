import assert from 'node:assert/strict';
import {admit,assessment,attendees,fee,meeting,requestAdvice,sign,until} from './lease-completion-fixture.js';

// One case throughout, using only commands. No direct changes to stored data.
export async function rehearseHome(f) {
  const id=await f.start();
  const act=(who,action,data)=>f.act(who,id,action,data);
  const original=await f.link(id);
  await f.approve(id);
  await act('owner','advice',{choice:'declined'});
  const first=await requestAdvice(f,id);
  await act('lawyer','screen',{...first,decision:'conflict'});
  await assert.rejects(act('lawyer','fileList'),{status:404});
  await admit(f,id,'second');
  const next=await act('renter','engage',{version:1,person:'second',consent:true,until});
  await act('second','screen',{...next,decision:'clear'});
  const quote=await act('second','quote',{...fee,...next});
  for (const person of ['second','renter']) {await act(person,'acceptQuote',{...next,...quote,confirm:true});}
  await act('renter','release',{...next,confirm:true,version:1,files:[],until});
  const note=await act('second','advise',{content:'Private suggestion for the client.'});
  await assert.rejects(act('owner','read',{version:1,...note}),{status:404});
  const change=await act('renter','releaseChange',{...next,confirm:true,version:1,change:'Record the meter reading at handover.'});
  const revision=await act('owner','respond',{...change,accept:true});
  assert.equal(revision.version,2);
  await assert.rejects(act('owner','approve',{...original,confirm:true}),{status:404});
  await assert.rejects(act('second','fileList'),{status:404});
  await act('renter','advice',{choice:'closed'});
  const view=await act('owner','view');
  assert.equal(view.approved,false);
  assert.match(view.package.body,/meter reading/);
  assert.doesNotMatch(JSON.stringify(view),/Private suggestion/);
  await f.approve(id);
  await admit(f,id,'notary',{role:'notary',warrant:'Sample warrant'});
  for (const person of ['owner','renter']) {
    await act(person,'consentNotary',{version:revision.version,person:'notary',confirm:true});
  }
  await act('operations','assign',{person:'notary'});
  await act('notary','authority',{confirm:true,owner:'owner',home:'palm',title:'ordinary',evidence:'Example title'});
  const version=revision.version;
  const credit=await act('finance','post',{kind:'booking',version,amount:1000000,currency:'LKR',
    payer:'renter',payee:'owner',confirmed:true,reference:'Fictional advance'});
  assert.equal(credit.due,14000000);
  const duty=await act('finance','assess',{...assessment,version});
  await act('notary','confirm',{instrument:view.digest,confirm:true,amount:duty.amount});
  const receipt={caseId:id,version,instrument:view.digest,kind:'official-duty',payer:'renter',currency:'LKR',
    amount:duty.amount,issuer:duty.issuer,reference:'Model receipt',evidence:'Model evidence'};
  await assert.rejects(act('finance','proof',{...receipt,kind:'subscription'}),{code:'CHECK_OFFICIAL_PROOF'});
  const proof=await act('finance','proof',receipt);
  await act('notary','stamp',{...proof,confirm:true});
  await act('notary','appointment',{...meeting,version});
  assert.ok((await act('notary','attendance',{here:attendees.slice(0,-1),originals:true})).reschedule);
  await act('notary','appointment',{...meeting,version});
  const signed=await sign(f,id);
  await act('notary','attest',signed);
  const clock={digest:view.digest,source:'Example instruction',due:'2027-02-03T00:00:00.000Z',calendar:'Example calendar'};
  await act('notary','filing',{...clock,outcome:'clock'});
  const file=(outcome,reference)=>act('notary','filing',{digest:view.digest,outcome,receipt:reference,registry:'Example registry'});
  await file('submitted','First');
  await file('rejected','Return');
  assert.equal((await act('operations','activate')).active,false);
  await file('submitted','Replacement');
  assert.equal((await file('registered','Outcome')).originalDue,clock.due);
  assert.deepEqual(await act('operations','activate'),{active:true,replay:false});
  assert.deepEqual(await act('renter','copy'),await act('owner','copy'));
  assert.equal((await act('operations','decision')).status,'hold');
  return id;
}
