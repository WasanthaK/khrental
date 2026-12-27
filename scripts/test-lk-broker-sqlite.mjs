// Fast disposable integration. Runs the practice queries with SQLite syntax for
// dates, locking and OUTPUT. The separate app SQL Server test checks T-SQL and races.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {brokerCommand} from '../src/api/enquiries/brokerPractice.js';

const clock=Date.parse('2026-12-25T04:30:00Z');
const invite={agree:true,endAt:clock+86400000,fee:50000};
function dbCase(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const e={id:randomUUID(),tenant_id:randomUUID(),property_id:'unit2',seeker_id:'renter',country_code:'LK'};
  const env={NODE_ENV:'test',LK_BROKER_PRACTICE:'true',LEASE_REHEARSAL_TENANT_ID:e.tenant_id,LEASE_REHEARSAL_ENQUIRY_ID:e.id};
  db.function('SYSUTCDATETIME',()=>new Date(clock).toISOString());
  db.exec(`
    CREATE TABLE app_users(id PRIMARY KEY,name,auth_id,status);
    CREATE TABLE auth_users(id PRIMARY KEY,auth_id,app_user_id);
    CREATE TABLE auth_sessions(id PRIMARY KEY,auth_user_id,expires_at,revoked_at);
    CREATE TABLE tenants(id PRIMARY KEY,status);
    CREATE TABLE properties(id,tenant_id,country_code,propertytype,name,address);
    CREATE TABLE property_units(id,propertyid,tenant_id,unitnumber);
    CREATE TABLE tenant_memberships(tenant_id,app_user_id,role,status);
    CREATE TABLE tenancy_lifecycle_events(tenant_id,agreement_id,actor_user_id,event_type);
    CREATE TABLE property_rental_offers(enquiry_id,tenant_id,property_id,application_version,unit_id,rent,deposit,
      fees,start_date,end_date,terms,offer_until,hold_until,status,currency,agreement_id);
    CREATE TABLE agreements(id,tenant_id,propertyid,unitid,renteeid,terms,rentamount,depositamount,startdate,enddate,status);
    CREATE TABLE rental_offer_agreement_links(agreement_id,enquiry_id,unit_id,application_version,accepted_version,
      rent,deposit,start_date,end_date);
    CREATE TABLE lease_practice_cases(tenant_id,agreement_id,enquiry_id,state,profile,serial,sealed,broker_journey);
    CREATE TABLE lease_practice_assignments(tenant_id,agreement_id,actor_id,session_id,alias,duty,expires_at,revoked_at);`);
  const insert=(table,...values)=>db.prepare('INSERT INTO '+table+' VALUES ('+values.map(()=>'?').join(',')+')').run(...values);
  const tenant=e.tenant_id;
  const expiry='2027-01-31T00:00:00Z';
  insert('tenants',tenant,'active');
  insert('properties','unit2',tenant,'LK','house','Lake Road','Fictional');
  insert('tenant_memberships',tenant,'owner','admin','active');
  insert('tenancy_lifecycle_events',tenant,'agreement','owner','lease_rehearsal_started');
  insert('property_rental_offers',e.id,tenant,'unit2',1,null,50000,100000,0,'2027-01-01','2027-12-31',
    'example',expiry,expiry,'agreement','LKR','agreement');
  insert('agreements','agreement',tenant,'unit2',null,'renter',JSON.stringify({
    rentalOfferEnquiry:e.id,rentalOfferVersion:2,feesAmount:0,additionalTerms:'example'}),
    50000,100000,'2027-01-01','2027-12-31','draft');
  insert('rental_offer_agreement_links','agreement',e.id,null,1,2,50000,100000,'2027-01-01','2027-12-31');
  insert('lease_practice_cases',tenant,'agreement',e.id,null,'{"practiceOnly":true}',0,0,null);
  for (const who of ['owner','renter','broker','reviewer','relief','other']) {
    insert('app_users',who,who,who,'active');insert('auth_users',who,who,who);
    insert('auth_sessions','session-'+who,who,expiry,null);
    if (['broker','reviewer','relief'].includes(who)) {
      insert('lease_practice_assignments',tenant,'agreement',who,'session-'+who,who,who,expiry,null);
    }
  }
  const q=async(sql,input)=>{
    let s=sql.replaceAll('dbo.','').replace(/ WITH\([A-Z,]+\)/g,'').replace(/CAST\((a\.\w+) AS DATE\)/g,'date($1)');
    if (s.includes('OUTPUT INSERTED.agreement_id')) {
      s=s.replace('OUTPUT INSERTED.agreement_id','')+' RETURNING agreement_id';
    }
    return db.prepare(s).all(input);
  };
  async function transact(work) {
    db.exec('SAVEPOINT operation');
    try {const result=await work(q,e);db.exec('RELEASE operation');return result;}
    catch (error) {db.exec('ROLLBACK TO operation; RELEASE operation');throw error;}
  }
  const store={withPracticeAssignment:(_a,_id,fn)=>transact(fn),withEnquiry:(_a,_id,_owner,fn)=>transact(fn)};
  const call=async(who,action='view',revision,data={},options={})=>{
    const result=await brokerCommand({id:e.id,env,store,owner:who==='owner',professional:!['owner','renter'].includes(who),
      actor:{actorId:who,sessionId:'session-'+who},body:action==='view'?{action}:{action,revision,data},...options});
    return result.task;
  };
  const row=()=>db.prepare('SELECT * FROM lease_practice_cases').get();
  return {call,db,row,env};
}
test('SQLite · scoped sessions and stale retries persist one copy without touching the underlying agreement',async t=>{
  const {call,row,db}=dbCase(t);
  await assert.rejects(call('other'),{status:404});
  await assert.rejects(call('broker'),{status:404});
  await call('owner','invite',0,invite);
  await assert.rejects(call('owner','invite',0,invite),{status:409});
  await assert.rejects(call('broker','view',0,{}, {actor:{actorId:'broker',sessionId:'session-other'}}),{status:404});
  await call('broker','acceptWork',1,{agree:true});
  await call('broker','prepareAdvert',2,{rent:50000,channel:'web'});
  const saved=row();
  await assert.rejects(call('broker','approveAdvert',3),{status:404});
  assert.deepEqual(saved,row());
  await call('owner','replace',3,invite);
  await assert.rejects(call('broker'),{status:404});
  await call('relief','acceptWork',4,{agree:true});
  assert.equal((await call('owner')).lead,'relief');
  assert.equal(row().state,null);assert.equal(row().serial,0);
  assert.equal(db.prepare('SELECT status FROM agreements').get().status,'draft');
});
test('SQLite · tenant, session, region, expiry and marker gates fail closed',async t=>{
  const {call,env,db}=dbCase(t);
  for (const setting of [{NODE_ENV:'production'},{LK_BROKER_PRACTICE:'false'},
    {LEASE_REHEARSAL_TENANT_ID:randomUUID()},{LEASE_REHEARSAL_ENQUIRY_ID:randomUUID()}]) {
    await assert.rejects(call('owner','view',0,{}, {env:{...env,...setting}}),{status:404});
  }
  await call('owner','invite',0,invite);
  for (const sql of ["UPDATE properties SET country_code='BN'","UPDATE tenants SET status='inactive'",
    "UPDATE tenant_memberships SET status='inactive'","UPDATE property_rental_offers SET hold_until='2020-01-01'",
    "UPDATE auth_sessions SET revoked_at='expired'","UPDATE lease_practice_assignments SET revoked_at='expired'",
    "UPDATE tenancy_lifecycle_events SET event_type='ordinary'","UPDATE lease_practice_cases SET profile='{}'",
    "UPDATE rental_offer_agreement_links SET rent=30000","UPDATE app_users SET status='inactive' WHERE id='owner'"]) {
    db.exec('SAVEPOINT change');db.exec(sql);
    await assert.rejects(call('broker'),{status:404});
    db.exec('ROLLBACK TO change; RELEASE change');
  }
  assert.equal((await call('broker')).phase,'invitation');
});
test('SQLite · assignment cannot be rebound under the same alias',async t=>{
  const {call,db}=dbCase(t);
  await call('owner','invite',0,invite);
  db.exec("UPDATE lease_practice_assignments SET actor_id='other',session_id='session-other' WHERE duty='broker'");
  await assert.rejects(call('other'),{status:404});
});
test('SQLite · invitation through signatures, copy correction, both credits and both key confirmations',async t=>{
  const {call,row}=dbCase(t);
  let revision=0;
  for (const [who,action,data] of [
    ['owner','invite',invite],['broker','acceptWork',{agree:true}],['broker','prepareAdvert',{rent:50000,channel:'web'}],
    ['owner','approveAdvert'],['broker','publish'],['broker','inviteApplicant',{consent:true}],
    ['renter','apply',{consent:true}],['broker','recommend'],['owner','issue',{until:clock+86400000}],
    ['renter','acceptOffer'],['broker','prepareDraft',{route:'notary',limit:null}],['owner','shareDraft'],
    ['renter','approveDraft'],['broker','scheduleSigning',{at:clock+3600000}],
    ['owner','sign',{version:1,confirm:true}],['renter','sign',{version:1,confirm:true}],
    ['owner','returnCopy'],['reviewer','missingPage'],['owner','returnCopy'],['reviewer','acceptCopy'],
    ['renter','provideSlips'],['owner','checkDeposit'],['owner','checkRent'],['owner','giveKeys'],
    ['renter','confirmKeys'],['owner','confirmKeys']
  ]) {
    await call(who,action,revision++,data);
    assert.equal((await call('owner')).revision,revision);
  }
  assert.equal((await call('broker')).feeStatus,'due');
  assert.equal((await call('owner')).trialAvailable,true);
  assert.equal(JSON.parse(row().broker_journey).state.fees.length,1);
});
