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
      const {next,history,rent,requestedRent}=view.routes[route].group;
      if (next.action==='issue'&&history.at(-1).action==='relay') {
        assert.equal(rent,50000);
        assert.equal(requestedRent,48000);
        await screens('revised-'+route);
        view=(await desk('ravi')).privateTest;
        assert.equal(view.routes[route].group.rent,48000);
        assert.equal(view.routes[route].group.next.action,'acceptOffer');
        continue;
      }
      if(next.action==='shareDraft') {
        const current=(await desk('maya')).privateTest;
        const draft=current.routes[route].group.draft;
        const approval={...act(route,current.version,'review'),draftId:draft.id,choice:'approve',read:true};
        assert.equal(draft.version,1);
        assert.equal((await desk('ravi')).privateTest.routes[route].group.draft,undefined);
        await desk('maya',act(route,current.version),409);
        await desk('maya',{...approval,read:false},400);
        await desk('maya',{...approval,draftId:'old'},409);
        await desk('ravi',approval,404);
        await screens('draft-'+route);
        view=(await desk('ravi')).privateTest;
        const latest=view.routes[route].group;
        assert.deepEqual(latest.next,{action:'sign',actor:'renter'});
        assert.deepEqual(latest.signed,['owner']);
        assert.equal(latest.draft.version,3);
        assert.notEqual(latest.draft.id,draft.id);
        assert.deepEqual(latest.history.slice(-4).map(e=>[e.action,e.draftVersion]),[
          ['shareDraft',3],['approveDraft',3],['scheduleSigning',undefined],['sign',3]
        ]);
        await desk('maya',approval,409);
        await screens('handover-'+route);
        view=(await desk('maya')).privateTest;
        const handover=view.routes[route].group;
        assert.deepEqual(handover.signed,['owner','renter']);
        assert.deepEqual(handover.receipts,route==='simple'?['checkDeposit']:['checkDeposit','checkRent']);
        assert.equal(handover.history.filter(step=>step.action==='missingPage').length,route==='notary'?1:0);
        console.log('PRIVATE_DRAFT_SQL=PASS '+route+' old_client stale_version role_gate approvals_v3');
        continue;
      }
      const who=people[next.actor];
      view=(await desk(who,{...act(route,view.version),...(next.action==='issue'?{firstRentBeforeKeys:false}:{})})).privateTest;
    }
    const result=view.routes[route].group;
    assert.equal(result.next,null);
    assert.equal(result.commissionDue,true);
    assert.deepEqual(result.confirmed,['renter','owner']);
    assert.equal(result.copyAccepted,route==='notary');
  }
  assert.equal((await desk('saman')).profile.status,'pending');
  const fee=(route,kind,task,stars=null)=>({...act(route,view.version,'fee'),kind,task,stars});
  const advance=async(who,task,stars=null,route='simple')=>{
    view=(await desk(who,fee(route,'group',task,stars))).privateTest;
    return view.routes[route].group.commissions.group;
  };
  await desk('ravi',fee('simple','group','transfer'),404);
  await desk('saman',fee('simple','group','credit'),404);
  const stale=fee('simple','group','transfer');
  assert.equal((await advance('maya','transfer')).stage,'checking');
  await desk('maya',stale,409);
  await desk('maya',fee('simple','group','credit'),404);
  assert.equal((await advance('saman','credit')).stage,'rating');
  assert.equal((await advance('maya','rateBroker',4)).scores,null);
  assert.equal((await desk('saman')).privateTest.routes.simple.group.commissions.group.scores,null);
  assert.deepEqual((await advance('saman','rateOwner',5)).scores,{owner:5,broker:4});
  await desk('saman',fee('simple','group','rateOwner',1),404);
  for (const [who,task,stage] of [['maya','late','overdue'],['saman','claim','claim'],['maya','challenge','finding'],
    ['maya','appeal','unpaid'],['maya','deposit','checking'],['saman','credit','rating']]) {
    const current=await advance(who,task,null,'notary');
    assert.equal(current.stage,stage);
    assert.equal(current.paused,['unpaid','checking'].includes(stage));
  }
  await advance('saman','rateOwner',3,'notary');
  assert.equal((await advance('maya','rateBroker',5,'notary')).dispute,'resolved');
  assert.equal((await desk('ravi')).privateTest.routes.notary.group.commissions,undefined);
  await screens('commission');
  view=(await desk('maya')).privateTest;
  assert.equal(view.routes.simple.run2.history.length,1);
  assert.equal(view.routes.simple.run3.history.length,0);
  const original=view.routes;
  await desk('other',{...act('simple',view.version),run:'run2'},404);
  await desk('maya',{...act('simple',view.version),run:'run2'},404);
  await desk('saman',{...act('simple',view.version-1),run:'run2'},409);
  // Keep snapshots in memory. Never log the rows or leave the disposable database.
  const unrelated=async()=>{
    const rows={};
    for(const table of ['lk_broker_placements','public_listing_preferences','property_enquiries',
      'lk_broker_reviews','agreements','invoices','payments','payment_receipts',
      'lk_home_handovers','lk_move_in_slips','lk_fee_slips','lk_fee_corrections','lk_broker_adverts',
      'tenancy_lifecycle_events','management_billing_accounts','management_billing_commands']){
      rows[table]=(await q('SELECT * FROM dbo.'+table)).map(row=>JSON.stringify(row)).sort();
    }
    return JSON.stringify(rows);
  };
  const snapshot=await unrelated();
  const forms={invite:'appoint',acceptWork:'acceptHome',approveAdvert:'publishHome',enquire:'consent'};
  for (const route of ['simple','notary']) {
    let prior;
    for (const run of ['run2','run3','home1','home2','home3','home4']) {
      const home=run.startsWith('home');
      const required=run==='run3'||run==='home1'||run==='home3';
      if(run==='home1'){prior=(await desk('maya')).privateTest.routes[route];}
      if(run==='home3'){prior=(await desk('maya')).privateTest.routes[route];}
      // Recreate the old writer's approval in the disposable database. It
      // used the February 2027 term and left the later timestamp in place.
      const mixed=run==='home1'||run==='home2';
      const prepared=at=>q(`UPDATE dbo.lk_private_broker_tests
        SET progress=JSON_MODIFY(progress,@path,CAST(@instant AS bigint))
        WHERE broker_id=@id`,{path:'$.runs.'+run+'.dates.'+route+'.prepareDraft',
        instant:String(at),id:users.saman.id});
      let arranged,paid,approved;
      for(let i=0;view.routes[route][run].next&&i<40;i++) {
        const {actor,action}=view.routes[route][run].next;
        const who=people[actor];
        const command={...act(route,view.version),run};
        if(home&&forms[action]){
          await desk(who,command,400);
          Object.assign(command,{mode:'home',step:forms[action],confirmed:true});
          await desk(who,{...command,confirmed:false},400);
          await desk(who==='maya'?'saman':'maya',command,404);
        }
        if(action==='issue') {command.firstRentBeforeKeys=required;}
        if(mixed&&action==='shareDraft'){await prepared(Date.UTC(2027,0,1));}
        if(action==='shareDraft'||action==='approveDraft') {
          const {draft}=(await desk(who)).privateTest.routes[route][run];
          if(action==='shareDraft'){approved=draft.id;}
          else{assert.equal(draft.id,approved);}
          Object.assign(command,{mode:'review',choice:'approve',read:true,draftId:draft.id});
        }
        view=(await desk(who,command)).privateTest;
        if(mixed&&action==='shareDraft'){await prepared(Date.UTC(2028,1,29));}
        if(home&&action==='acceptOffer'){assert.equal(view.routes[route][run].advertOpen,false);}
        if(action==='scheduleSigning'){
          arranged=view.serverNow;
          assert.equal(view.routes[route][run].signingAt,arranged);
        }
        if(action==='checkRent'){paid=view.serverNow;}
      }
      const result=view.routes[route][run];
      assert.equal(result.next,null);
      assert.deepEqual(result.confirmed,['renter','owner']);
      assert.deepEqual(result.receipts,required?['checkDeposit','checkRent']:['checkDeposit']);
      assert.equal(result.copyAccepted,route==='notary');
      assert.equal(result.history.find(e=>e.action==='scheduleSigning').signingAt,arranged);
      if(home&&required){
        assert.ok(paid>=arranged);
        assert.equal(result.account.receipts[0].issued_at,new Date(paid+19800000).toISOString().slice(0,10));
      }
      if(run==='home3'||run==='home4'){
        const {trial,revision}=result.management;
        assert.equal(trial.status,'offered');
        const choose={...act(route,view.version,'trial'),run,revision,decision:'startTrial',data:{endDate:trial.endDate}};
        const check=async who=>(await desk(who)).privateTest.routes[route][run];
        for(const who of ['saman','ravi']){
          assert.equal((await check(who)).management,undefined);
          await desk(who,choose,404);
        }
        await desk('other',choose,404);
        await desk('maya',{...choose,now:0},400);
        await desk('maya',{...choose,decision:'sendSlip'},400);
        await desk('maya',{...choose,data:{endDate:'2000-01-01'}},409);
        await desk('maya',{...choose,run:'home1'},400);
        await desk('maya',{...choose,revision:'outdated'},409);
        const renterBefore=await check('ravi');
        const transfer={...act(route,view.version,'fee'),run,kind:'group',task:'transfer',stars:null,
          revision:result.commissions.group.revision};
        const sent=(await desk('maya',transfer)).privateTest;
        const broker=(await check('saman')).commissions.group;
        const credit={...transfer,version:sent.version,task:'credit',revision:broker.revision};
        choose.version=sent.version;
        await desk('saman',{...credit,revision:'stale'},409);
        await desk('saman',{...credit,revision:sent.routes[route][run].commissions.group.revision},409);
        await desk('ravi',credit,404);
        const {moment}=await one('SELECT SYSUTCDATETIME() AS moment');
        if (run==='home3') {
          await screens('trial-'+route);
          assert.deepEqual((await check('saman')).commissions.group,broker);
          await desk('saman',credit);
        } else {
          await desk('saman',credit);
          assert.deepEqual((await check('maya')).management,result.management);
          await desk('maya',choose);
        }
        view=(await desk('maya')).privateTest;
        await desk('saman',credit,409);
        await desk('saman',{...credit,version:view.version},409);
        await desk('maya',transfer,409);
        await desk('maya',choose,409);
        await desk('maya',{...choose,version:view.version},409);
        const active=await check('maya');
        assert.equal(active.management.trial.status,'active');
        assert.ok(active.management.trial.start>=moment.getTime());
        assert.equal(active.management.trial.end-active.management.trial.start,45*86400000);
        assert.deepEqual(active.account,result.account);
        assert.deepEqual(active.commissions.group.history.map(event=>event.task),['transfer','credit']);
        assert.ok(active.commissions.group.receipt);
        assert.equal((await check('saman')).commissions.group.receipt,active.commissions.group.receipt);
        assert.deepEqual(await check('ravi'),renterBefore);
        console.log('PRIVATE_CONCURRENT_TASKS_SQL=PASS',route,run==='home3'?'trial_first':'credit_first','one_credit one_trial');
        for (const who of ['saman','ravi']) {assert.equal((await check(who)).management,undefined);}
        const homes=(await desk('maya')).privateTest.routes[route];
        for(const old of ['home1','home2']) {assert.deepEqual(homes[old],prior[old]);}
        console.log('PRIVATE_TRIAL_SQL=PASS',route,run,'persisted owner_only duplicate_denied');
      } else if(home){
        const {account}=result;
        assert.equal(result.draft.id,approved);
        assert.equal(account.period,'2027-02');
        assert.equal(account.dueDay,1);
        assert.equal(account.month.en,'February 2027');
        console.log('PRIVATE_TERM_SQL=PASS',route,run,'previous_approval renter_resume signed_period');
        assert.equal(account.outstanding,required?0:48000);
        assert.equal(account.credited,required?48000:0);
        assert.equal(account.receipts.length,Number(required));
        const change=step=>({...act(route,view.version,'replacement'),run,step});
        const proposal=change('replace');
        view=(await desk('maya',proposal)).privateTest;
        await desk('maya',proposal,409);
        const decision=change(required?'keepOwner':'allowBroker');
        await desk('saman',decision,409);
        view=(await desk('ravi',decision)).privateTest;
        assert.equal(view.routes[route][run].replacement.decision,decision.step);
        assert.deepEqual(view.routes[route][run].account,account);
        assert.equal((await desk('saman')).privateTest.routes[route][run].account,undefined);
        const reread=(await desk('maya')).privateTest.routes[route];
        assert.deepEqual(reread[run].account,account);
        for(const old of ['run2','run3']){assert.deepEqual(reread[old],prior[old]);}
      }
    }
    const reread=(await desk('maya')).privateTest.routes[route];
    assert.deepEqual(reread.group,original[route].group);
    assert.deepEqual(reread.example,original[route].example);
  }
  assert.ok(await unrelated()===snapshot,'Practice must not modify ordinary rental or billing data');
  console.log('PRIVATE_HOME_SQL=PASS appointment consent link_retirement replacement both_balances unchanged_ordinary_tables');
  console.log('PRIVATE_REPEATS_SQL=PASS both_routes both_rent_rules separate_sessions preserved_history');
  console.log('PRIVATE_FEE_SQL=PASS receipt_match two_way_blind_rating same_session_replay_denied appeal settlement private_only');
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
  const checkIdentity=async(page,who,role)=>{
    const toggle='.seeker-account-toggle';
    const roleName=role.split(' · ')[1];
    await page.waitForFunction(expected=>document.querySelector('.seeker-account-label')?.innerText.includes(expected),{},roleName);
    assert.equal(await page.$eval(toggle,el=>el.getAttribute('aria-expanded')),'false');
    assert.ok(await page.$eval(toggle,el=>!el.innerText.includes('@example.invalid')));
    await page.click(toggle);
    await page.waitForSelector('.seeker-account-panel',{visible:true});
    const email=await page.$eval('.seeker-header .seeker-email',el=>el.innerText);
    assert.ok(email.endsWith('+'+who+'@example.invalid'),'Header should show the signed-in test account');
    assert.equal(await page.$eval('.seeker-profile-role',el=>el.innerText),roleName+' · Private test');
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('[data-private-practice] .lk-identity strong',el=>el.innerText),role);
  };
  await checkIdentity(owner,'maya','Maya · Owner');
  await click(owner,'Do my practice step');
  await wait(owner,'Waiting for Saman');
  await checkIdentity(owner,'maya','Maya · Owner');
  const broker=await open('saman',390);
  await wait(broker,'Accept the appointment');
  await checkIdentity(broker,'saman','Saman · Broker');
  await click(broker,'Do my practice step');
  await wait(broker,'Prepare the agreed advert');
  await click(broker,'Do my practice step');
  await wait(broker,'Confirm posting');
  await click(broker,'Do my practice step');
  await wait(broker,'Ravi needs to ask Saman for a viewing.');
  await checkIdentity(broker,'saman','Saman · Broker');
  const link=await broker.$eval('[data-private-practice] a',el=>el.hash);
  assert.equal(link,'#practice-group-simple');
  const renter=await open('ravi',360);
  await wait(renter,'Your turn');
  await checkIdentity(renter,'ravi','Ravi · Renter');
  assert.equal(await renter.$eval('[data-private-practice] a',el=>el.hash),link);
  await renter.click('[data-private-practice] a');
  await wait(renter,'Saman · Colombo house for rent');
  await renter.waitForSelector('[data-private-practice] button.lk-primary:enabled');
  await click(renter,'Send practice enquiry');
  await wait(renter,'Ravi asked to see the house.');
  await wait(renter,'Waiting for Saman');
  await wait(renter,'You don’t need to do anything right now.');
  await checkIdentity(renter,'ravi','Ravi · Renter');
  assert.equal(await renter.$('[data-private-practice] .lk-primary'),null);
  await click(renter,'Watch a separate example');
  await click(renter,'Run all remaining example steps');
  await wait(renter,'Both confirmed key handover');
  await renter.select('[data-private-practice] select','notary');
  await click(renter,'Run all remaining example steps');
  await wait(renter,'The corrected paper copy was accepted.');
  await click(renter,'Back to my group');
  await wait(renter,'Maya needs to invite Saman.');
  await checkIdentity(renter,'ravi','Ravi · Renter');
  assert.equal(new URL(renter.url()).hash,'#practice-group-notary-journey');
  await renter.select('[data-private-practice] select','simple');
  await wait(renter,'Saman needs to arrange a visit for Ravi.');
  for (const page of [owner,broker,renter]) {
    assert.equal(await page.$eval('[data-private-practice]',el=>el.scrollWidth<=el.clientWidth+1),true);
  }
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_BROKER_BROWSER=PASS independent_contexts owner_invite broker_accept private_advert renter_enquiry renter_waits playback_separate mobile');
}

export async function revisedOfferScreens(route,open,wait,click,errors) {
  const participant=async(who,width)=>{
    const page=await open(who,width);
    const select='[data-private-practice] select';
    await page.waitForSelector(select);
    if(route==='notary') {await page.select(select,route);}
    return page;
  };
  const owner=await participant('maya',route==='simple'?320:1280);
  const send='Send Ravi an offer of Rs. 48,000 a month';
  await wait(owner,send);
  assert.deepEqual(await owner.$$eval('.lk-rent-comparison > *',els=>els.map(e=>e.innerText)),
    ['Previous monthly offer','Rs. 50,000','Ravi’s requested rent','Rs. 48,000']);
  assert.ok(await owner.$eval('[data-private-practice]',el=>el.scrollWidth<=el.clientWidth+1));
  const rule='[data-private-practice] input[name=firstRentBeforeKeys]';
  assert.equal(await owner.$eval(rule,el=>el.checked),false);
  if (route==='notary') {await owner.click(rule);}
  await click(owner,send);
  await wait(owner,'Waiting for Ravi');
  assert.equal(await owner.$('.lk-rent-comparison'),null);
  assert.equal(await owner.$('[data-private-practice] .lk-primary'),null);
  const renter=await participant('ravi',390);
  await wait(renter,'Accept Rs. 48,000 a month and reserve');
  assert.equal(await renter.$(rule),null);
  await wait(renter,route==='simple'?'First rent is due on the agreed date':'must be received before key handover');
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_REVISED_OFFER_BROWSER=PASS '+route+' preview owner_send renter_receives');
}

export async function commissionScreens(open,wait,click,errors) {
  const owner=await open('maya',320);
  await wait(owner,'Fee settled');
  await click(owner,'Watch a separate example');
  await wait(owner,'Payment example');
  assert.equal(new URL(owner.url()).hash,'#practice-example-simple-journey');
  const select=async(label,value,hash)=>{
    await owner.select(label,value);
    await owner.waitForFunction(dest=>window.location.hash===dest,{},hash);
  };
  const run=async steps=>{
    for(let i=1;i<=steps;i++){
      await owner.waitForSelector('[data-fee-stage] button.lk-primary:enabled');
      await owner.click('[data-fee-stage] button.lk-primary');
      await wait(owner,'Fee history ('+i+')');
    }
    await wait(owner,'Fee settled');
    assert.equal(await owner.$eval('[data-fee-stage]',el=>el.scrollWidth<=el.clientWidth+1),true);
  };
  await run(4);
  await select('[data-private-practice] select','notary','#practice-example-notary-journey');
  await wait(owner,'The corrected paper copy was accepted.');
  await select('[data-fee-stage] select','unpaid','#practice-example-notary-unpaid');
  await wait(owner,'Let the payment deadline pass');
  assert.equal(await owner.$eval('[data-fee-stage] button.lk-primary',el=>el.innerText.trim()),'Simulate · Let the payment deadline pass');
  await run(10);
  await wait(owner,'Complaint resolved');
  const broker=await open('saman',1120);
  await wait(broker,'Fee settled');
  await click(broker,'Watch a separate example');
  await wait(broker,'Fee history (4)');
  const renter=await open('ravi',390);
  await wait(renter,'Both confirmed key handover');
  assert.equal(await renter.$('[data-fee-stage]'),null);
  const runSelect='[data-practice-run]';
  await click(owner,'Back to my group');
  await wait(owner,'Practice run');
  await select('[data-private-practice] select','simple','#practice-group-simple-journey');
  await select(runSelect,'run2','#practice-run2-simple-journey');
  await wait(owner,'Agree and invite Saman');
  await click(owner,'Do my practice step');
  await wait(owner,'Waiting for Saman');
  await click(owner,'සිංහල');
  await wait(owner,'පුහුණු වාරය');
  await select(runSelect,'run3','#practice-run3-simple-journey');
  await wait(owner,'ඔබේ වාරය');
  await click(owner,'English');
  await select(runSelect,'group','#practice-group-simple-journey');
  await wait(owner,'Fee settled');
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_FEE_BROWSER=PASS mobile desktop role_isolation example_group_route_switches both_fee_paths');
}

// Use the authenticated owner screen and the same HTTP service as the readback.
export async function trialScreens(route,open,errors) {
  const si=route==='notary';
  const owner=await open('maya',si?360:1180);
  const root='[data-private-practice]';
  const select=async(selector,value)=>{
    const field=root+' '+selector;
    await owner.waitForSelector(field+':enabled');
    await owner.select(field,value);
    await owner.waitForFunction((el,choice)=>document.querySelector(el)?.value===choice,{},field,value);
  };
  if (si) {
    await select('select:not([data-practice-run])',route);
    await owner.waitForFunction(()=>location.hash.includes('group-notary'));
    await owner.click(root+' .lk-language');
    await owner.waitForSelector(root+'[lang=si]');
  }
  await select('select[data-practice-run]','home3');
  const choice=root+' [data-private-trial=offered]';
  const start=choice+' [data-trial-start]:enabled';
  await owner.waitForSelector(start,{visible:true});
  const label=await owner.$eval(choice,node=>node.innerText);
  assert.ok(label.includes(si?'මායා':'Maya')&&label.includes('45'));
  assert.equal(await owner.$(choice+' a'),null);
  assert.ok(await owner.evaluate(()=>{
    const color=selector=>getComputedStyle(document.querySelector(selector)).color;
    const trial=color('[data-private-trial] .lk-role');
    return trial===color('[data-private-practice] .lk-identity')&&trial!==color('[data-fee-stage] .lk-role');
  }));
  await owner.focus(start);
  await owner.keyboard.press('Enter');
  await owner.waitForSelector(root+' [data-private-trial=active]');
  await owner.waitForFunction(()=>document.activeElement.matches('[data-private-trial=active] [data-trial-result]'));
  assert.equal(await owner.$('[data-trial-start],[data-make-draft]'),null);
  assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_TRIAL_HTTP_BROWSER=PASS',route,si?'si':'en','owner_keyboard');
}
