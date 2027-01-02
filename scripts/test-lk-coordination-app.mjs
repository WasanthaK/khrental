import {mediaFixtures} from './test-lk-media.mjs';
import {publicAdvert} from '../src/api/enquiries/brokerMedia.js';
import process from 'node:process';
// One real HTTP service, one disposable SQL database and independent sign-ins.
// The fixture grants one Global Admin account. Review actions go through the application.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function coordinationChecks({origin,id,users,tenantId,one,q,screens}) {
  const base=who=>origin+'/api/'+(who==='owner'?'owner-enquiries':'property-enquiries');
  const request=async(who,body,path='/'+id+'/coordination',extra={})=>{
    const response=await fetch(base(who)+path,{method:body?'POST':'GET',
      headers:{Origin:origin,Authorization:'Bearer '+users[who].token,
        ...(who==='owner'?{'x-tenant-id':tenantId}:{}),'Content-Type':'application/json',...extra},
      ...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,json:await response.json()};
  };
  const ok=async pending=>{
    const {status,json}=await pending;
    assert.equal(status,200,'Coordination status '+status+' '+String(json.code||'unknown'));
    return json.data;
  };
  const read=async who=>(await ok(request(who))).view;
  const command=async(who,action,data={},revision)=>
    request(who,{action,revision:revision??(await read(who)).revision,data});
  const desk='/broker-desk';
  assert.equal((await request('other')).status,404);
  assert.equal((await request('owner',undefined,'/'+randomUUID()+'/coordination')).status,404);
  assert.equal((await request('owner',{action:'invite'},undefined,{Origin:'https://invalid.invalid'})).status,403);
  assert.equal((await request('broker',undefined,desk,{'x-tenant-id':tenantId})).status,403);
  const reviews='/broker-reviews';
  const list=status=>reviews+'?status='+status+'&offset=0';
  const queue=async status=>(await ok(request('staff',undefined,list(status)))).items;
  const decide=(item,action)=>({id:item.id,revision:item.revision,action,identityChecked:action==='approve',districtChecked:action==='approve'});
  const save=body=>request('staff',body,reviews);
  for (const who of ['other','staff','reviewer','broker']) {
    assert.equal((await request(who,undefined,list('pending'))).status,404);
  }
  const admin={staff:users.staff.id};
  await q('INSERT dbo.platform_admins(app_user_id) VALUES(@staff)',admin);
  assert.equal((await request('staff',undefined,list('pending'),{'x-tenant-id':tenantId})).status,403);
  const self={displayName:'Review Staff',district:'Colombo',consent:true};
  await ok(request('staff',self,desk));
  assert.deepEqual(await queue('pending'),[]);
  const selfId=await one('SELECT public_id AS id FROM dbo.lk_broker_profiles WHERE actor_id=@staff',admin);
  assert.equal((await save(decide({...selfId,revision:'self'},'approve'))).status,404);
  for (const [role,displayName] of [['broker','Sample Broker'],['relief','Second Broker']]) {
    const registration={displayName,district:'Colombo',consent:true};
    assert.equal((await request(role,{...registration,review_status:'approved'},desk)).status,400);
    for (let n=0;n<2;n++) {
      const card=await ok(request(role,registration,desk));
      assert.equal(card.profile.status,'pending');
      assert.deepEqual(card.items,[]);
    }
    assert.equal((await read('owner')).directory.some(p=>p.name===displayName),false);
    const [item]=await queue('pending');
    assert.equal(item.name,displayName);
    assert.equal(item.verified,true);
    const approval=decide(item,'approve');
    assert.equal((await request(role,approval,reviews)).status,404);
    assert.equal((await request('staff',approval,reviews,{Origin:'https://invalid.invalid'})).status,403);
    assert.equal((await save({...approval,identityChecked:false})).status,400);
    assert.equal((await save({...approval,districtChecked:false})).status,400);
    assert.equal((await save({...approval,reviewer:users.staff.id})).status,400);
    if (role==='broker') {
      await ok(save(decide(item,'return')));
      assert.equal((await ok(request(role,undefined,desk))).profile.status,'rejected');
      await ok(request(role,registration,desk));
      assert.equal((await save(approval)).status,409);
      await screens('profile');
    } else {
      await q("UPDATE dbo.platform_admins SET status='inactive' WHERE app_user_id=@staff",admin);
      assert.equal((await save(approval)).status,404);
      await q("UPDATE dbo.platform_admins SET status='active' WHERE app_user_id=@staff",admin);
      assert.deepEqual((await Promise.all([save(approval),save(approval)])).map(r=>r.status).sort(),[200,409]);
    }
    assert.equal((await ok(request(role,undefined,desk))).profile.status,'approved');
  }
  const owner=await read('owner');
  assert.equal(owner.directory.length,2);
  const terms={broker:owner.directory.find(p=>p.name==='Sample Broker').id,start:null,end:Date.now()+86400000,fee:75000,agree:true};
  const retry=()=>command('owner','invite',terms,owner.revision);
  assert.deepEqual((await Promise.all([retry(),retry()])).map(r=>r.status).sort(),[200,409]);
  assert.equal((await request('broker')).status,404);
  assert.equal((await read('renter')).phase,'brokerConsent');
  await screens('approveBroker');
  assert.equal((await read('broker')).phase,'invitation');
  assert.equal((await read('broker')).rent,undefined);
  assert.equal((await request('relief')).status,404);
  await mediaFixtures({q,tenantId,screens});
  const billingState=()=>q(`SELECT stripe_subscription_id,subscription_status,quantity,inventory_json,comp_type,updated_at,
    (SELECT COUNT(*) FROM dbo.management_billing_commands WHERE tenant_id=@tenantId) AS commands
    FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId`,{tenantId});
  const billingBefore=await billingState();
  assert.equal(billingBefore[0].stripe_subscription_id,null);
  await placements({request,ok,q,tenantId,terms,users});
  // Use a new organization, the normal property API and real signed-in browser sessions.
  const free=users.free;
  const freeBilling=async()=>one(`SELECT
    (SELECT COUNT(*) FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId) accounts,
    (SELECT COUNT(*) FROM dbo.management_billing_commands WHERE tenant_id=@tenantId) commands`,{tenantId:free.tenantId});
  assert.deepEqual(await freeBilling(),{accounts:0,commands:0});
  const created=await fetch(origin+'/api/platform/query',{method:'POST',headers:{
    Origin:origin,Authorization:'Bearer '+free.token,'x-tenant-id':free.tenantId,'Content-Type':'application/json'},
    body:JSON.stringify({table:'properties',action:'insert',payload:{name:'Hill cottage',address:'Never disclose',
      country_code:'LK',propertytype:'house',status:'inactive',checklistitems:[],rentalvalues:{rent:48000,listingCategory:'residential'}}})});
  assert.equal(created.status,200,'New owner must be able to save a private property');
  const {id:fresh}=await one("SELECT id FROM dbo.properties WHERE tenant_id=@tenantId AND status='inactive'",{tenantId:free.tenantId});
  assert.ok(fresh);
  await screens('homePlacement');
  const browserRows=await q(`SELECT e.id FROM dbo.property_enquiries e JOIN dbo.lk_broker_cases c ON c.enquiry_id=e.id
    WHERE e.tenant_id=@tenantId AND e.property_id=@fresh AND e.consent_version='owner-broker-v1'
    AND JSON_VALUE(c.details,'$.status')='revoked'`,{tenantId:free.tenantId,fresh});
  assert.deepEqual(await freeBilling(),{accounts:0,commands:0});
  console.log('LK_FREE_APPOINTMENT=PASS fresh_owner private_insert no_subscription no_comp no_billing_commands');
  assert.equal(browserRows.length,2);
  assert.deepEqual(await billingState(),billingBefore,'Placement and publication must leave management billing unchanged');
  await q('UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE tenant_id=@tenantId AND property_id=@fresh',{tenantId:free.tenantId,fresh});
  await screens('coordination');
  await testEarlyStages({tenantId,users,q,one,request,ok,terms});
  assert.equal((await read('owner')).phase,'checkDraft');
  const prior=(await read('broker')).revision;
  await ok(command('owner','replace',{...terms,broker:owner.directory.find(p=>p.name==='Second Broker').id,fee:40000}));
  assert.equal((await read('owner')).broker,'Second Broker');
  assert.equal((await command('broker','prepare',{checklist:'ready'},prior)).status,404);
  assert.equal((await request('broker')).status,404);
  assert.deepEqual((await ok(request('broker',undefined,desk))).items,[]);
  const decision=await read('renter');
  assert.equal(decision.broker,'Second Broker');
  assert.equal(decision.lead,'owner');
  assert.equal((await request('relief')).status,404);
  assert.equal((await command('relief','acceptWork',{agree:true},decision.revision)).status,404);
  await ok(command('renter','allowBroker'));
  assert.equal((await command('renter','keepOwner',{},decision.revision)).status,409);
  await ok(command('relief','acceptWork',{agree:true}));
  assert.equal((await command('relief','sign')).status,404);
  assert.equal((await command('relief','issue')).status,404);
  assert.equal((await read('renter')).fee,undefined);
  const current=(await queue('approved')).find(r=>r.name==='Second Broker');
  await ok(save(decide(current,'pause')));
  assert.equal((await request('relief')).status,404);
  assert.equal((await read('renter')).lead,'owner');
  assert.equal((await read('owner')).directory.some(r=>r.name==='Second Broker'),false);
  const [paused]=await queue('paused');
  await ok(save(decide(paused,'approve')));
  assert.equal((await request('relief')).status,404);
  const renewed=(await read('owner')).directory.find(r=>r.name==='Second Broker');
  assert.notEqual(renewed.id,current.id);
  assert.equal((await command('owner','invite',{...terms,broker:current.id})).status,404);
  await ok(command('owner','invite',{...terms,broker:renewed.id,fee:40000}));
  await ok(command('renter','allowBroker'));
  assert.equal((await read('relief')).phase,'invitation');
  await ok(command('relief','acceptWork',{agree:true}));
  const old=(await read('relief')).revision;
  const audit=await one('SELECT COUNT(*) AS n FROM dbo.lk_broker_reviews WHERE reviewer=@staff AND previous_status<>new_status',admin);
  assert.equal(audit.n,5);
  console.log('LK_REVIEW_SQL=PASS admin_revocation self_denied corrections concurrent_review suspension fresh_appointment');
  const h=await one("SELECT COUNT(*) AS n FROM dbo.lk_broker_history WHERE enquiry_id=@id AND event_kind='invite'",{id});
  assert.equal(h.n,2);
  console.log('LK_BROKER_SQL=PASS profile_review retry_scope approval assignment replacement stale_screen separation');
  return async stage=>{
    if (stage==='review') {
      assert.equal((await command('relief','prepare',{checklist:'ready'},old)).status,409);
      assert.equal((await read('relief')).phase,'review');
    } else if (stage==='edited') {
      assert.equal((await read('owner')).phase,'prepare');
    } else if (stage==='agreed') {
      assert.equal((await read('relief')).phase,'signing');
      await ok(command('relief','schedule',{at:Date.now()+3600000,place:'notary'}));
      for (const who of ['owner','renter','relief']) {
        assert.equal((await read(who)).meetingPlace,'notary');
      }
      assert.equal((await read('renter')).meeting,(await read('owner')).meeting);
    } else if (stage==='paused') {
      assert.equal((await read('relief')).phase,'paused');
      assert.equal((await read('renter')).meetingPlace,undefined);
      assert.equal((await command('relief','schedule',{at:Date.now()+1800000})).status,404);
    } else if (stage==='first') {
      const active=await read('relief');
      assert.equal(active.turn,'renter');
      assert.doesNotMatch(JSON.stringify(active),/Three chairs|Private rehearsal note|Synthetic|Sample tenant|@|evidence/i);
      await ok(command('relief','remind'));
      assert.equal((await read('renter')).reminder,true);
      assert.equal((await command('relief','remind')).status,404);
    } else if (stage==='both') {
      assert.equal((await request('relief')).status,404);
      assert.equal((await read('owner')).phase,'handover');
      assert.deepEqual((await read('owner')).actions,[]);
      assert.deepEqual((await ok(request('relief',undefined,desk))).items,[]);
      console.log('LK_BROKER_SIGNING_SQL=PASS edit_resets review_hold restricted_reminder signing_handoff no_broker_access');
    }
  };
}

export async function runCoordinationScreens(open,errors) {
  const stage=async(page,phase)=>{
    const css='.lk-flow[data-stage="'+phase+'"]';
    try {await page.waitForSelector(css,{visible:true});}
    catch {throw new Error('Missing coordination stage '+phase+' '+JSON.stringify(errors).slice(0,200));}
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  };
  const click=async(page,action,choice)=>{
    await page.bringToFront();
    const selector='[data-task="'+action+'"]';
    await page.waitForSelector(selector,{visible:true});
    await page.focus(selector);await page.keyboard.press('Enter');
    await page.waitForSelector('form.lk-form');
    if (choice) {await page.select('form.lk-form select',choice);}
    if (action==='acceptWork') {await page.click('form.lk-form input[name=agree]');}
    await page.click('form.lk-form button[type=submit]');
    await page.waitForSelector('form.lk-form',{hidden:true});
  };
  const owner=await open('principal',1180);
  await stage(owner,'invitation');
  assert.match(await owner.$eval('[data-stage=invitation] [role=status]',e=>e.innerText),/Waiting for the broker[\s\S]*Sample Broker needs to accept the appointment/);
  assert.match(await owner.$eval('h1',e=>e.innerText),/Property enquiries/);
  const broker=await open('broker',360);
  await stage(broker,'invitation');
  assert.equal(await broker.$('[data-broker-review]'),null);
  assert.match(await broker.$eval('h1',e=>e.innerText),/Offers & agreements/);
  assert.equal(await broker.$eval('html',e=>e.lang),'si');
  await click(broker,'acceptWork');await stage(broker,'prepare');
  await owner.bringToFront();await owner.click('[data-stage=invitation] [data-refresh]');await stage(owner,'prepare');
  await click(owner,'ask');
  await owner.waitForSelector('[data-stage=prepare] [data-history]');
  assert.match(await owner.$eval('[data-stage=prepare] [data-history]',e=>e.textContent),/Update requested/);
  await broker.bringToFront();await broker.click('[data-refresh]');
  await click(broker,'update','waiting');
  await click(broker,'prepare','ready');await stage(broker,'checkDraft');
  await owner.bringToFront();await owner.click('[data-stage=prepare] [data-refresh]');await stage(owner,'checkDraft');
  const link=await owner.$eval('[data-stage=checkDraft] a.lk-draft',el=>el.pathname);
  assert.match(link,/^\/dashboard\/agreements\/[0-9a-f-]{36}$/i);
  assert.equal(link.toLowerCase(),(await owner.$eval('a[href^="/dashboard/agreements/"]:not(.lk-draft)',e=>e.pathname)).toLowerCase());
  assert.equal(await owner.$('[data-stage=checkDraft] button.lk-primary'),null);
  assert.equal(await broker.$('[data-stage] a.lk-draft'),null);
  const renter=await open('applicant',320);
  await stage(renter,'checkDraft');
  assert.match(await renter.$eval('[data-stage=checkDraft] [role=status]',e=>e.innerText),/Waiting for the owner[\s\S]*No action needed from you/);
  assert.equal(await renter.$('[data-stage] a.lk-draft'),null);
  assert.equal(await renter.$('[data-task="replace"]'),null);
  assert.doesNotMatch(await renter.$eval('[data-stage=checkDraft]',e=>e.innerText),/fee|Bank account|@/i);
  assert.deepEqual(errors,[]);
  console.log('LK_BROKER_BROWSER=PASS real_sessions inbox English Sinhala keyboard owner_1180 broker_360 renter_320');
}

// A second enquiry starts without an application, offer or lease.
async function placements({request,ok,q,tenantId,terms,users}){
  const home=randomUUID(),kit='/media-kit';
  const read=who=>ok(request(who,undefined,kit));
  await q(`INSERT dbo.properties(id,tenant_id,name,address,country_code,propertytype,status,checklistitems,rentalvalues)
    VALUES(@home,@tenantId,'Private name','Never disclose','LK','house','inactive','[]','{"rent":48000}');
    IF NOT EXISTS(SELECT 1 FROM dbo.public_listing_preferences WHERE property_id=@home)
      INSERT dbo.public_listing_preferences(tenant_id,property_id,country_code) VALUES(@tenantId,@home,'LK');
    UPDATE dbo.public_listing_preferences SET opted_out=1,public_headline='Lake house',location_label='Colombo' WHERE property_id=@home;`,{home,tenantId});
  const [{listing}]=await q('SELECT public_id AS listing FROM dbo.public_listing_preferences WHERE property_id=@home',{home});
  const route='/placement/'+listing;
  const target=()=>ok(request('renter',undefined,route));
  const appoint={action:'appoint',property:home,broker:terms.broker,fee:48000,agree:true,days:30};
  const first=await read('owner');
  assert.ok(first.placements.homes.some(r=>r.id.toLowerCase()===home&&r.private));
  assert.equal((await request('owner',{...appoint,property:randomUUID()},kit)).status,404);
  assert.equal((await request('owner',{...appoint,agree:false},kit)).status,400);
  const result=await ok(request('owner',appoint,kit));
  const [row]=result.placements.items;
  assert.equal(row.status,'invited');
  assert.equal((await request('owner',appoint,kit)).status,409);
  const action=({id,revision},action)=>({action,id,revision});
  assert.equal((await request('owner',action(row,'publishHome'),kit)).status,409);
  assert.deepEqual((await read('relief')).placements.items,[]);
  const broker=await read('broker');
  assert.doesNotMatch(JSON.stringify(broker.placements),/Private name|Never disclose|@|tenant_id/);
  const [offer]=broker.placements.items;
  const proposal={...action(offer,'acceptHome'),headline:'Lake house near town',locationLabel:'Colombo'};
  assert.equal((await request('broker',{...proposal,headline:'<img>'},kit)).status,400);
  for(const fields of [{headline:'Home for rent'},{locationLabel:''},{locationLabel:'Sri Lanka'},
    {headline:'Home  for rent'},{locationLabel:'Sri   Lanka'},{headline:'-'},{locationLabel:'-'},
    {headline:'කුලියට නිවසක්'},{locationLabel:'ශ්‍රී ලංකාව'},{locationLabel:'இலங்கை'},
    {locationLabel:'contact@example.invalid'},{headline:'Call 000 000 0000'}]){
    assert.equal((await request('broker',{...proposal,...fields},kit)).status,400);
  }
  const accepted=await ok(request('broker',proposal,kit));
  assert.equal(accepted.placements.items[0].status,'accepted');
  assert.deepEqual(await target(),{});
  assert.equal((await q('SELECT opted_out FROM dbo.public_listing_preferences WHERE property_id=@home',{home}))[0].opted_out,true);
  const current=(await read('owner')).placements.items[0];
  assert.equal(current.title,'Lake house near town');
  assert.equal((await q('SELECT public_headline FROM dbo.public_listing_preferences WHERE property_id=@home',{home}))[0].public_headline,'Lake house');
  assert.equal((await request('owner',action(row,'publishHome'),kit)).status,409);
  const published=await ok(request('owner',action(current,'publishHome'),kit));
  const live=published.placements.items[0];
  assert.equal(live.status,'published');
  const ad=published.kits.find(k=>k.assigned);
  assert.ok(ad&&ad.status==='ready');
  assert.equal((await publicAdvert(q,process.env,ad.code)).home.monthlyRent,48000);
  assert.equal((await publicAdvert(q,process.env,ad.code)).home.title,'Lake house near town');
  assert.deepEqual(await target(),{id:live.id,name:'Sample Broker'});
  const submit=(who,body)=>request(who,body,'');
  const message={listingId:listing,country:'LK',consent:true,message:'When can I visit?',requestId:randomUUID()};
  assert.equal((await submit('renter',message)).status,409);
  assert.equal((await submit('renter',{...message,placementId:randomUUID()})).status,409);
  const ids=[];
  for(const who of ['renter','other']){
    const body={...message,requestId:randomUUID(),placementId:live.id};
    const response=await submit(who,body);
    assert.equal(response.status,201,JSON.stringify(response.json));
    const id=response.json.data.id;
    ids.push(id);
    assert.equal((await ok(submit(who,body))).id,id);
    assert.equal((await submit(who,{...body,requestId:randomUUID()})).json.code,'ENQUIRY_ALREADY_OPEN');
    const path='/'+id+'/coordination';
    const task=(await ok(request('broker',undefined,path))).view;
    assert.equal(task.turn,'broker');
    assert.ok(task.actions.includes('viewing'));
    assert.equal((await ok(request('owner',undefined,path))).view.lead,'broker');
    assert.equal((await request('relief',undefined,path)).status,404);
  }
  const jobs=(await ok(request('broker',undefined,'/broker-desk'))).items;
  for(const id of ids){assert.ok(jobs.some(j=>j.id===id));}
  const booking={home,tenantId,id:ids[0]};
  await q(`INSERT dbo.property_rental_offers(enquiry_id,tenant_id,property_id,application_version,status,version,currency,rent,deposit,
    fees,start_date,end_date,terms,offer_until,hold_until,accepted_at,consent_version)
    VALUES(@id,@tenantId,@home,1,'accepted',1,'LKR',48000,48000,0,CAST(SYSUTCDATETIME() AS DATE),
      DATEADD(year,1,SYSUTCDATETIME()),'Sample lease',DATEADD(day,1,SYSUTCDATETIME()),DATEADD(day,3,SYSUTCDATETIME()),
      SYSUTCDATETIME(),'rental-offer-v1');
    INSERT dbo.property_rental_offer_events(enquiry_id,version,event_type,snapshot) VALUES(@id,1,'accept','{}')`,booking);
  assert.equal((await read('owner')).placements.items[0].status,'unavailable');
  assert.equal(await publicAdvert(q,process.env,ad.code),null);
  for(const status of ['expired','withdrawn','invalidated','offered']){
    await q(`UPDATE dbo.property_rental_offers SET status=@status,version=version+1,
      accepted_at=CASE WHEN @status='offered' THEN NULL ELSE accepted_at END WHERE enquiry_id=@id`,{...booking,status});
    assert.equal((await read('owner')).placements.items[0].status,'resume');
    assert.equal((await read('broker')).placements.items[0].status,'resume');
    assert.equal(await publicAdvert(q,process.env,ad.code),null);
    assert.deepEqual(await target(),{});
  }
  const resume=(await read('owner')).placements.items[0];
  assert.equal((await request('broker',action(resume,'resumeHome'),kit)).status,409);
  assert.equal((await request('owner',action(live,'resumeHome'),kit)).status,409);
  const renewed=await ok(request('owner',action(resume,'resumeHome'),kit));
  const newAd=renewed.kits.find(k=>k.assigned);
  assert.notEqual(newAd.code,ad.code);
  assert.equal(await publicAdvert(q,process.env,ad.code),null);
  assert.equal((await publicAdvert(q,process.env,newAd.code)).broker,'Sample Broker');
  assert.deepEqual(await target(),{id:live.id,name:'Sample Broker'});
  assert.equal((await request('owner',action(resume,'resumeHome'),kit)).status,409);
  await ok(request('owner',action(renewed.placements.items[0],'stopHome'),kit));
  assert.equal(await publicAdvert(q,process.env,ad.code),null);
  assert.deepEqual(await target(),{});
  for(const id of ids){assert.equal((await request('broker',undefined,'/'+id+'/coordination')).status,404);}
  assert.equal((await submit('renter',{...message,placementId:live.id})).json.code,'PLACEMENT_CHANGED');
  await q("UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE property_id=@home",{home});
  // Simulate an appointment left by a former administrator. The successor
  // may close it without receiving past case data or the power to publish it.
  const again=await ok(request('owner',appoint,kit));
  const old=again.placements.items[0];
  await q("UPDATE dbo.lk_broker_placements SET principal=@former WHERE id=@id",{former:users.free.id,id:old.id});
  const orphan=(await read('owner')).placements.items[0];
  assert.equal(orphan.status,'orphaned');
  assert.deepEqual(Object.keys(orphan).sort(),['id','name','revision','status']);
  assert.equal((await request('owner',action(orphan,'publishHome'),kit)).status,404);
  const ended=await ok(request('owner',action(orphan,'stopHome'),kit));
  assert.ok(ended.placements.homes.some(h=>h.id.toLowerCase()===home));
  console.log('LK_PAUSED_APPOINTMENT_SQL=PASS expiry withdrawal invalidation reissue new_link successor');
  console.log('LK_HOME_APPOINTMENT_SQL=PASS private accept publish consent two_enquiries retry revoke');
}

async function testEarlyStages({tenantId,users,q,one,request,ok,terms}) {
  const id=randomUUID(),home=randomUUID(),day=86400000;
  const future=n=>new Date(Date.now()+day*n).toISOString();
  await q(`INSERT dbo.properties(id,tenant_id,name,address,country_code,propertytype,status,checklistitems)
    VALUES(@home,@tenantId,'Sample rental','Example address','LK','house','available','[]');
    IF NOT EXISTS(SELECT 1 FROM dbo.public_listing_preferences WHERE property_id=@home)
      INSERT dbo.public_listing_preferences(tenant_id,property_id,country_code) VALUES(@tenantId,@home,'LK');
    UPDATE dbo.public_listing_preferences SET opted_out=0,country_code='LK' WHERE property_id=@home;
    INSERT dbo.property_enquiries(id,listing_public_id,tenant_id,property_id,seeker_id,seeker_name,seeker_email,
      country_code,listing_title,message,consent_version,request_id,payload_hash)
    SELECT @id,public_id,@tenantId,@home,@renter,'Sample tenant',@email,'LK','Sample rental','Private owner note',
      'property-enquiry-v1',NEWID(),REPLICATE('b',64) FROM dbo.public_listing_preferences WHERE property_id=@home`,
  {id,home,tenantId,renter:users.applicant.id,email:users.applicant.email});
  const api=(who,path,body)=>request(who==='renter'?'applicant':who,body,'/'+id+'/'+path);
  const current=async who=>(await ok(api(who,'coordination'))).view;
  const act=async(who,action,data={})=>(await ok(api(who,'coordination',{action,data,revision:(await current(who)).revision}))).view;
  const kits=(who,body)=>request(who,body,'/media-kit');
  await q(`UPDATE dbo.properties SET rentalvalues='{"rent":50000,"bankName":"Private bank"}' WHERE id=@home;
    UPDATE dbo.public_listing_preferences SET public_headline='Sample home',location_label='Colombo' WHERE property_id=@home`,{home});
  const {homes}=await ok(kits('owner'));
  const listing=homes.find(h=>h.title==='Sample home').id;
  const send={action:'handover',listing,broker:terms.broker,days:30};
  assert.equal((await kits('other')).status,404);
  assert.equal((await kits('broker',send)).status,400);
  assert.equal((await kits('owner',{...send,photo:'private'})).status,400);
  await ok(kits('owner',send));
  assert.equal((await kits('owner',send)).status,409);
  const invite=(await ok(kits('broker'))).kits.find(k=>k.home?.id===listing);
  assert.equal(invite.status,'invited');
  const readAd=code=>publicAdvert(q,process.env,code);
  assert.equal(await readAd(invite.code),null);
  assert.equal((await kits('relief',{action:'accept',code:invite.code})).status,404);
  await ok(kits('broker',{action:'accept',code:invite.code}));
  const published=await readAd(invite.code);
  assert.equal(published.home.monthlyRent,50000);
  assert.doesNotMatch(JSON.stringify(published),/Private|Example address|@|tenant_id|seeker/i);
  await q(`UPDATE dbo.properties SET rentalvalues='{"rent":52000}' WHERE id=@home`,{home});
  assert.equal((await readAd(invite.code)).home.monthlyRent,52000);
  await q('UPDATE dbo.public_listing_preferences SET opted_out=1 WHERE property_id=@home',{home});
  assert.equal(await readAd(invite.code),null);
  await q('UPDATE dbo.public_listing_preferences SET opted_out=0 WHERE property_id=@home',{home});
  await ok(kits('owner',{action:'stop',code:invite.code}));
  assert.equal(await readAd(invite.code),null);
  const renew=(await ok(kits('owner',send))).kits.find(k=>k.home?.id===listing);
  await ok(kits('broker',{action:'accept',code:renew.code}));
  await act('owner','invite',terms);
  await act('renter','allowBroker');
  await act('broker','acceptWork',{agree:true});
  const kit=(await ok(kits('broker'))).kits.find(k=>k.home?.id===listing);
  assert.equal(kit.status,'ready');
  assert.notEqual(kit.code,invite.code);
  assert.equal(kit.code,renew.code);
  assert.equal((await readAd(kit.code)).broker,'Sample Broker');
  const proposal={action:'propose',version:0,requestId:randomUUID(),startsAt:future(1),endsAt:future(1.04),instructions:'Example entrance'};
  await act('broker','viewing',proposal);
  assert.equal((await current('renter')).turn,'renter');
  await ok(api('renter','viewing',{action:'accept',version:1,requestId:randomUUID()}));
  const booked=await current('broker');
  assert.equal(booked.viewing.status,'confirmed');
  assert.equal(booked.viewing.instructions,null);
  const complete={action:'complete',version:2,requestId:randomUUID()};
  assert.equal((await api('broker','coordination',{action:'viewing',revision:booked.revision,data:complete})).status,409);
  await q('UPDATE dbo.property_viewings SET starts_at=DATEADD(hour,-3,SYSUTCDATETIME()),ends_at=DATEADD(hour,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id});
  await act('broker','viewing',complete);
  assert.equal((await current('renter')).phase,'apply');
  await ok(api('renter','application',{action:'submit',version:0,requestId:randomUUID(),moveInDate:future(7).slice(0,10),
    occupants:2,termMonths:12,statement:'Private applicant statement',consent:true}));
  const pending=await current('broker');
  assert.equal(pending.phase,'recommend');
  assert.doesNotMatch(JSON.stringify(pending),/Private|applicant statement|@|Example entrance/);
  await act('broker','recommend',{result:'proceed'});
  assert.equal((await current('owner')).turn,'owner');
  await ok(api('owner','application',{action:'accept',version:1,requestId:randomUUID(),note:'Approved in this example'}));
  const issue=(version,rent)=>ok(api('owner','offer',{action:'issue',requestId:randomUUID(),version,firstRentBeforeKeys:version===1,rent:String(rent),unitId:null,
    applicationVersion:2,fees:'0',deposit:'100000',terms:'Example only',offerUntil:future(2),holdUntil:future(5),
    startDate:future(7).slice(0,10),endDate:future(372).slice(0,10)}));
  await issue(0,50000);
  assert.equal((await current('broker')).firstRentBeforeKeys,false);
  await act('renter','counter',{rent:48000});
  await act('broker','relay');
  const counter=await current('owner');
  assert.equal(counter.requested,48000);assert.equal(counter.rent,50000);
  await issue(1,48000);
  const accept=version=>api('renter','offer',{action:'accept',version,requestId:randomUUID(),consent:true});
  assert.equal((await accept(1)).status,409);
  await ok(accept(2));
  const {id:templateId}=await one(`INSERT agreement_templates(tenant_id,name,content) OUTPUT inserted.id
     VALUES(@tenantId,'Sample home lease','<p>{{premises}} · {{monthlyRent}} · {{renteeName}}</p>')`,{tenantId});
  const drafting=await current('broker');
  assert.equal(drafting.phase,'draft');
  assert.equal(drafting.turn,'broker');
  assert.equal(drafting.firstRentBeforeKeys,true);
  assert.equal((await current('renter')).firstRentBeforeKeys,true);
  assert.ok(drafting.templates.some(item=>item.id===templateId));
  assert.doesNotMatch(JSON.stringify(drafting),/Sample tenant|{{premises}}/);
  const approve=(proposal,selected=templateId)=>api('owner','offer',{action:'agreement',version:3,templateId:selected,requestId:randomUUID(),...(proposal?{proposal}:{})});
  assert.equal((await approve()).status,409,'owner cannot skip broker preparation');
  // Check earlier milestones before three draft submissions move the
  // viewing out of the owner's twelve most recent events.
  const history=(await current('owner')).history;
  for (const key of ['view_confirmed','apply_submitted','offer_issue','offer_accept']) {
    assert.ok(history.some(event=>event.kind===key && Number.isFinite(event.at)),key);
  }
  assert.doesNotMatch(JSON.stringify(history),/Private|Example entrance|@/);
  const {id:incomplete}=await one(`INSERT agreement_templates(tenant_id,name,content) OUTPUT inserted.id
    VALUES(@tenantId,'Lease with questions','<p>{{input:Landlord name}} · {{paymentDueOrdinal}}</p>')`,{tenantId});
  for (const [selected,checklist] of [[incomplete,'ready'],[templateId,'correction']]) {
    const sent=await act('broker','proposeDraft',{checklist,templateId:selected});
    assert.equal(sent.phase,'correctDraft');
    assert.equal(sent.turn,'broker');
    assert.ok(sent.actions.includes('proposeDraft'));
    assert.doesNotMatch(JSON.stringify(sent),/Landlord name|payment due day|Sample tenant/);
    const blocked=(await ok(api('owner','offer'))).preparation;
    assert.ok(blocked.proposal);
    assert.equal(blocked.ready,false);
    assert.equal(blocked.missing,selected===incomplete);
    if (blocked.missing) {assert.match(blocked.preview,/Enter Landlord name.*Enter payment due day/);}
    assert.equal((await approve(blocked.proposal,selected)).status,409);
    assert.equal((await current('owner')).turn,'broker');
    assert.equal((await current('renter')).turn,'broker');
    assert.equal((await ok(api('renter','offer'))).offer.agreementId,null);
  }
  console.log('BROKER_CORRECTION_SQL=PASS mandatory_fields approval_blocked private broker_resubmits');

  await act('broker','proposeDraft',{checklist:'ready',templateId});
  const prep=(await ok(api('owner','offer'))).preparation;
  assert.equal(prep.ready,true);
  assert.match(prep.preview,/before key handover/);
  assert.match(prep.preview,/Sample rental.*48,000.*Sample tenant/);
  assert.equal((await current('broker')).turn,'owner');
  assert.equal((await ok(api('renter','offer'))).preparation,undefined);
  assert.equal((await ok(api('renter','offer'))).offer.agreementId,null);
  assert.equal((await approve('a'.repeat(64))).status,409);
  assert.equal((await current('broker')).history,undefined);
  assert.equal((await current('renter')).history,undefined);
  const latest=(await current('owner')).history;
  assert.ok(latest.length<=12);
  assert.equal(latest.filter(event=>event.kind==='proposeDraft').length,3);
  assert.doesNotMatch(JSON.stringify(latest),/Landlord name|payment due day|Private|Example entrance|@/);
  const held=await one('SELECT status,rent FROM dbo.property_rental_offers WHERE enquiry_id=@id',{id});
  assert.equal(await readAd(kit.code),null);
  console.log('LK_MEDIA_SQL=PASS instant_handover no_channel_approval privacy changed_rent removed_link reservation');
  assert.equal(held.status,'accepted');assert.equal(Number(held.rent),48000);
  await act('owner','takeOver');
  assert.equal((await approve(prep.proposal)).status,409,'prior broker proposal revoked');
  assert.equal((await ok(api('owner','offer'))).preparation,undefined);
  assert.equal((await approve(null,incomplete)).status,409,'taking over cannot link an incomplete draft');
  console.log('BROKER_PREPARE_SQL=PASS current_offer owner_review renter_hidden takeover');
  assert.equal((await api('broker','coordination')).status,404);
  const links=()=>one(`SELECT
    (SELECT COUNT(*) FROM dbo.rental_offer_agreement_links WHERE enquiry_id=@id) n,
    (SELECT COUNT(*) FROM dbo.tenant_memberships WHERE tenant_id=@tenantId AND app_user_id=@renter) memberships`,
  {id,tenantId,renter:users.applicant.id});
  assert.deepEqual(await links(),{n:0,memberships:0});
  await act('owner','invite',terms);
  await act('renter','allowBroker');
  await act('broker','acceptWork',{agree:true});
  await act('broker','proposeDraft',{checklist:'ready',templateId});
  const refreshed=(await ok(api('owner','offer'))).preparation;
  assert.notEqual(prep.proposal,refreshed.proposal);
  assert.equal((await approve(prep.proposal)).status,409);
  assert.deepEqual(await links(),{n:0,memberships:0});
  const approval={action:'agreement',version:3,templateId,requestId:randomUUID(),proposal:refreshed.proposal};
  const linked=await ok(api('owner','offer',approval));
  assert.equal(linked.offer.status,'agreement');
  assert.equal((await ok(api('owner','offer',approval))).offer.agreementId,linked.offer.agreementId);
  assert.deepEqual(await links(),{n:1,memberships:1});
  assert.equal((await current('broker')).phase,'checkDraft');
  assert.equal((await current('broker')).turn,'owner');
  const saved=await one('SELECT terms,content FROM dbo.agreements WHERE id=@id',{id:linked.offer.agreementId});
  assert.equal(JSON.parse(saved.terms).firstRentBeforeKeys,true);
  assert.match(saved.content,/before key handover/);
  // Restore the owner-led case before the separate broker replacement checks.
  await act('owner','takeOver');
  assert.equal((await api('broker','coordination')).status,404);
  console.log('BROKER_APPROVAL_SQL=PASS reappointment stale_blocked owner_only retry single_link single_membership');
  console.log('LK_BROKER_EARLY_SQL=PASS viewing broker_proposal renter_confirmation application privacy recommendation counteroffer owner_reissue reservation takeover');
}
