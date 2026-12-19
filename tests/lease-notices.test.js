import assert from 'node:assert/strict';
import test from 'node:test';
import {leaseNotices} from '../src/api/leaseCompletion/notices.js';
import {fee,fixture,now,requestAdvice,until} from './lease-completion-fixture.js';
import {professionalActions,professionalAccess} from '../src/api/leaseCompletion/professionals.js';

function rehearsal(f) {
  const db=f.inspect(),c=db.cases[0];
  const run=(who,action,data={},at=now)=>leaseNotices(db,c,who,action,data,at);
  const list=(who,at)=>run(who,'notices',{},at).items;
  run('owner','share');
  return {db,c,run,list};
}

test('only the recipient can see or acknowledge a prompt, repeated sharing preserves read state',async()=>{
  const f=fixture();
  await f.start();
  const {c,run,list}=rehearsal(f);
  const [alert]=list('renter');
  assert.equal(alert.read,false);
  assert.deepEqual(list('owner'),[]);
  assert.deepEqual(list('other'),[]);
  const data={id:alert.id};
  assert.throws(()=>run('owner','markNoticeRead',data),{status:404});
  run('renter','markNoticeRead',data);
  run('owner','share');
  run('renter','markNoticeRead',data,'2027-02-02T00:00:00.000Z');
  assert.equal(c.notices.length,1);
  assert.equal(c.notices[0].readAt,now);
  assert.deepEqual(list('renter'),[{...alert,read:true}]);
  assert.equal(alert.email.delivery,'preview');
  assert.match(alert.email.text,/Offers & agreements/);
  assert.doesNotMatch(JSON.stringify(alert.email),/Palm|tenant|75000|Example|lawyer|@|https?:/i);
});

test('the owner approving first leaves the renter on the same review task',async()=>{
  const f=fixture(),id=await f.start();
  const {c}=rehearsal(f);
  await f.act('owner',id,'approve',{...await f.link(id),confirm:true});
  f.seed(db=>{db.cases[0].notices=c.notices;});
  const reviewed=rehearsal(f);
  assert.deepEqual(reviewed.list('owner'),[]);
  assert.equal(reviewed.c.notices.length,1);
  assert.match(reviewed.list('renter')[0].message,/owner approved/);
});

test('a paused, expired, ineligible or completed case offers no stale alert',async()=>{
  const f=fixture();
  await f.start();
  for (const change of [
    db=>{db.starts=false;},db=>{db.practiceOnly=false;},db=>{db.homes[0].owner='other';},
    db=>{db.people.find(p=>p.id==='renter').active=false;},db=>{db.cases[0].status='active';}
  ]) {
    const {db,list,run}=rehearsal(f);
    const [{id}]=list('renter');
    assert.deepEqual(list('renter',until),[]);
    change(db);
    assert.deepEqual(list('renter'),[]);
    assert.throws(()=>run('renter','markNoticeRead',{id}),{status:404});
  }
});

test('a private quote only prompts its client and expires without exposing the amount',async()=>{
  const f=fixture({handlers:professionalActions,professionalAccess}),id=await f.start();
  const engagement=await requestAdvice(f,id);
  await f.act('lawyer',id,'screen',{...engagement,decision:'clear'});
  const expires='2027-02-15T00:00:00.000Z';
  await f.act('lawyer',id,'quote',{...engagement,...fee,expires});
  const {list,run}=rehearsal(f);
  assert.deepEqual(list('owner'),[]);
  assert.deepEqual(list('lawyer'),[]);
  const [quote]=list('renter');
  assert.match(quote.message,/fee/);
  assert.doesNotMatch(JSON.stringify(quote.email),/fee|120000|lawyer|quote/i);
  assert.deepEqual(list('renter',expires),[]);
  assert.throws(()=>run('renter','markNoticeRead',{id:quote.id},expires),{status:404});
});
