import {ordinaryChecks,ordinaryScreens} from './test-lk-handover.mjs';
import {draftScreens,handoverScreens} from './test-private-draft.mjs';
import {commissionScreens,privateChecks,privateScreens,revisedOfferScreens,trialScreens} from './test-private-broker.mjs';
import {brokerBrowserFlags} from './lk-broker-config.mjs';
import {mediaScreens,placementScreens,mountPublicMedia} from './test-lk-media.mjs';
import {coordinationChecks,runCoordinationScreens} from './test-lk-coordination-app.mjs';
// Mounted by the disposable R5 onboarding suite after its ordinary cases.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {createEnquiriesRouter} from '../src/api/enquiries/router.js';
import {createAuthRecord,issueAuthSession,authenticateAccessToken} from '../src/api/auth/index.js';
import {initialLeaseAnswers} from '../src/utils/leaseDraft.js';
import {workspace} from '../tests/lease-completion-fixture.js';

export async function verifyLeaseApp({app,pool,q,one,a,b,free,origin,onboardingAt,denyExpired}) {
  const {tenantId}=a;
  // A fresh account outside the owner workspace, just as for an accepted offer.
  const now=Date.now();
  const future=(days=0)=>new Date(now+days*86400000).toISOString();
  const until=future(10);
  for (const name of ['20260920_02_create_platform_admins','20261023_01_create_public_signup_challenges','20261026_01_public_listing_preferences',
    '20261028_01_property_enquiries','20261028_02_property_viewings','20261028_03_property_applications','20261029_01_rental_offers_and_holds']) {
    await pool.request().batch(fs.readFileSync('migrations/'+name+'.sql','utf8'));
  }
  await pool.request().batch(fs.readFileSync('migrations/20261201_01_lk_live_checkout.sql','utf8'));
  await pool.request().batch(fs.readFileSync('migrations/20261205_03_customer_complimentary_access.sql','utf8'));
  await pool.request().batch(fs.readFileSync('scripts/lease-practice-schema.sql','utf8'));
  for (let i=0;i<2;i++) {
    await pool.request().batch(fs.readFileSync('migrations/20261227_01_lk_broker_coordination.sql','utf8'));
    await pool.request().batch(fs.readFileSync('migrations/20261228_01_lk_private_broker_tests.sql','utf8'));
    await pool.request().batch(fs.readFileSync('migrations/20261231_01_lk_home_appointments.sql','utf8'));
    await pool.request().batch(fs.readFileSync('migrations/20261231_02_lk_home_handovers.sql','utf8'));
  }
  const person=async(name,email=randomUUID()+'@example.invalid')=>{
    const authId=randomUUID();
    const {id}=await one(`INSERT app_users(name,email,role,user_type,auth_id)
      OUTPUT inserted.id VALUES(@name,@email,'authenticated','seeker',@authId)`,{name,email,authId});
    const record=await createAuthRecord({authId,appUserId:id,email,role:'authenticated',
      metadata:{global_email_verified:true},password:randomBytes(24).toString('hex')});
    const token=(await issueAuthSession(record)).accessToken;
    const {sessionId}=await authenticateAccessToken(token);
    await q(`INSERT public_signup_challenges(email_normalized,display_name,token_hash,sent_at,expires_at,consumed_at)
      VALUES(@email,@name,@hash,SYSUTCDATETIME(),DATEADD(day,1,SYSUTCDATETIME()),SYSUTCDATETIME())`,
    {name,email,hash:randomBytes(32).toString('hex')});
    return {id,email,token,sessionId};
  };
  const users={owner:a.owner,renter:await person('Sample tenant'),other:await person('Other person')};
  const renter=users.renter.id;
  const home=randomUUID();
  await q(`INSERT properties(id,tenant_id,name,address,country_code,propertytype,status,checklistitems)
    VALUES(@home,@tenantId,'Palm House','12 Example Road','LK','house','available','[]')`,{home,tenantId});
  const id=randomUUID();
  const args={id,tenantId,home,renter,email:users.renter.email,terms:'Test offer. Confirm the inventory before moving in.'};
  await q(`UPDATE app_users SET permanent_address='3 Example Lane' WHERE id=@renter;
    IF NOT EXISTS(SELECT 1 FROM public_listing_preferences WHERE property_id=@home)
      INSERT public_listing_preferences(tenant_id,property_id,country_code) VALUES(@tenantId,@home,'LK');
    UPDATE public_listing_preferences SET opted_out=0,country_code='LK' WHERE property_id=@home;
    INSERT property_enquiries(id,listing_public_id,tenant_id,property_id,seeker_id,seeker_name,seeker_email,
      country_code,listing_title,message,consent_version,request_id,payload_hash)
    SELECT @id,public_id,@tenantId,@home,@renter,'Sample tenant',@email,'LK','Palm House','Example enquiry',
      'property-enquiry-v1',NEWID(),REPLICATE('a',64) FROM public_listing_preferences WHERE property_id=@home;
    INSERT property_applications(enquiry_id,status,move_in_date,occupants,term_months,statement,consent_version,consent_at,version)
      VALUES(@id,'accepted',CAST(SYSUTCDATETIME() AS DATE),1,12,'Example application','rental-application-v1',SYSUTCDATETIME(),1);
    INSERT property_rental_offers(enquiry_id,tenant_id,property_id,application_version,status,version,currency,rent,deposit,
      fees,start_date,end_date,terms,offer_until,hold_until,accepted_at,consent_version)
      VALUES(@id,@tenantId,@home,1,'accepted',2,'LKR',75000,75000,0,CAST(SYSUTCDATETIME() AS DATE),
      DATEADD(year,1,CAST(SYSUTCDATETIME() AS DATE)),@terms,DATEADD(day,1,SYSUTCDATETIME()),
      DATEADD(day,10,SYSUTCDATETIME()),SYSUTCDATETIME(),'rental-offer-v1')`,args);
  const {id:templateId}=await one(`INSERT agreement_templates(tenant_id,name,content) OUTPUT inserted.id
    VALUES(@tenantId,'Practice home','Practice only')`,{tenantId});
  Object.assign(process.env,{NODE_ENV:'test',LK_BROKER_PRACTICE:'true',
    LK_BROKER_MEDIA_ENABLED:'true',LK_BROKER_COORDINATION_ENABLED:'true',LK_BROKER_SCHEMA_READY:'true',PROPERTY_VIEWINGS_ENABLED:'true',PROPERTY_APPLICATIONS_ENABLED:'true',LEASE_REHEARSAL_TENANT_ID:tenantId,LEASE_REHEARSAL_ENQUIRY_ID:id,
    PROPERTY_ENQUIRIES_ENABLED:'true',PROPERTY_RENTAL_OFFERS_ENABLED:'true',PROPERTY_RENTAL_OFFERS_SCHEMA_READY:'true',
    PUBLIC_LISTING_READ_ENABLED:'true',PUBLIC_LISTING_SHARED_RATE_LIMIT_READY:'true'});
  await mountPublicMedia(app);
  app.use('/api/property-enquiries',createEnquiriesRouter({allowedOrigin:origin}));
  app.use('/api/owner-enquiries',createEnquiriesRouter({owner:true,allowedOrigin:origin}));
  const call=async(who,path,body,headers={})=>{
    const prefix=who==='owner'?'owner-enquiries':'property-enquiries';
    const response=await fetch(origin+'/api/'+prefix+'/'+id+'/'+path,{
      method:body?'POST':'GET',headers:{Origin:origin,Authorization:'Bearer '+users[who].token,
        'Content-Type':'application/json',...(who==='owner'?{'x-tenant-id':tenantId}:{}),...headers},
      ...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,json:await response.json()};
  };
  const ok=async promise=>{
    const {status,json}=await promise;
    assert.equal(status,200,JSON.stringify(json).slice(0,190));
    return json.data;
  };
  const issued=await ok(call('owner','offer',{action:'agreement',requestId:randomUUID(),templateId,version:2}));
  const agreementId=issued.offer.agreementId;
  const params={tenantId,agreementId,id};
  const profile={practiceOnly:true,rule:{...workspace().rule,from:future(-1),until,duty:{...workspace().rule.duty,from:future(-1),until}},
    title:'ordinary',district:'Example',localSigners:true,inDistrict:true,servicesCleared:true,
    depositReference:'Synthetic deposit only',keys:true,checklist:true,testHandover:true};
  await q(`INSERT lease_practice_cases(tenant_id,agreement_id,enquiry_id,profile)
    VALUES(@tenantId,@agreementId,@id,@profile)`,{...params,profile:JSON.stringify(profile)});
  for (const alias of ['broker','relief','reviewer','checker','lawyer','finance','notary','operations','witnessA','witnessB']) {
    const p=await person('Sample '+alias);
    users[alias]=p;
    await q(`INSERT lease_practice_assignments(tenant_id,agreement_id,actor_id,session_id,alias,duty,expires_at)
      VALUES(@tenantId,@agreementId,@actor,@session,@alias,@duty,DATEADD(day,1,SYSUTCDATETIME()))`,
    {...params,alias,actor:p.id,session:p.sessionId,duty:alias.startsWith('witness')?'witness':alias});
  }
  const raw=(who,action,data={},extra={})=>call(who,['owner','renter','other'].includes(who)?'lease-review':'lease-office',
    {action,agreementId,data,...extra});
  const desk=(who,action,revision,data={})=>call(who,['owner','renter'].includes(who)?'broker-journey':'broker-office',
    action==='view'?{action}:{action,revision,data});
  assert.equal((await desk('other','view')).status,404);
  assert.equal((await desk('broker','view')).status,404);
  const invite={fee:50000,endAt:Date.now()+86400000,agree:true};
  const parallel=await Promise.all([desk('owner','invite',0,invite),desk('owner','invite',0,invite)]);
  assert.deepEqual(parallel.map(r=>r.status).sort(),[200,409]);
  assert.equal((await ok(desk('broker','acceptWork',1,{agree:true}))).task.phase,'advert');
  await ok(desk('broker','prepareAdvert',2,{rent:50000,channel:'web'}));
  assert.equal((await desk('broker','approveAdvert',3)).status,404);
  assert.equal((await raw('broker','review')).status,404);
  await ok(desk('owner','replace',3,invite));
  assert.equal((await desk('broker','view')).status,404);
  assert.equal((await ok(desk('relief','acceptWork',4,{agree:true}))).task.phase,'advert');
  const privateRow=await one('SELECT state,serial,sealed FROM lease_practice_cases WHERE agreement_id=@agreementId',{agreementId});
  assert.equal(privateRow.state,null);
  assert.equal(Number(privateRow.serial),0);
  assert.equal(Boolean(privateRow.sealed),false);
  const act=(...args)=>ok(raw(...args));
  const inbox=async who=>(await act(who,'notices')).items;
  const single=async who=>{
    const items=await inbox(who);
    assert.equal(items.length,1);
    assert.equal(items[0].email.delivery,'preview');
    assert.doesNotMatch(JSON.stringify(items[0].email),/Palm House|Example|Sample|lawyer|notary|LKR|fee|pause|@|https?:|[0-9]/i);
    return items[0];
  };
  const ledger=async()=>JSON.parse((await one('SELECT state FROM lease_practice_cases WHERE agreement_id=@agreementId',params)).state).cases[0].notices;
  const draft=async()=>ok(onboardingAt(agreementId,'/practice-draft'));
  const source=await draft();
  assert.equal(source.reviewEnquiry.toLowerCase(),id.toLowerCase());
  const answers={...initialLeaseAnswers(source),landlord:'Sample owner',landlordAddress:'1 Test Lane',capacity:'owner',
    paymentDueDay:'31',paymentMethods:'Cash',noticePeriod:'One month in writing.',utilities:'Tenant pays for water.',inventory:'Two chairs'};
  const save=(revision,values)=>ok(onboardingAt(agreementId,'/practice-draft',{revision,answers:values},a.owner,tenantId,'PUT'));
  const share=revision=>raw('owner','share',{revision,confirm:true});
  assert.equal((await raw('renter','review')).status,409);
  await save(0,answers);
  await denyExpired('sharing practice draft',async()=>{
    const {status,json}=await share(1);
    return {status,json:{error:json}};
  });
  users.free={...free.owner,tenantId:free.tenantId};
  users.staff=await person('Profile reviewer');
  users.visitor=await person('First browser applicant');
  users.visitorSi=await person('Second browser applicant');
  for (const side of ['owner','broker','renter','staff','visitor','visitorSi','free']) {
    users[side].identity=await one('SELECT auth_id AS id,email FROM dbo.app_users WHERE id=@id',{id:users[side].id});
  }
  const screens=await prepareLeaseScreens({app,origin,users,tenantId,id,agreementId});
  const coordination=await coordinationChecks({origin,id,tenantId,one,q,screens,
    users:{...users,applicant:await person('Sample tenant')}});
  await screens('share');
  await coordination('review');
  const ownerAlert=await single('owner');
  assert.equal(ownerAlert.version,1);
  assert.deepEqual(await inbox('renter'),[]);
  assert.equal((await raw('other','notices')).status,404);
  assert.equal((await raw('renter','notices',{recipient:'owner'})).status,404);
  assert.equal((await raw('renter','markNoticeRead',{id:ownerAlert.id})).status,404);
  assert.equal((await raw('owner','notices',{},{agreementId:b.agreementId})).status,404);
  const delivered=(await ledger()).length;
  assert.equal((await ok(share(1))).version,1);
  assert.equal((await ledger()).length,delivered);
  assert.equal((await single('owner')).id,ownerAlert.id);
  assert.equal((await ok(call('renter','offer'))).practice.shared,true);
  assert.equal((await raw('other','review')).status,404);
  assert.equal((await raw('renter','share')).status,404);
  assert.equal((await raw('owner','activate')).status,404);
  assert.equal((await raw('owner','review',{},{actorId:users.renter.id})).status,404);
  assert.equal((await raw('renter','review',{},{agreementId:b.agreementId})).status,404);
  assert.equal((await call('renter','lease-review',{agreementId,action:'review'},{'x-tenant-id':tenantId})).status,403);
  assert.equal((await call('owner','lease-review',{agreementId,action:'review'},{Origin:'https://invalid.invalid'})).status,403);
  const proof=async who=>{
    const {token,digest,version}=await act(who,'review');
    return {token,digest,version};
  };
  const previous=await proof('renter');
  await act('renter','approve',{...previous,confirm:true});
  const credit={kind:'booking',version:1,amount:1000000,currency:'LKR',payer:'renter',payee:'owner',confirmed:true,reference:'Example credit'};
  const posted=await act('finance','post',credit);
  assert.deepEqual(await act('finance','post',credit),posted);
  assert.equal((await draft()).confirmedCreditMinor,1000000);
  assert.equal(posted.due,14000000);
  await save(1,{...answers,inventory:'Three chairs'});
  assert.equal((await ok(call('renter','offer'))).practice.shared,false);
  await coordination('edited');
  assert.equal((await draft()).reviewShared,false);
  assert.deepEqual(await inbox('owner'),[]);
  assert.equal((await raw('owner','markNoticeRead',{id:ownerAlert.id})).status,404);
  assert.equal((await raw('owner','review')).status,409);
  assert.equal((await share(1)).status,409);
  for (const outcome of await Promise.all([ok(share(2)),ok(share(2))])) {assert.equal(outcome.version,2);}
  const fresh=await single('renter');
  assert.equal(fresh.version,2);
  assert.equal(fresh.read,false);
  assert.equal((await ledger()).filter(n=>n.version===2 && n.person==='renter' && n.task==='review').length,1);
  assert.equal((await raw('owner','markNoticeRead',{id:ownerAlert.id})).status,404);
  assert.equal((await raw('renter','approve',{...previous,confirm:true})).status,404);
  const renewed=await act('renter','review');
  assert.equal(renewed.approved,false);
  assert.equal(renewed.costs.due,14000000);
  assert.equal((await act('owner','costs')).credit,1000000);
  assert.equal((await raw('finance','post',{...credit,version:2})).status,409);
  assert.equal(renewed.package.annexes[0].content,'Three chairs');
  assert.deepEqual(renewed.changes,['annexes']);
  const privacy=async()=>{
    assert.equal((await one('SELECT COUNT(*) AS n FROM tenant_memberships WHERE app_user_id=@renter',{renter})).n,0);
    assert.equal((await one('SELECT status FROM agreements WHERE id=@agreementId',params)).status,'draft');
    assert.equal((await one('SELECT COUNT(*) AS n FROM tenancy_deposit_transactions WHERE agreement_id=@agreementId',params)).n,0);
  };
  await privacy();
  console.log('LEASE_APP_REVIEW_SQL=PASS existing_offer actual_sessions revision isolation no_membership no_provider');
  const version=2;
  const prior=await proof('renter');
  await act('renter','advice',{...prior,choice:'requested'});
  assert.deepEqual(await inbox('owner'),[]);
  assert.equal((await raw('renter','markNoticeRead',{id:fresh.id})).status,404);
  const ownerView=await act('owner','review');
  assert.doesNotMatch(JSON.stringify(ownerView),/privateReview|lawyers|requested/);
  assert.equal(ownerView.next,'Review in progress');
  const admit=async role=>{
    const check=await act('reviewer','credential',{role,person:role,district:'Example',language:'en',source:'Test registry',
      goodStanding:true,officeChecked:true,accessChecked:true,until,warrant:'Test warrant'});
    assert.equal((await raw('reviewer','countersign',{...check,confirm:true})).status,404);
    await act('checker','countersign',{...check,confirm:true});
  };
  assert.equal((await raw('reviewer','credential',{person:'finance',role:'lawyer'})).status,404);
  await admit('lawyer');
  await admit('notary');
  const client=await act('renter','review');
  assert.equal(client.lawyers[0].person,'lawyer');
  const request={person:'lawyer',consent:true,version};
  assert.equal((await raw('renter','engage',{...request,until})).status,409);
  const e=await act('renter','engage',{...request,until:client.lawyers[0].until});
  assert.equal((await raw('lawyer','fileList')).status,404);
  await single('lawyer');
  await act('lawyer','screen',{...e,decision:'clear'});
  const quote=await act('lawyer','quote',{...e,items:[{label:'Lease review',minor:120000}],scope:'review',
    target:future(0.75),expires:future(0.5),revisions:1,cancellation:'Discuss cancellation.',complaint:'Test office'});
  await act('lawyer','acceptQuote',{...e,...quote,confirm:true});
  await single('renter');
  assert.deepEqual(await inbox('owner'),[]);
  await screens('advice');
  await single('lawyer');
  assert.equal((await act('lawyer','fileList')).package.annexes[0].content,'Three chairs');
  const note=await act('lawyer','advise',{content:'Private rehearsal note'});
  assert.deepEqual(await inbox('lawyer'),[]);
  assert.deepEqual(await inbox('owner'),[]);
  assert.doesNotMatch(JSON.stringify(await single('renter')),/Private rehearsal note|Sample lawyer/);
  assert.equal((await act('renter','review')).notes[0].content,'Private rehearsal note');
  assert.equal((await raw('owner','download',{...note,version})).status,404);
  const audit=JSON.parse((await one('SELECT state FROM lease_practice_cases WHERE agreement_id=@agreementId',params)).state).audit;
  assert.equal(audit.at(-1).result,'denied');
  assert.doesNotMatch(JSON.stringify(audit),/Private rehearsal note|Sample lawyer/);
  await act('renter','advice',{...await proof('renter'),choice:'closed'});
  await act('renter','advice',{...await proof('renter'),choice:'requested'});
  await act('renter','engage',{...request,until:client.lawyers[0].until});
  const second=await act('renter','review');
  assert.equal(second.notes.length,0);
  assert.equal(second.previousNotes[0].content,'Private rehearsal note');
  assert.equal((await raw('renter','advice',{...await proof('renter'),choice:'closed'})).status,409);
  await single('lawyer');
  assert.deepEqual(await inbox('renter'),[]);
  await screens('new-advice');
  await q("UPDATE lease_practice_assignments SET revoked_at=SYSUTCDATETIME() WHERE alias='lawyer'");
  assert.equal((await raw('lawyer','fileList')).status,404);
  assert.doesNotMatch(JSON.stringify(await act('owner','review')),/Private rehearsal note|Sample lawyer/);
  for (const who of ['renter','owner']) {
    await act(who,'advice',{...await proof(who),choice:who==='renter'?'withdrawn':'declined'});
    await act(who,'approve',{...await proof(who),confirm:true});
    await act(who,'consentNotary',{version,person:'notary',confirm:true});
  }
  await coordination('agreed');
  assert.equal((await act('renter','review')).notaryChoice,'agreed');
  await single('operations');
  await act('operations','assign',{person:'notary'});
  await single('notary');
  assert.equal((await act('owner','review')).notaryChoice,'assigned');
  const instrument=await act('notary','instrument');
  await act('notary','authority',{home:instrument.home,title:'ordinary',owner:'owner',evidence:'Synthetic title',confirm:true});
  await single('finance');
  assert.equal((await act('finance','costs')).due,14000000);
  const d=await act('finance','assess',{version,basis:90000000,fixed:true,securityReviewed:true,copiesReviewed:true,
    instrumentDate:future(),payer:'renter'});
  await act('notary','confirm',{amount:d.amount,instrument:d.instrument,confirm:true});
  await single('renter');
  assert.deepEqual(await inbox('owner'),[]);
  const {caseId}=await act('finance','assessmentInfo');
  const receipt={caseId,version,amount:d.amount,currency:'LKR',payer:'renter',instrument:d.instrument,issuer:d.issuer,
    reference:'Synthetic receipt',evidence:'Synthetic evidence',kind:'official-duty'};
  assert.equal((await raw('finance','proof',{...receipt,kind:'subscription'})).status,409);
  const paid=await act('finance','proof',receipt);
  assert.deepEqual(await inbox('renter'),[]);
  await single('notary');
  assert.equal((await act('renter','review')).dutyProofReceived,true);
  await act('notary','stamp',{...paid,confirm:true});
  assert.equal((await act('owner','review')).costs.duty.status,'verified');
  console.log('LEASE_APP_PRIVACY_SQL=PASS conflict quote consent private_note revoke notary credit duty receipt');
  const witnesses=['witnessA','witnessB'];
  const time=new Date(Date.now()+1200).toISOString();
  await act('notary','appointment',{version,mode:'in-person',originals:true,time,witnesses,venue:'Practice meeting room'});
  await act('operations','assign',{person:'notary'});
  assert.equal((await act('owner','review')).appointment.time,time);
  await screens('booked');
  const dispute=await act('finance','exception',{state:'disputed',reference:'Test dispute'});
  for (const side of ['owner','renter']) {
    assert.deepEqual(await inbox(side),[]);
    assert.equal((await act(side,'review')).appointment,undefined);
  }
  await single('finance');
  await screens('disputed');
  await coordination('paused');
  await act('checker','resolve',{...dispute,confirmed:true,evidence:'Test clearance'});
  console.log('LEASE_FIXES_SQL=PASS credit_replay inventory new_engagement notary_retry appointment_hold accepted_offer');
  for (const side of ['owner','renter']) {
    assert.match((await single(side)).message,/Attend the appointment together/);
  }
  assert.equal((await raw('witnessA','notices')).status,404);
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(time)-Date.now()+25)));
  const here=['owner','renter','notary',...witnesses];
  await act('notary','attendance',{here,originals:true,evidence:'Test attendance'});
  const {digest,document}=instrument;
  for (const person of ['owner','renter']) {
    await act('notary','signature',{digest,person,mode:'paper',evidence:'Synthetic '+person});
    await coordination(person==='owner'?'first':'both');
    if (person==='owner') {
      assert.deepEqual(await inbox('owner'),[]);
      assert.match((await single('renter')).message,/Sign with the notary/);
      assert.equal((await act('owner','review')).signing,'signed');
      assert.equal((await act('renter','review')).signing,'attended');
    }
  }
  assert.equal((await onboardingAt(agreementId,'/practice-draft',{revision:2,answers},a.owner,tenantId,'PUT')).status,409);
  assert.equal((await draft()).reviewLocked,true);
  delete process.env.LEASE_REHEARSAL_ENQUIRY_ID;
  assert.equal((await onboardingAt(agreementId,'/practice-draft',{revision:2,answers},a.owner,tenantId,'PUT')).status,409);
  process.env.LEASE_REHEARSAL_ENQUIRY_ID=id;
  await act('notary','attest',{document,addition:'attestation',copy:'Synthetic copy',original:'Synthetic original'});
  await act('notary','filing',{digest,outcome:'clock',source:profile.rule.filingSource,due:future(4),calendar:profile.rule.calendar});
  const submit=(outcome,receipt)=>act('notary','filing',{digest,outcome,receipt,registry:'Fictional registry'});
  await submit('submitted','One');
  assert.deepEqual(await inbox('notary'),[]);
  await submit('rejected','Correction');
  await single('notary');
  assert.deepEqual(await inbox('owner'),[]);
  await screens('filing');
  assert.equal((await act('operations','activate')).active,false);
  await submit('submitted','Two');
  await submit('registered','Outcome');
  const race=await Promise.all([act('operations','activate'),act('operations','activate')]);
  assert.deepEqual(race.map(r=>r.replay).sort(),[false,true]);
  assert.deepEqual(await act('renter','copy'),await act('owner','copy'));
  const state=JSON.parse((await one('SELECT state FROM lease_practice_cases WHERE agreement_id=@agreementId',params)).state);
  assert.equal(state.occupancy.length,1);
  assert.equal(state.effects.length,1);
  assert.doesNotMatch(JSON.stringify(state.audit),/Private rehearsal note|Example credit|Sample tenant/);
  await q("UPDATE app_users SET permanent_address='Later address' WHERE id=@renter",{renter});
  const retained=await act('renter','copy');
  assert.match(retained.copy,/3 Example Lane/);
  assert.doesNotMatch(retained.copy,/Later address/);
  await screens('copy');
  for (const who of ['renter','owner','notary','operations']) {
    assert.deepEqual(await inbox(who),[]);
  }
  assert.equal((await raw('lawyer','notices')).status,404);
  const records=await ledger();
  assert.equal(new Set(records.map(n=>n.id)).size,records.length);
  assert.doesNotMatch(JSON.stringify(records.map(n=>n.email)),/Three chairs|Sample lawyer|Private rehearsal note|Example credit|75000|@/);
  console.log('LEASE_ALERT_SQL=PASS role_scope private_hold concurrent_replay stale_suppression capture_only professional_handoffs');
  await act('operations','pause');
  assert.equal((await act('operations','workList')).newStarts,false);
  assert.equal((await act('operations','decision')).live,false);
  await privacy();
  await q('UPDATE auth_sessions SET revoked_at=SYSUTCDATETIME() WHERE id=@session',{session:users.renter.sessionId});
  assert.equal((await raw('renter','copy')).status,401);
  assert.equal((await raw('renter','notices')).status,401);
  await privateChecks({origin,users,person,q,one,screens});
  // Start with separate, verified personal sessions. No profile, placement or lead is preloaded.
  const ordinary={...users,owner:{...users.owner,tenantId},broker:await person('Harbour Rentals'),visitor:await person('New applicant')};
  for(const side of ['broker','visitor']){
    ordinary[side].identity=await one('SELECT auth_id AS id,email FROM dbo.app_users WHERE id=@id',{id:ordinary[side].id});
  }
  const trialCases=await ordinaryChecks({app,origin,users:ordinary,q,one,screens:phase=>screens(phase,ordinary)});
  console.log('LEASE_APP_HANDOVER_SQL=PASS attestation freeze filing_return race retained_copies session_revoked no_real_activation');
  return trialCases;
}

async function prepareLeaseScreens({app,origin,users,tenantId,id,agreementId}) {
  const {build}=await import('vite');
  const {default:puppeteer}=await import('puppeteer');
  const entry=process.cwd()+'/lease-app-check.js';
  const source=`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {MemoryRouter,Routes,Route} from 'react-router-dom';
    import './src/index.css';
    import {AuthProvider} from './src/hooks/useAuth';
    import PropertyEnquiry from './src/pages/PropertyEnquiry.jsx';
    import OwnerEnquiries from './src/pages/OwnerEnquiries.jsx';
    import RentalJourney from './src/pages/RentalJourney.jsx';
    import Form from './src/pages/AgreementFormPage.jsx';
    import Offer from './src/components/properties/PropertyOffer.jsx';
    import {getPlatformClient} from './src/services/platformClient.js';
    import {requestMssqlApi} from './src/services/mssqlApiClient.js';
    import {requestSeekerEnquiries} from './src/services/seekerContextClient.js';
    const call=options=>requestSeekerEnquiries({getSession:()=>getPlatformClient().auth.getSession(),...options});
    const h=React.createElement;
    const form=h(MemoryRouter,{initialEntries:['/dashboard/agreements/'+${JSON.stringify(agreementId)}]},
      h(Routes,null,h(Route,{path:'/dashboard/agreements/:id',element:h(Form)})));
    const owner=location.search==='?inbox';
    const ownerCall=({path,method='GET',body})=>requestMssqlApi('/api/owner-enquiries'+path,{method,body});
    const offer=h(Offer,{owner,enquiry:{id:${JSON.stringify(id)},country:'LK',title:'Palm House'},call:owner?ownerCall:call});
    const principal=location.search==='?principal';
    const visitor=location.search==='?visitor'||location.search==='?visitorSi';
    const native=visitor||['?saman','?maya','?ravi'].includes(location.search) || principal || location.search==='?publisher' || location.search==='?applicant' || location.search==='?staff' || location.search==='?broker';
    if (window.renterSi||location.search==='?broker') {document.documentElement.lang='si';}
    const actualPage=h(MemoryRouter,{initialEntries:[visitor?window.testEnquiryPath:principal?'/dashboard/enquiries':'/rental-journey']},
      h(AuthProvider,null,h(visitor?PropertyEnquiry:principal?OwnerEnquiries:RentalJourney)));
    createRoot(document.querySelector('main')).render(native?actualPage:location.search==='?owner'?form:offer);
  `;
  const bundle=await build({configFile:false,publicDir:false,logLevel:'error',envFile:false,esbuild:{jsx:'automatic'},
    plugins:[{name:'lease-app',resolveId:s=>s===entry?s:null,load:s=>s===entry?source:null}],
    build:{write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true,format:'iife'}}}});
  app.get('/lease-app-test',(_req,res)=>res.send('<!doctype html><meta charset="utf-8"><main></main>'));
  app.get('/favicon.ico',(_req,res)=>res.sendStatus(204));
  return (phase,actors=users)=>checkLeaseScreens({phase,puppeteer,bundle,origin,users:actors,tenantId});
}

async function checkLeaseScreens({phase,puppeteer,bundle,origin,users,tenantId}) {
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const errors=[];
  const open=async(who,width,listing,language)=>{
    const identity=({inbox:'owner',principal:['ordinaryKeys','homePlacement'].includes(phase)?'free':'owner',applicant:phase==='ordinaryKeys'?'visitor':'renter',publisher:'broker'})[who]||who;
    const context=await browser.createBrowserContext();
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('response',res=>{if(res.status()>=400){errors.push('HTTP '+res.status()+' '+new URL(res.url()).pathname.split('/').at(-1));}});
    await page.setRequestInterception(true);
    page.on('request',req=>{
      if(new URL(req.url()).origin!==origin){void req.abort();return;}
      if(['renter','broker','applicant','staff','visitor','visitorSi'].includes(who) && req.headers()['x-tenant-id']){errors.push('Unexpected organization header');}
      void req.continue();
    });
    await page.setViewport({width,height:900});
    await page.goto(origin+'/lease-app-test?'+who);
    await page.evaluate(({token,tenant,user,brokerFlags,listing})=>{
      if(listing){window.testEnquiryPath=listing;}
      window._env_={...brokerFlags,...(listing?{VITE_PROPERTY_ENQUIRIES_UI_ENABLED:'true'}:{}),VITE_API_ENDPOINT:window.location.origin,VITE_USE_MSSQL_API:'true'};
      localStorage.setItem('khrental.local.session',JSON.stringify({access_token:token,user}));
      if(tenant){localStorage.setItem('khrental.activeTenantId',tenant);}
    },{listing,brokerFlags:brokerBrowserFlags(process.env),token:users[identity].token,user:users[identity].identity,tenant:identity==='owner'?tenantId:identity==='free'?users.free.tenantId:null});
    if(language==='si'||(phase==='ordinaryKeys'&&who==='applicant')){await page.evaluate(()=>{window.renterSi=true;});}
    for(const file of bundle.output){
      if(file.fileName.endsWith('.css')){await page.addStyleTag({content:file.source});}
    }
    await page.addScriptTag({content:bundle.output.find(file=>file.isEntry).code});
    return page;
  };
  const wait=async(page,phrase)=>{
    try {await page.waitForFunction(text=>document.body.innerText.includes(text),{},phrase);}
    catch {throw new Error('Missing practice action '+phrase+' '+JSON.stringify(errors).slice(0,180));}
  };
  const click=async(page,phrase)=>{
    await wait(page,phrase);
    const element=await page.evaluateHandle(text=>[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===text),phrase);
    await element.asElement().focus();
    await page.keyboard.press('Enter');
  };
  const capture=async(page,name)=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if (process.env.LEASE_SCREEN_DIR) {
      const path=process.env.LEASE_SCREEN_DIR+'/'+name+'.png';
      if (name.startsWith('alert-')) {await (await page.$('.practice-entry')).screenshot({path});}
      else {await page.screenshot({path,fullPage:true});}
    }
  };
  const turn=async(page,viewer,actor,label)=>{
    await wait(page,label);
    assert.equal(await page.$eval('.case-heading strong',el=>el.innerText),viewer+' view');
    assert.equal(await page.$eval('.lease-turn',el=>el.dataset.actor),actor);
    assert.equal(await page.$eval('.lease-turn strong',el=>el.innerText),label);
  };
  try {
    if (phase==='approveBroker') {
      const renter=await open('applicant',360);
      const task='[data-stage=brokerConsent]';
      await renter.waitForSelector(task+' [data-broker-choice]',{visible:true});
      assert.match(await renter.$eval(task,e=>e.innerText),/Sample Broker/);
      assert.ok(await renter.$(task+' [data-task=keepOwner]'));
      await renter.click(task+' [data-task=allowBroker]');
      await renter.waitForSelector(task+' form button[type=submit]');
      await renter.click(task+' form button[type=submit]');
      await renter.waitForSelector('[data-stage=invitation]',{visible:true});
      assert.deepEqual(errors,[]);
      return;
    }
    if (phase==='ordinaryKeys') {await ordinaryScreens(open,errors);return;}
    if (phase==='homePlacement') {await placementScreens(open,errors);return;}
    if (phase==='media') {await mediaScreens(open,errors);return;}
    if (phase==='profile') {
      const staff=await open('staff',360);
      const panel='[data-broker-review] ';
      await staff.waitForSelector(panel+'[data-group=pending]');
      await staff.click(panel+'[data-group=pending]');
      await staff.waitForSelector(panel+'[data-decision=approve]');
      await staff.focus(panel+'[data-decision=approve]');await staff.keyboard.press('Enter');
      await staff.waitForSelector(panel+'input[name=identity]');
      assert.equal(await staff.$eval(panel+'form',form=>form.checkValidity()),false);
      await staff.click(panel+'input[name=identity]');
      await staff.click(panel+'input[name=district]');
      assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await staff.click(panel+'button[type=submit]');
      await wait(staff,'Decision saved.');
      assert.deepEqual(errors,[]);
      console.log('LK_REVIEW_BROWSER=PASS verified_global_admin private_queue mobile_confirmation');
      return;
    }
    if (phase==='trial-simple'||phase==='trial-notary') {
      await trialScreens(phase.slice('trial-'.length),open,errors);return;
    }
    if (phase==='commission') {await commissionScreens(open,wait,click,errors);return;}
    if (phase==='private') {await privateScreens(open,wait,click,errors);return;}
    if (phase==='handover-simple'||phase==='handover-notary') {
      await handoverScreens(phase.slice('handover-'.length),open,wait,click,errors);return;
    }
    if (phase==='draft-simple'||phase==='draft-notary') {
      await draftScreens(phase.slice('draft-'.length),open,wait,click,errors);return;
    }
    if (phase==='revised-simple'||phase==='revised-notary') {
      await revisedOfferScreens(phase.slice('revised-'.length),open,wait,click,errors);return;
    }
    if (phase==='coordination') {await runCoordinationScreens(open,errors);return;}
    if (phase==='new-advice' || phase==='booked' || phase==='disputed') {
      const page=await open('renter',320);
      await click(page,'Review my practice lease');
      if (phase==='new-advice') {
        await turn(page,'Renter','neutral','Waiting for your lawyer');
        await wait(page,'Earlier private notes');
        assert.doesNotMatch(await page.$eval('main',e=>e.innerText),/Finish my private review|Private rehearsal note/);
      } else if (phase==='booked') {
        await turn(page,'Renter','neutral','Owner and renter');
        await wait(page,'Sri Lanka time');
        await wait(page,'Practice meeting room');
      } else {
        await turn(page,'Renter','neutral','Waiting for the finance team');
        assert.doesNotMatch(await page.$eval('main',e=>e.innerText),/Attend the appointment|Practice meeting room/);
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]);
      return;
    }
    if (phase==='filing') {
      const owner=await open('owner',390);
      await turn(owner,'Owner','neutral','Waiting for the notary');
      await wait(owner,'The filing was returned');
      await capture(owner,'app-filing');
      assert.deepEqual(errors,[]);
      return;
    }
    if (phase==='copy') {
      const owner=await open('owner',1180);
      await wait(owner,'Open my copy');
      await turn(owner,'Owner','owner','Complete');
      assert.doesNotMatch(await owner.$eval('main',el=>el.innerText),/Save draft|Back to the draft|Private rehearsal note/);
      await owner.click('.required summary');
      await capture(owner,'app-complete');
      await click(owner,'Open my copy');
      await wait(owner,'Practice copy · Version 2');
      assert.match(await owner.$eval('.case-review > article',el=>el.innerText),/Three chairs/);
      assert.deepEqual(errors,[]);
      console.log('LEASE_APP_COPY_SQL=PASS sealed_read_only current_inventory');
      return;
    }
    if (phase==='advice') {
      const client=await open('renter',390);
      await click(client,'Review my practice lease');
      await wait(client,'Accept this practice quote');
      await wait(client,'First rent and deposit · LKR 140,000');
      await turn(client,'Renter','renter','Your turn');
      await capture(client,'app-quote');
      await click(client,'Accept this practice quote');
      await wait(client,'Share this version with my lawyer');
      await capture(client,'app-lawyer');
      await click(client,'Share this version with my lawyer');
      await wait(client,'Stop sharing my lease');
      await turn(client,'Renter','neutral','Waiting for your lawyer');
      await capture(client,'app-shared');
      assert.deepEqual(errors,[]);
      console.log('LEASE_APP_ADVICE_SQL=PASS private_quote separate_release mobile');
      return;
    }
    const owner=await open('owner',1180);
    await wait(owner,'Share for practice review');
    await capture(owner,'app-draft');
    await click(owner,'Share for practice review');
    await wait(owner,'Continue on my own');
    await turn(owner,'Owner','owner','Your turn');
    await capture(owner,'app-owner');
    const renter=await open('renter',320);
    await wait(renter,'New alert');
    await wait(renter,'Offer accepted');
    await wait(renter,'Reservation ends');
    assert.doesNotMatch(await renter.$eval('main',e=>e.innerText),/Accept before|If accepted/);
    await renter.click('.practice-entry summary');
    await wait(renter,'Offers & agreements');
    await capture(renter,'alert-renter');
    await click(renter,'Mark as read');
    await renter.waitForFunction(()=>!document.body.innerText.includes('Mark as read'));
    const reopened=await open('renter',390);
    await wait(reopened,'Your turn · Version 1');
    assert.doesNotMatch(await reopened.$eval('.practice-entry',el=>el.innerText),/Mark as read|New alert/);
    await reopened.close();
    await renter.bringToFront();
    await click(renter,'Review my practice lease');
    await wait(renter,'Continue on my own');
    await turn(renter,'Renter','renter','Your turn');
    await capture(renter,'app-renter');
    await click(renter,'Ask for a review');
    await wait(renter,'Withdraw my request');
    const holder=await open('owner',390);
    // Returning owners see the current handoff without sharing a second time.
    await turn(holder,'Owner','neutral','Review in progress');
    assert.doesNotMatch(await holder.$eval('.case-review',el=>el.innerText),/Withdraw my request|Private rehearsal note/);
    await capture(holder,'app-held');
    await renter.bringToFront();
    await click(renter,'Withdraw my request');
    await click(renter,'Approve version 1');
    await wait(renter,'You approved');
    await turn(renter,'Renter','owner','Waiting for the owner');
    await capture(renter,'app-approved');
    const inbox=await open('inbox',390);
    await wait(inbox,'New alert');
    await wait(inbox,'The renter approved this version.');
    await inbox.click('.practice-entry summary');
    await wait(inbox,'Enquiries');
    await capture(inbox,'alert-owner');
    await holder.bringToFront();
    await click(holder,'Check for updates');
    await turn(holder,'Owner','owner','Your turn');
    await wait(holder,'The renter approved this version.');
    await capture(holder,'app-next-owner');
    await click(holder,'Back to the draft');
    await click(holder,'Return to review');
    await turn(holder,'Owner','owner','Your turn');
    console.log('LEASE_ALERT_BROWSER_SQL=PASS personal_offer owner_enquiries email_preview read_on_reopen');
    console.log('LEASE_TURN_SQL=PASS saved_revision returning_owner actor_labels private_pause paired_handoff');
    assert.deepEqual(errors,[]);
    console.log('LEASE_APP_BROWSER_SQL=PASS owner_screen tenant_offer independent_sessions private_hold keyboard approval 320 390 desktop');
  } finally {await browser.close();}
}
