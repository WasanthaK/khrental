import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {controlPractice} from '../src/api/enquiries/privateBrokerTest.js';

export async function privateChecks({origin,users,person,q,one,screens}) {
  const prefix=randomUUID();
  for (const name of ['saman','maya','ravi']) {
    const user=await person(name+' Test',prefix+'+'+name+'@example.invalid');
    user.identity=await one('SELECT auth_id AS id,email FROM dbo.app_users WHERE id=@id',{id:user.id});
    users[name]=user;
  }
  const desk=async(who,body,expected=200)=>{
    const response=await fetch(origin+'/api/property-enquiries/broker-desk',{method:body?'POST':'GET',
      headers:{Origin:origin,Authorization:'Bearer '+users[who].token,'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(response.status,expected,who+' broker desk');
    return (await response.json()).data;
  };
  const application=await desk('saman',{displayName:'Saman Quixo Test',district:'Colombo',consent:true});
  const ref=application.privateTest.reference;
  assert.match(ref,/^[a-f0-9]{16}$/);
  assert.equal(application.profile.status,'pending');
  const control=mode=>controlPractice(q,mode,ref,'123456');
  await assert.rejects(controlPractice(q,'approve','0000000000000000','1'));
  await control('approve');await control('approve');
  const people={owner:'maya',broker:'saman',renter:'ravi'};
  const act=(route,version,mode='act')=>({action:'privateTest',route,version,mode});
  for (const [role,who] of Object.entries(people)) {
    const {privateTest}=await desk(who);
    assert.equal(privateTest.role,role);
    assert.ok(!JSON.stringify(privateTest).includes(prefix));
  }
  assert.equal((await desk('other')).privateTest,undefined);
  await desk('other',act('simple',1),404);
  await desk('saman',act('simple',1),404);
  await desk('maya',{...act('simple',1),actor:'maya'},400);
  await screens('private');
  await desk('maya',act('simple',1),409);
  let {privateTest:view}=await desk('maya');
  assert.equal(view.routes.simple.group.history.length,5);
  for (const route of ['simple','notary']) {
    for (let i=0;view.routes[route].group.next&&i<30;i++) {
      const who=people[view.routes[route].group.next.actor];
      view=(await desk(who,act(route,view.version))).privateTest;
    }
    const result=view.routes[route].group;
    assert.equal(result.next,null);
    assert.equal(result.commissionDue,true);
    assert.deepEqual(result.confirmed,['renter','owner']);
    assert.equal(result.copyAccepted,route==='notary');
  }
  assert.equal((await desk('saman')).profile.status,'pending');
  const id=users.saman.id;
  assert.equal((await one('SELECT COUNT(*) AS n FROM dbo.lk_broker_reviews WHERE broker_id=@id',{id})).n,0);
  await q("UPDATE dbo.app_users SET status='inactive' WHERE id=@id",{id:users.ravi.id});
  assert.equal((await desk('maya')).privateTest,undefined);
  await q("UPDATE dbo.app_users SET status='active' WHERE id=@id",{id:users.ravi.id});
  await q('UPDATE dbo.lk_private_broker_tests SET approved_at=DATEADD(day,-8,SYSUTCDATETIME()),expires_at=DATEADD(day,-1,SYSUTCDATETIME()) WHERE broker_id=@id',{id});
  assert.equal((await desk('maya')).privateTest,undefined);
  await desk('ravi',act('simple',view.version),404);
  await q('UPDATE dbo.lk_private_broker_tests SET approved_at=SYSUTCDATETIME(),expires_at=DATEADD(day,7,SYSUTCDATETIME()) WHERE broker_id=@id',{id});
  assert.equal((await desk('maya')).privateTest.role,'owner');
  await control('stop');
  assert.equal((await desk('maya')).privateTest,undefined);
  await desk('ravi',act('simple',view.version),404);
  await assert.rejects(control('approve'));
  console.log('PRIVATE_BROKER_TEST=PASS isolated_sql three_sessions two_routes wrong_actor stale_version revoked unchanged_public_status');
}

export async function privateScreens(open,wait,click,errors) {
  const owner=await open('maya',320);
  await wait(owner,'Your turn');
  await click(owner,'Do my practice step');
  await wait(owner,'Waiting for');
  const broker=await open('saman',390);
  await wait(broker,'Accept the appointment');
  await click(broker,'Do my practice step');
  await wait(broker,'Prepare the agreed advert');
  await click(broker,'Do my practice step');
  await wait(broker,'Confirm posting');
  await click(broker,'Do my practice step');
  await wait(broker,'Ask Saman for a viewing');
  const link=await broker.$eval('[data-private-practice] a',el=>el.hash);
  assert.equal(link,'#practice-group-simple');
  const renter=await open('ravi',360);
  await wait(renter,'Your turn');
  assert.equal(await renter.$eval('[data-private-practice] a',el=>el.hash),link);
  await renter.click('[data-private-practice] a');
  await wait(renter,'Saman · Colombo house for rent');
  await renter.waitForSelector('[data-private-practice] button.lk-primary:enabled');
  await click(renter,'Send practice enquiry');
  await wait(renter,'Ravi asked to see the house.');
  await wait(renter,'Waiting for');
  assert.equal(await renter.$('[data-private-practice] .lk-primary'),null);
  await click(renter,'Watch a separate example');
  await click(renter,'Run all remaining example steps');
  await wait(renter,'Both confirmed key handover');
  await renter.select('[data-private-practice] select','notary');
  await click(renter,'Run all remaining example steps');
  await wait(renter,'The corrected paper copy was accepted.');
  await click(renter,'Back to my group');
  await wait(renter,'Agree and invite Saman');
  await renter.select('[data-private-practice] select','simple');
  await wait(renter,'Arrange a visit');
  for (const page of [owner,broker,renter]) {
    assert.equal(await page.$eval('[data-private-practice]',el=>el.scrollWidth<=el.clientWidth+1),true);
  }
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_BROKER_BROWSER=PASS independent_contexts owner_invite broker_accept private_advert renter_enquiry renter_waits playback_separate mobile');
}
