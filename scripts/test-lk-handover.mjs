// Real customer routes, disposable server only. No external providers or mail.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {brokerWorkPage} from '../src/api/enquiries/coordinationStore.js';
import {checkHomeTrial} from '../src/api/enquiries/homeHandoverStore.js';
import {createBillingAdjustmentsRouter} from '../src/api/platform/billingAdjustmentsRouter.js';
import {createMonthlyBillingRouter} from '../src/api/platform/monthlyBillingRouter.js';

// Run the actual desk query on isolated SQL rows. The oldest assignment needs
// action and the newest one is inaccessible. Neither may disappear into history.
async function verifyDeskPages(q,actorId) {
  const pending=randomUUID(),denied=randomUUID();
  const fixture=async(sql,params)=>{
    if (!sql.includes('FROM dbo.lk_broker_cases c')) {return q(sql,params);}
    const rows=`DECLARE @cases TABLE(enquiry_id uniqueidentifier,tenant_id int,broker_id uniqueidentifier,
        details nvarchar(100),updated_at int);
      DECLARE @homes TABLE(enquiry_id uniqueidentifier,tenant_id int,broker_id uniqueidentifier,
        details nvarchar(100),fee int);
      DECLARE @n int=1;
      WHILE @n<=50 BEGIN
        INSERT @cases VALUES(NEWID(),1,@actorId,N'{"status":"accepted"}',@n);
        SET @n=@n+1;
      END;
      INSERT @homes SELECT enquiry_id,1,@actorId,N'{"receipt":{"id":"settled"}}',48000 FROM @cases;
      INSERT @cases VALUES(@pending,1,@actorId,N'{"status":"revoked"}',0),(@denied,1,@actorId,N'{"status":"accepted"}',51);
      INSERT @homes VALUES(@pending,1,@actorId,N'{"pending":4}',48000);
    `;
    return q(rows+sql.replace('dbo.lk_broker_cases c','@cases c').replace('dbo.lk_home_handovers h','@homes h'),
      {...params,pending,denied});
  };
  const page=offset=>brokerWorkPage(fixture,actorId,offset,async id=>({
    view:id.toLowerCase()===denied.toLowerCase()?null:{role:'broker',private:'omit'}
  }));
  const first=await page(0),last=await page(50);
  assert.equal(first.items.length,50);assert.equal(first.hasMore,true);
  assert.equal(first.items[0].id.toLowerCase(),pending.toLowerCase());
  assert.equal(last.items.length,1);assert.equal(last.hasMore,false);
  assert.ok([...first.items,...last.items].every(item=>Object.keys(item).join()==='id'));
  console.log('LK_BROKER_DESK=PASS pending_first history_page hidden_assignment minimal_projection');
}

export async function ordinaryChecks({app,origin,users,q,one,screens}) {
  const free=users.free,tenantId=free.tenantId;
  await verifyDeskPages(q,users.broker.id);
  app.use('/api/billing',createMonthlyBillingRouter());
  const reminders=[];
  app.use('/api/test-reminders',createBillingAdjustmentsRouter({sendReminder:async message=>{
    reminders.push(message);return {provider:'local-capture'};
  }}),(err,req,res,_next)=>res.status(err.status||500).json({code:err.code}));
  const api=async(who,path,body,expected=200,method=body?'POST':'GET')=>{
    const owner=who==='free'||who==='owner';
    const response=await fetch(origin+'/api/'+(path.startsWith('/')?(owner?'owner-enquiries':'property-enquiries'):'')+path,{
      method,headers:{Origin:origin,Authorization:'Bearer '+users[who].token,'Content-Type':'application/json',
        ...(owner?{'x-tenant-id':who==='free'?tenantId:users.owner.tenantId}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    const result=await response.json();
    if (expected===null) {return response.status;}
    assert.equal(response.status,expected,[who,path.split('/').at(-1),body?.action,response.status,result.code||result.error?.code].join(' '));
    return result.data;
  };
  const freeState=async()=>one(`SELECT (SELECT COUNT(*) FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId) accounts,
    (SELECT COUNT(*) FROM dbo.management_billing_commands WHERE tenant_id=@tenantId) commands`,{tenantId});
  assert.deepEqual(await freeState(),{accounts:0,commands:0});
  const kit=(who,body)=>api(who,'/media-kit',body);
  const displayName='Harbour Rentals';
  const directory=async()=> (await kit('free')).brokers.find(b=>b.name===displayName);
  assert.equal((await one('SELECT COUNT(*) n FROM dbo.lk_broker_profiles WHERE actor_id=@actor',{actor:users.broker.id})).n,0);
  const registered=await api('broker','/broker-desk',{displayName,district:'Colombo',consent:true});
  assert.equal(registered.profile.status,'pending');
  assert.equal(await directory(),undefined);
  const pendingProfile=(await api('staff','/broker-reviews?status=pending&offset=0')).items.find(i=>i.name===displayName);
  assert.equal(pendingProfile?.verified,true);
  const reviewDecision={id:pendingProfile.id,revision:pendingProfile.revision,action:'approve',identityChecked:true,districtChecked:true};
  await api('broker','/broker-reviews',reviewDecision,404);
  await api('staff','/broker-reviews',reviewDecision);
  const broker=(await directory()).id;
  assert.equal(broker,pendingProfile.id);
  console.log('LK_ORDINARY_BROKER=PASS new_registration independent_approval visible_to_owner');
  const {id:templateId}=await one(`INSERT agreement_templates(tenant_id,name,content) OUTPUT inserted.id
    VALUES(@tenantId,'Home agreement','<p>{{premises}} · {{monthlyRent}} · {{renteeName}}</p>')`,{tenantId});
  const day=86400000,now=new Date(),future=n=>new Date(now.getTime()+day*n).toISOString();
  const date=n=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+n,1)).toISOString().slice(0,10);
  const image=(await sharp({create:{width:400,height:200,channels:3,background:'#efeefe'}}).jpeg().toBuffer()).toString('base64');
  const clearer=(await sharp({create:{width:440,height:220,channels:3,background:'#cff0cc'}}).jpeg().toBuffer()).toString('base64');
  const bankImage=async background=>(await sharp({create:{width:450,height:200,channels:3,background}}).jpeg().toBuffer()).toString('base64');
  const bank=await bankImage('#aff0cc'),partBank=await bankImage('#cc9988');
  const missing={text:'No other credits through the end of the statement',image:await bankImage('#8899cc')};
  const creditProof=(amount,reference,image=bank)=>({received:true,amount,reference,image,creditedOn:now.toISOString().slice(0,10)});
  const {BILLING_ACCOUNT:account,BILLING_PRICE:price}=await import('../src/api/managementBilling/contract.js');
  const pending=()=>q(`INSERT management_billing_accounts(tenant_id,stripe_account_id,stripe_price_id,market,inventory_json)
    VALUES(@tenantId,@account,@price,'LK','[]')`,{tenantId,account,price});
  const activated=new Set();
  let firstHome;
  for (const [index,paper,required] of [[0,false,true],[1,true,false],[2,false,false],[3,true,true],[4,false,false],[5,false,true],[6,true,true]]) {
    const direct=index===4,replaced=index===5,lead=replaced?'relief':'broker';
    const name='Ordinary house '+index;
    await api('free','platform/query',{table:'properties',action:'insert',payload:{name,address:'Example street',
      country_code:'LK',propertytype:'house',status:'inactive',checklistitems:['Inspect rooms'],rentalvalues:{rent:48000,listingCategory:'residential'}}});
    const {id:home}=await one('SELECT id FROM properties WHERE tenant_id=@tenantId AND name=@name',{tenantId,name});
    let assigned,listingId,advert;
    const pick=r=>r.placements.items.find(item=>item.id===assigned);
    if (direct) {
      // A second control uses a listing published by its owner without a broker.
      await q(`UPDATE properties SET status='available' WHERE id=@home;
        IF NOT EXISTS(SELECT 1 FROM public_listing_preferences WHERE property_id=@home)
          INSERT public_listing_preferences(tenant_id,property_id,country_code) VALUES(@tenantId,@home,'LK');
        UPDATE public_listing_preferences SET public_headline=@name,location_label='Colombo',opted_out=0
          WHERE property_id=@home`,{home,tenantId,name});
      ({listingId}=await one('SELECT public_id AS listingId FROM public_listing_preferences WHERE property_id=@home',{home}));
    } else {
      const appointed=await kit('free',{action:'appoint',broker,property:home,fee:48000,agree:true,days:30});
      assigned=appointed.placements.items.find(item=>item.name===name).id;
      const invite=pick(await kit('broker'));
      await kit('broker',{action:'acceptHome',id:assigned,revision:invite.revision,headline:name,locationLabel:'Colombo'});
      const accepted=pick(await kit('free'));
      const forHome=k=>k.assigned&&k.status==='ready'&&k.home?.title===name;
      assert.equal((await kit('broker')).kits.some(forHome),false);
      const published=await kit('free',{action:'publishHome',id:assigned,revision:accepted.revision});
      assert.equal(pick(published).status,'published');
      const ready=(await kit('broker')).kits.find(forHome);
      assert.ok(ready&&ready.code===published.kits.find(forHome)?.code);
      advert=origin+'/api/public-listings/ad/'+ready.code+(paper?'?l=si':'');
      const response=await fetch(advert,{redirect:'error'});
      assert.equal(response.status,200);
      const html=await response.text();
      assert.ok(html.includes(displayName)&&html.includes(name)&&html.includes('48,000'));
      assert.doesNotMatch(html,/Example street|@example\.invalid/);
      const link=html.match(/href="(\/enquire\?[^"]+)"/)?.[1];
      assert.ok(link);
      const target=new URL(link.replaceAll('&amp;','&'),origin);
      assert.equal(target.searchParams.get('country'),'LK');
      assert.equal(target.searchParams.get('lang'),paper?'si':null);
      listingId=target.searchParams.get('listingId');
      assert.equal(listingId,ready.home.id.toLowerCase());
      const placement=await api('visitor','/placement/'+listingId);
      assert.deepEqual(placement,{id:assigned,name:displayName});
      await api('visitor','/',{listingId,country:'LK',consent:true,message:'Could I see this home?',requestId:randomUUID()},409);
      assert.deepEqual(await freeState(),{accounts:0,commands:0});
    }
    const enquiry={listingId,placementId:assigned,country:'LK',consent:true,message:'Could I see this home?',requestId:randomUUID()};
    const {id}=await api('visitor','/',enquiry,201);
    assert.equal((await api('visitor','/',enquiry)).id,id);
    await api('visitor','/',{...enquiry,requestId:randomUUID()},409);
    const path='/'+id+'/coordination';
    const read=async who=>(await api(who,path)).view;
    const act=async(who,action,data={},expected=200)=>{
      const result=await api(who,['addEvidence','matchCredit','reportUnpaid'].includes(action)?'/'+id+'/fee-evidence':action==='sendSlip'?'/'+id+'/fee-slip':action==='sendMoveSlip'?'/'+id+'/move-slip':path,
        {action,revision:(await read(who)).revision,data},expected);
      return result?.view;
    };
    if(index===0){
      const intake='/introductions',desk='/introduction-reviews';
      const find=async(who,route=intake)=>(await api(who,route+'?offset=0')).items.find(r=>r.id.toLowerCase()===id.toLowerCase());
      const send=(who,action,revision,data={},expected)=>api(who,who==='staff'?desk:intake,{id,revision,action,data},expected);
      const initial=await read('free');
      assert.deepEqual((await find('broker')).actions,['report']);
      assert.equal(await find('visitor'),undefined);
      await send('visitor','report',0,{text:'Not the broker'},404);
      const {caseId}=await send('broker','report',0,{text:'Let privately after introduction'});
      await send('broker','report',0,{text:'Duplicate'},409);
      const notice=await find('free');
      assert.equal(notice.caseId,caseId);
      assert.deepEqual(notice.messages,[]);
      await send('free','reply',1,{text:'Please check the introduction date'});
      assert.deepEqual((await find('staff',desk)).messages,[]);
      await send('staff','take',2);
      assert.equal((await find('staff',desk)).messages.length,2);
      assert.equal((await find('broker')).messages.length,1);
      await send('staff','close',3,{text:'No automatic fee. Both parties informed.'});
      assert.deepEqual((await find('broker')).actions,[]);
      assert.equal((await one('SELECT COUNT(*) n FROM lk_home_handovers WHERE enquiry_id=@id',{id})).n,0);
      assert.deepEqual(await read('free'),initial);
      console.log('LK_INTRODUCTION_SQL=PASS evidence_scope deduplication neutral_reviewer no_synthetic_handover');
    }
    const task=(who,route,action,version,data={})=>api(who,'/'+id+'/'+route,{action,version,requestId:randomUUID(),...data});
    if (replaced) {
      const replacement=(await kit('free')).brokers.find(item=>item.name==='Second Broker').id;
      await act('free','replace',{broker:replacement,start:null,end:Date.now()+10*day,fee:47000,agree:true});
      await act('visitor','allowBroker');
      await act(lead,'acceptWork',{agree:true});
      await api('broker',path,undefined,404);
    }
    const visit={startsAt:future(1),endsAt:future(1.04),instructions:'Meet outside'};
    if (direct) {await task('free','viewing','propose',0,visit);}
    else {await act(lead,'viewing',{action:'propose',version:0,requestId:randomUUID(),...visit});}
    await task('visitor','viewing','accept',1);
    // Move only the disposable appointment into the past.
    await q('UPDATE property_viewings SET starts_at=DATEADD(hour,-3,SYSUTCDATETIME()),ends_at=DATEADD(hour,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id});
    if (direct) {await task('free','viewing','complete',2);}
    else {await act(lead,'viewing',{action:'complete',version:2,requestId:randomUUID()});}
    await task('visitor','application','submit',0,{moveInDate:date(1),occupants:2,termMonths:12,statement:'Request a one year lease',consent:true});
    if (!direct) {await act(lead,'recommend',{result:'proceed'});}
    await task('free','application','accept',1,{note:'Application approved'});
    await task('free','offer','issue',0,{rent:'48000',deposit:'100000',unitId:null,fees:'0',firstRentBeforeKeys:required,
      applicationVersion:2,terms:'One year lease',offerUntil:future(2),holdUntil:future(5),startDate:date(1),endDate:date(13)});
    await task('visitor','offer','accept',1,{consent:true});
    if(advert){
      const retired=await fetch(advert,{redirect:'error'});
      assert.equal(retired.status,404);
      assert.doesNotMatch(await retired.text(),/listingId=|Harbour Rentals/);
    }
    const approval={templateId};
    if (!direct) {
      await act(lead,'proposeDraft',{templateId,checklist:'ready'});
      const {preparation}=await api('free','/'+id+'/offer');
      assert.equal(preparation.ready,true);
      approval.proposal=preparation.proposal;
    }
    const linked=await task('free','offer','agreement',2,approval);
    const agreement=linked.offer.agreementId;
    const at=(suffix,body,expected,method)=>api('free','tenancies/'+agreement+'/'+suffix,body,expected,method);
    await at('activate',{},409);
    if (paper) {await at('manual-signature',{});}
    else {
      // Provider completion boundary. No signing request or external invite.
      await q("UPDATE agreements SET signature_status='completed',signature_completed_at=SYSUTCDATETIME() WHERE id=@agreement",{agreement});
    }
    await at('checklist',{},201);
    const item=(await at('onboarding')).checklist.items[0];
    await at('checklist/items/'+item.id,{status:'completed'},200,'PATCH');
    await at('activate',{},409);
    await at('deposits',{transactionType:'security_deposit',amount:100000,paymentReference:'EXAMPLE-DEP-'+index},201);
    if (required) {
      await at('activate',{},409);
      await at('first-rent',{received:true,amount:'48000.00',...(index===3?{reference:'EXAMPLE-DEP-'+index,combinedTotal:'148000.00'}:{reference:'EXAMPLE-RENT-'+index})});
    }
    assert.equal((await read('free')).phase,'handover');
    const active=await at('activate',{});
    assert.equal(active.handoverEnquiry?.toLowerCase(),id.toLowerCase());
    if(index===1) {await at('billing-schedule',{billingDay:1,paymentDueDay:5},200,'PATCH');}
    const bill=(month,expected=200)=>api('free','billing/monthly-invoices',{agreementId:agreement,billingPeriod:date(month).slice(0,7)},expected);
    if (direct) {
      // Model a tenancy activated before this feature. Restore the fixture afterwards.
      const previous=await one(`UPDATE tenancy_lifecycle_events SET metadata=N'{}' OUTPUT DELETED.metadata
        WHERE agreement_id=@agreement AND event_type='tenancy_activated'`,{agreement});
      await checkHomeTrial(q,tenantId,agreement);
      assert.notEqual((await read('free'))?.phase,'keys');
      await q(`UPDATE tenancy_lifecycle_events SET metadata=@metadata
        WHERE agreement_id=@agreement AND event_type='tenancy_activated'`,{agreement,metadata:previous.metadata});
    }
    await bill(1,409);
    await act('free','giveKeys',{complete:true},404);
    const credits=index===3?['combined']:required?['deposit','rent']:['deposit'];
    for (const kind of credits) {
      const payer=await read('visitor');
      assert.equal(payer.payment.kind,kind);
      assert.equal(payer.payment.reference,undefined);
      assert.equal(payer.turn,'renter');
      const amount=kind==='combined'?148000:kind==='deposit'?100000:48000;
      const proof={kind,amount,reference:(kind==='rent'?'EXAMPLE-RENT-':'EXAMPLE-DEP-')+index,method:'transfer',image};
      await act('visitor','sendMoveSlip',{...proof,reference:'NOT-MY-PAYMENT'},409);
      await act('visitor','sendMoveSlip',proof);
      await act('visitor','confirmMoveCredit',{amount,received:true},404);
      await api('broker',path,undefined,404);
      const check=await read('free');
      assert.equal(check.turn,'owner');
      assert.equal(check.payment.reference,proof.reference);
      await api('free',path,{action:'showMoveSlip',revision:check.revision,data:{}},404);
      const photo=await api('visitor',path,{action:'showMoveSlip',revision:(await read('visitor')).revision,data:{}});
      assert.ok(photo.image);
      await act('free','confirmMoveCredit',{amount:1,received:true},400);
      if (index===0) {
        await act('free','returnMoveSlip');
        await act('free','giveKeys',{complete:true},404);
        assert.equal((await read('visitor')).payment.returned,true);
        await act('visitor','sendMoveSlip',{...proof,image:clearer});
        await api('free',path,{action:'confirmMoveCredit',revision:check.revision,data:{amount,received:true}},409);
      }
      await act('free','confirmMoveCredit',{amount,received:true});
    }
    assert.equal((await one('SELECT COUNT(*) AS n FROM lk_move_in_slips WHERE agreement_id=@agreement AND matched=1',{agreement})).n,credits.length);
    const ready=await read('free');
    assert.equal(ready.opening,undefined);
    assert.equal(ready.step,paper?'copy':'give');assert.equal(ready.paper,paper);assert.equal(ready.trial,null);
    await api('broker',path,undefined,404);
    await api('other',path,undefined,404);
    await act('visitor','giveKeys',{complete:true},404);
    const give=()=>act('free','giveKeys',{complete:true});
    if (index===0) {
      await screens('ordinaryKeys');
    } else {
      if (paper) {
        await act('free','giveKeys',{complete:true},404);
        await act('free','sendCopy',{complete:true,pages:4});
        await act('visitor','returnCopy');
        assert.equal((await read('free')).step,'correct');
        await act('free','sendCopy',{complete:true,pages:4});
        await act('visitor','acceptCopy',{pages:4});
      }
      await give();
      await act('free','confirmHandover',{fee:48000},404);
      await act('visitor','receiveKeys',{received:true});
      if (index===2) {
        const appointment=pick(await kit('free'));
        await kit('free',{action:'stopHome',id:assigned,revision:appointment.revision});
        await api('broker',path,undefined,404);
      }
      const before=await read('free');
      assert.equal(before.due,direct||replaced?undefined:48000);assert.equal(before.trial,null);
      assert.equal((await one('SELECT fee FROM lk_home_handovers WHERE agreement_id=@agreement',{agreement})).fee,null);
      const post=()=>api('free',path,{action:'confirmHandover',data:{fee:direct||replaced?null:48000},revision:before.revision},null);
      assert.deepEqual((await Promise.all([post(),post()])).sort(),[200,409]);
    }
    let initial=await read('visitor');
    // A valid hex revision can contain the letters "fee". Check its format
    // separately and reject any extra field or unexpected visible value.
    const {revision:renterRevision,handed,title,...visible}=initial;
    assert.match(renterRevision,/^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(handed)&&handed>0);
    assert.equal(typeof title,'string');
    assert.doesNotMatch(title,/fee|trial|broker|score|reference|receipt/i);
    assert.deepEqual(visible,{
      role:'renter',phase:'keys',step:'done',turn:null,
      ...(replaced||direct?{actions:[]}:{actions:['rateService'],rating:{submitted:false,until:handed+14*day}}),
      firstRentBeforeKeys:required,deposit:100000,rent:48000,paper,...(paper?{pages:4}:{})
    });
    if (replaced) {
      const owner=await read('free'),replacement=await read(lead);
      assert.equal(owner.fee,undefined);
      assert.ok(owner.review&&replacement.review&&owner.caseId===replacement.caseId);
      assert.doesNotMatch(JSON.stringify(replacement),/deposit|rent|reference|trial|amount/i);
      await api('broker',path,undefined,404);
      console.log('LK_FEE_REVIEW=PASS replaced_broker shared_case no_auto_fee');
      continue;
    }
    if (direct) {
      const offer=await read('free');
      assert.equal(offer.fee,undefined);
      assert.equal(offer.trial.status,'offered');
      await api('broker',path,undefined,404);
      await q("UPDATE lk_home_handovers SET handed_at=DATEADD(day,-7,handed_at) WHERE agreement_id=@agreement",{agreement});
      assert.equal((await read('free')).trial.status,'missed');
      await api('free',path,{action:'startTrial',revision:offer.revision,data:{endDate:offer.trial.endDate}},409);
      await bill(1,409);
      assert.deepEqual(await freeState(),{accounts:0,commands:0});
      console.log('LK_DIRECT_HOME=PASS no_broker no_fee missed_window no_draft');
      continue;
    }
    if (index===2) {
      // Advance only this fixture's handover, keeping the database clock authoritative.
      await q("UPDATE lk_home_handovers SET handed_at=DATEADD(day,-6,handed_at) WHERE agreement_id=@agreement",{agreement});
      const adjusted=await read('visitor');
      assert.deepEqual(adjusted,{...initial,handed:initial.handed-6*day,rating:{submitted:false,until:initial.handed+8*day},revision:adjusted.revision});
      initial=adjusted;
    }
    const owner=await read('free');
    assert.deepEqual(owner.opening,{deposit:100000,firstRent:required?48000:0});
    assert.equal((await read('broker')).opening,undefined);
    if (index===2) {
      await pending();
      await q(`INSERT dbo.management_live_orders(id,tenant_id,actor_id,merchant_id,product_id,price_id,quantity,inventory_hash)
        VALUES(NEWID(),@tenantId,@actor,'sample','sample','sample',1,REPLICATE('1',64))`,{tenantId,actor:free.id});
      process.env.PROPERTY_RENTAL_OFFERS_ENABLED='false';
      assert.deepEqual((await read('free')).trial,owner.trial);
      await api('free','/'+id+'/offer',{action:'issue'},409);
    }
    assert.equal(owner.fee.status,'due');
    if (index!==0) {
      assert.equal(owner.trial.status,'offered');
      await act('visitor','startTrial',{endDate:owner.trial.endDate},404);
      await act('broker','startTrial',{endDate:owner.trial.endDate},404);
      await bill(1,409);
      if (index===3) {
        await act('free','declineTrial');
        const declined=await read('free');
        assert.equal(declined.trial.status,'declined');
        assert.equal(declined.opening,undefined);
        await bill(1,409);
      } else {
        const post=()=>api('free',path,{action:'startTrial',revision:owner.revision,data:{endDate:owner.trial.endDate}},null);
        assert.deepEqual((await Promise.all([post(),post()])).sort(),[200,409]);
      }
    }
    if (index!==3) {
      const {trial}=await read('free');
      assert.equal(trial.status,'active');assert.equal(trial.end-trial.start,45*day);
      await checkHomeTrial(q,tenantId,agreement);
      const {trial_at:storedStart}=await one('SELECT trial_at FROM dbo.lk_home_handovers WHERE agreement_id=@agreement',{agreement});
      assert.equal(storedStart.getTime(),trial.start);
      activated.add((paper?'paper':'simple')+'-'+(required?'paid':'deferred'));
      await bill(1);await bill(1);await bill(2);
      const {statement,opening}=await read('free');
      assert.deepEqual(opening,owner.opening);
      assert.equal(statement.length,2);
      assert.equal(statement[1].paid,required?48000:0);
      assert.equal(statement[1].total-statement[1].paid,required?0:48000);
      assert.equal(statement[1].receipts,0);
      if(index===1){
        assert.equal(statement[1].due.slice(0,10),date(1).slice(0,7)+'-05');
        assert.equal(statement[0].due.slice(0,10),date(2).slice(0,7)+'-05');
      }
      assert.equal(statement[0].paid,0);
      assert.equal(statement[0].total,48000);
      if(index===2){
        await q('UPDATE management_live_orders SET closed_at=SYSUTCDATETIME() WHERE tenant_id=@tenantId',{tenantId});
        assert.deepEqual((await read('free')).trial,trial);
        await q('UPDATE management_live_orders SET risk_hold=1 WHERE tenant_id=@tenantId',{tenantId});
        assert.equal((await read('free')).trial.status,'existing');
        await bill(3,403);
        await q('UPDATE management_live_orders SET risk_hold=0 WHERE tenant_id=@tenantId',{tenantId});
        assert.deepEqual((await read('free')).trial,trial);
        const start=await one('SELECT DATEDIFF(day,handed_at,trial_at) AS waited FROM lk_home_handovers WHERE agreement_id=@agreement',{agreement});
        assert.equal(start.waited,6);
        await api('free','test-billing/invoices/'+statement[1].id+'/issue',{});
        assert.deepEqual(await read('visitor'),initial);
        await q("UPDATE lk_home_handovers SET handed_at=DATEADD(day,-46,handed_at),trial_at=DATEADD(day,-46,trial_at) WHERE agreement_id=@agreement",{agreement});
        // The disposable clock change also moved the renter's own key date.
        const afterMove=await read('visitor');
        assert.deepEqual(afterMove,{...initial,handed:initial.handed-46*day,actions:[],rating:{submitted:false,until:initial.handed-32*day},revision:afterMove.revision});
        initial=afterMove;
        const ended=await read('free');
        assert.equal(ended.trial.status,'ended');
        assert.equal(ended.statement,undefined);
        assert.equal(ended.opening,undefined);
        assert.equal(ended.actions.includes('expressInterest'),false);
        assert.equal(ended.records.length,1);
        assert.equal(ended.records[0].id,statement[1].id);
        await act('free','keepRecords',{},404);
        await bill(3,409);
        assert.equal((await at('onboarding')).agreement.id,agreement);
        assert.equal((await one('SELECT COUNT(*) n FROM invoices WHERE agreementid=@agreement',{agreement})).n,2);
        await q('DELETE FROM management_billing_accounts WHERE tenant_id=@tenantId',{tenantId});
        await q('DELETE FROM management_live_orders WHERE tenant_id=@tenantId',{tenantId});
        console.log('LK_TRIAL_WINDOW=PASS late_acceptance full_term expired_no_draft records_retained');
      }
    }
    if(index===1) {
      const appointment=pick(await kit('free'));
      await kit('free',{action:'stopHome',id:assigned,revision:appointment.revision});
      assert.ok((await api('broker','/broker-desk')).items.some(entry=>entry.id===id));
      await act('broker','reportUnpaid',missing);
      assert.ok((await read('free')).fee.unpaid);
      assert.equal((await read('free')).fee.receipt,undefined);
    }
    const close=async()=>{
      await q(`UPDATE agreements SET status='closed',closed_at=SYSUTCDATETIME(),closed_by=@actor
        WHERE id=@agreement`,{actor:free.id,agreement});
      const history=await read('free');
      assert.equal(history.onboardingId,undefined);
      assert.equal(history.trial,undefined);
      assert.equal(history.step,'closed');
      initial=await read('visitor');
      assert.equal(initial.step,'closed');
      assert.equal(initial.fee,undefined);
      const brokerFee=(await read('broker')).fee;
      if(index===1){
        // The closed lease keeps a shared ledger. Only the sender retains the private photo link.
        const shortfall=brokerFee.dispute.history.find(h=>h.kind==='shortfall');
        assert.ok(shortfall.photo);
        assert.equal(history.fee.dispute.history.find(h=>h.kind==='shortfall').photo,undefined);
        await act('free','caseImage',{photo:shortfall.photo},404);
        delete shortfall.photo;
      }
      assert.deepEqual(brokerFee,history.fee);
    };
    if (index===3) {
      await close();
      const filing=await act('free','openDispute',{reason:'terms'});
      const review=(action,revision,data={})=>api('staff','/fee-reviews',{id:filing.fee.dispute.id,action,revision,data});
      await review('claim',(await review('inspect',0)).revision);
      await act('broker','addEvidence',{text:'The agreed fee is 46,000.\nSee the corrected appointment.'});
      await review('adjustFee',(await review('inspect',0)).revision,{text:'Both parties agree',newFee:46000});
      const corrected=(await read('free')).fee;
      assert.equal(corrected.original,48000);assert.equal(corrected.remaining,46000);
      assert.equal(corrected.paid,0);assert.equal(corrected.receipt,undefined);
      await act('free','acknowledgeFinding');
      await act('broker','acknowledgeFinding');
      console.log('LK_FEE_CORRECTION_SQL=PASS before_payment no_false_credit');
    }
    // Reserve the last handover for a part payment, contested balance and independent decision.
    if(index===6){
      const partial={amount:20000,reference:'TX-201',method:'transfer',image:clearer};
      await act('free','sendSlip',{...partial,reference:'EXAMPLE-DEP-'+index},409);
      await act('free','sendSlip',partial);
      const version=(await read('broker')).revision;
      const credit=()=>api('broker','/'+id+'/fee-evidence',{revision:version,action:'matchCredit',data:creditProof(20000,'TX-201',partBank)},null);
      assert.deepEqual((await Promise.all([credit(),credit()])).sort(),[200,409]);
      const bill=(await read('free')).fee;
      assert.equal(bill.remaining,28000);assert.equal(bill.credits.length,1);
      await act('free','sendSlip',{...partial,reference:'tx-201'},409);
      await act('free','sendSlip',{...partial,reference:'TX-202'},409);
      const claim=await act('broker','reportUnpaid',missing);
      await act('broker','reportUnpaid',{},404);
      const caseId=claim.fee.dispute.id;
      await act('broker','rateService',{score:5});
      await act('free','acknowledgeCase');
      await act('broker','addEvidence',{text:'Period covered by redacted bank letter',image});
      const reply=await act('free','addEvidence',{text:'Please review the balance.'});
      assert.ok(!reply.fee.dispute.history.some(h=>h.photo));
      const proof=(await read('broker')).fee.dispute.history.find(h=>h.kind==='evidence'&&h.photo).photo;
      await act('free','caseImage',{photo:proof},404);
      assert.ok((await api('broker',path,{action:'caseImage',revision:(await read('broker')).revision,data:{photo:proof}})).image);
      assert.equal(reply.fee.dispute.id,caseId);
      assert.ok(!JSON.stringify(reply).includes(image.slice(0,60)));
      await act('visitor','caseImage',{photo:proof},404);
      await api('visitor','/fee-reviews?offset=0',undefined,404);
      const queue=await api('staff','/fee-reviews?offset=0');
      assert.ok(queue.items.some(item=>item.id===caseId));
      const action=(name,revision,data={},expected=200)=>api('staff','/fee-reviews',
        {id:caseId,revision,action:name,data},expected);
      const first=await action('inspect',0);
      assert.equal(first.credits,undefined);
      await action('image',first.revision,{photo:proof},404);
      await action('claim',first.revision);
      await action('claim',first.revision,{},409);
      const assignedCase=await action('inspect',0);
      assert.equal(assignedCase.remaining,28000);
      assert.ok((await action('image',assignedCase.revision,{photo:proof})).image);
      await action('confirm',assignedCase.revision,{text:'Partial payment verified. Balance remains due.'});
      const decided=await read('free');
      assert.equal(decided.fee.dispute.stage,'confirmed');
      assert.equal(decided.fee.dispute.assigned,'Profile reviewer');
      assert.equal(decided.fee.dispute.appealBy,undefined);
      await act('free','acknowledgeFinding');
      assert.equal((await read('broker')).fee.dispute.appealBy,undefined);
      await act('broker','acknowledgeFinding');
      assert.ok((await read('free')).fee.dispute.appealBy);
      await act('free','appealCase',{text:'Please check the introduction record.'});
      await action('inspect',0,{},404);
      assert.deepEqual(await read('visitor'),initial);
      initial=await act('visitor','rateService',{score:3});
      assert.equal(initial.fee,undefined);
      await act('visitor','rateService',{score:1},404);
      console.log('LK_PARTIAL_FEE_SQL=PASS receipt_replay unpaid_case neutral_review appeal_isolation independent_renter');
    }
    const slip={method:paper?'deposit':'transfer',reference:'EXAMPLE-FEE-'+index,image};
    await act('free','sendSlip',{...slip,image:'invalid'},400);
    if (index!==0) {await act('free','sendSlip',{...slip,reference:'EXAMPLE-FEE-0'},409);}
    await act('free','sendSlip',slip);
    assert.equal((await read('broker')).fee.status,'checking');
    if (index===2) {
      await act('broker','reportMismatch');
      await act('free','sendSlip',slip,409);
      await act('free','sendSlip',{...slip,image:clearer});
      assert.equal((await read('broker')).fee.reference,slip.reference);
      assert.equal((await one('SELECT COUNT(*) n FROM lk_fee_corrections WHERE agreement_id=@agreement',{agreement})).n,1);
      process.env.PROPERTY_RENTAL_OFFERS_ENABLED='true';
    } else if (index===1) {
      await act('broker','reportMismatch');
      await act('free','sendSlip',{...slip,reference:'CORRECTED-01'});
    }
    const load=who=>api(who,path,{action:'showSlip',revision:'untrusted',data:{}},404);
    await load('visitor');
    await api('broker',path,{action:'showSlip',revision:(await read('broker')).revision,data:{}},404);
    const photo=await api('free',path,{action:'showSlip',revision:(await read('free')).revision,data:{}});
    assert.ok((await one("SELECT JSON_VALUE(details,'$.proofReads[0].actor') AS actor FROM lk_home_handovers WHERE agreement_id=@agreement",{agreement})).actor);
    assert.equal((await sharp(Buffer.from(photo.image,'base64')).metadata()).format,'jpeg');
    await act('broker','matchCredit',{amount:47000,received:true},400);
    const revision=(await read('broker')).revision;
    const creditRef=(await read('broker')).fee.reference;
    if(index===6){await act('broker','matchCredit',creditProof(28000,creditRef,partBank),409);}
    if(index===0){
      const dispute=await act('free','openDispute',{reason:'reference'});
      const review=(action,revision,data={},expected)=>api('staff','/fee-reviews',{id:dispute.fee.dispute.id,action,revision,data},expected);
      await review('claim',(await review('inspect',0)).revision);
      const assigned=await review('inspect',0);
      const record={text:'Checked a separate bank record',amount:48000,reference:creditRef,creditedOn:now.toISOString().slice(0,10)};
      await review('verifyCredit',assigned.revision,{...record,image},409);
      await review('verifyCredit',assigned.revision,{...record,image:bank});
      await review('verifyCredit',assigned.revision,{...record,image:bank},409);
      assert.equal((await read('free')).fee.receipt.confirmedBy,'reviewer');
      console.log('LK_SILENT_BROKER_SQL=PASS independent_evidence payer_image_rejected single_receipt');
    }else{
      const amount=index===6?28000:index===3?46000:48000;
      const settle=()=>api('broker','/'+id+'/fee-evidence',{action:'matchCredit',data:creditProof(amount,creditRef),revision},null);
      assert.deepEqual((await Promise.all([settle(),settle()])).sort(),[200,409]);
    }
    const paid=await read('broker');
    if(index===0){
      const current=await read('free');
      assert.ok(current.actions.includes('expressInterest'));
      assert.equal(current.trialChoice,undefined);
      await act('broker','expressInterest',{},404);
      await act('visitor','keepRecords',{},404);
      await act('free','expressInterest',{charge:true},400);
      const revision=current.revision;
      const save=action=>api('free',path,{action,revision,data:{}},null);
      assert.deepEqual((await Promise.all([save('expressInterest'),save('keepRecords')])).sort(),[200,409]);
      if((await read('free')).trialChoice.value==='records'){await act('free','expressInterest');}
      const saved=await read('free');
      assert.equal(saved.trialChoice.value,'interest');
      assert.deepEqual(saved.trial,current.trial);
      assert.deepEqual(await read('broker'),paid);
      assert.deepEqual(await read('visitor'),initial);
      assert.equal(saved.planPreview,undefined);
      const flag=process.env.LK_OWNER_PLAN_REVIEW_ENABLED;
      process.env.LK_OWNER_PLAN_REVIEW_ENABLED='true';
      try {
        const quote=await read('free');
        assert.equal(quote.planPreview.monthly,750);
        assert.equal(quote.planPreview.trialEnd,saved.trial.end);
        assert.equal(quote.planPreview.selected,false);
        const action='saveOwnerPlan',data={acknowledged:true};
        await act('broker',action,data,404);
        await act('visitor',action,data,404);
        await act('free',action,{...data,charge:true},400);
        await act('free',action,{acknowledged:false},400);
        const confirm={action,revision:quote.revision,data};
        const order=await one(`INSERT dbo.management_live_orders(id,tenant_id,actor_id,merchant_id,product_id,price_id,quantity,inventory_hash)
          OUTPUT inserted.id VALUES(NEWID(),@tenantId,@actor,'sample','sample','sample',1,REPLICATE('1',64))`,{tenantId,actor:free.id});
        try {
          assert.equal((await read('free')).planPreview,undefined);
          await api('free',path,confirm,409);
        } finally {
          await q('DELETE dbo.management_live_orders WHERE tenant_id=@tenantId AND id=@orderId',{tenantId,orderId:order.id});
        }
        const accept=()=>api('free',path,confirm,null);
        assert.deepEqual((await Promise.all([accept(),accept()])).sort(),[200,409]);
        const selectedPlan=await read('free');
        assert.equal(selectedPlan.planPreview.selected,true);
        assert.deepEqual(selectedPlan.trial,current.trial);
        assert.deepEqual(await read('broker'),paid);
        assert.deepEqual(await read('visitor'),initial);
        assert.deepEqual(await freeState(),{accounts:0,commands:0});
      } finally {
        if(flag===undefined){delete process.env.LK_OWNER_PLAN_REVIEW_ENABLED;}else{process.env.LK_OWNER_PLAN_REVIEW_ENABLED=flag;}
      }
      assert.deepEqual(await read('free'),saved);
      const second=saved.statement[0],billPath='test-billing/invoices/'+second.id;
      const remind='test-reminders/invoices/'+second.id+'/send-reminder';
      await api('free',remind,{},409);
      await api('free',billPath+'/issue',{});
      await api('owner',remind,{},404);
      const records=await act('free','keepRecords');
      assert.equal(records.trialChoice.value,'records');
      assert.equal((await one("SELECT JSON_QUERY(details,'$.trialChoice.selection') AS preview FROM dbo.lk_home_handovers WHERE agreement_id=@agreement",{agreement})).preview,null);
      console.log('LK_OWNER_PLAN_REVIEW_ENABLED=PASS owner_only duplicate_denied pending_checkout_blocked records_only no_billing');
      assert.deepEqual(records.trial,current.trial);
      // Only the proof-storage boundary is simulated. Decisions and receipts
      // run through the real billing endpoints with the owner's session.
      const submit=async amount=>q(`INSERT dbo.payments(tenant_id,invoiceid,propertyid,renteeid,amount,status,submitted_by,submitted_at)
         SELECT tenant_id,id,propertyid,renteeid,@amount,'pending',renteeid,SYSUTCDATETIME() FROM dbo.invoices
         WHERE id=@invoice AND tenant_id=@tenantId;
         UPDATE dbo.invoices SET status='verification_pending' WHERE id=@invoice AND tenant_id=@tenantId`,
        {tenantId,invoice:second.id,amount});
      await submit(18000);
      await api('free',remind,{},409);
      assert.equal(reminders.length,0);
      const waiting=await read('free');
      assert.equal(waiting.statement[0].awaiting,1);
      assert.equal(waiting.statement[0].paid,0);
      assert.equal(waiting.actions.includes('expressInterest'),false);
      await api('free',path,{action:'expressInterest',revision:records.revision,data:{}},409);
      await api('free',billPath+'/verify-payment',{approved:false,notes:'Please send a clearer transfer slip.'});
      const corrected=await read('free');
      assert.equal(corrected.statement[0].correction,1);
      assert.equal(corrected.statement[0].receipts,0);
      assert.equal(corrected.actions.includes('expressInterest'),false);
      await submit(18000);
      await api('free',billPath+'/verify-payment',{approved:true});
      const partial=await read('free');
      assert.equal(partial.statement[0].paid,18000);
      assert.equal(partial.statement[0].receipts,1);
      assert.equal(partial.statement[0].correction,0);
      assert.equal(partial.trialChoice.value,'records');
      const delivery=await api('free',remind,{});
      assert.equal(delivery.outstandingBalance,30000);
      assert.equal(reminders[0].to,users.visitor.email);
      assert.match(reminders[0].text,/Outstanding balance: 30000[.]00/);
      assert.ok((await read('free')).statement[0].reminded);
      await submit(30000);
      await api('free',billPath+'/verify-payment',{approved:true});
      await api('free',remind,{},409);
      const settled=await read('free');
      assert.equal(settled.statement[0].receipts,2);
      assert.equal(settled.statement[0].paid,48000);
      assert.equal(settled.statement[0].status,'paid');
      assert.equal(reminders.length,1);
      assert.deepEqual(await freeState(),{accounts:0,commands:0});
      firstHome={act,read};
      console.log('LK_RENT_MANAGEMENT=PASS interest records_only no_charge corrected_proof partial two_receipts captured_reminder cross_workspace_denied');
    }
    if (index===1) {
      const flag=process.env.LK_OWNER_PLAN_REVIEW_ENABLED;
      process.env.LK_OWNER_PLAN_REVIEW_ENABLED='true';
      try {
        // Real concurrent trials. An interest click alone must not increase the quote.
        const first=await firstHome.act('free','expressInterest');
        const second=await act('free','expressInterest');
        assert.equal(first.planPreview.monthly,750);
        assert.equal(second.planPreview.monthly,750);
        const action='saveOwnerPlan',data={acknowledged:true};
        await firstHome.act('free',action,data);
        await api('free',path,{action,revision:second.revision,data},409);
        const selected=await act('free',action,data);
        assert.equal(selected.planPreview.homes,2);
        assert.equal(selected.planPreview.monthly,900);
        assert.equal((await firstHome.read('free')).planPreview.monthly,900);
        await close();
        assert.equal((await firstHome.read('free')).planPreview.monthly,750);
        await firstHome.act('free','keepRecords');
        assert.deepEqual(await freeState(),{accounts:0,commands:0});
        console.log('LK_OWNER_PLAN_PORTFOLIO=PASS two_homes stale_price_blocked closed_home_excluded no_billing');
      } finally {
        if(flag===undefined){delete process.env.LK_OWNER_PLAN_REVIEW_ENABLED;}else{process.env.LK_OWNER_PLAN_REVIEW_ENABLED=flag;}
      }
    }
    assert.equal((await read('free')).fee.receipt.id,paid.fee.receipt.id);
    if(index===2){
      await act('free','rateService',{score:4},404);
      assert.equal((await read('broker')).fee.scores,undefined);
    }else if(index===6){
      assert.equal(paid.fee.dispute.stage,'settled');
      assert.equal(paid.fee.remaining,0);
      assert.equal(paid.fee.credits.length,2);
      assert.equal(paid.fee.scores,undefined);
      assert.deepEqual((await act('free','rateService',{score:4})).fee.scores,{owner:4,broker:5});
    }else{
      await act('free','rateService',{score:4});
      assert.equal((await read('broker')).fee.scores,undefined);
      assert.deepEqual((await act('broker','rateService',{score:5})).fee.scores,{owner:4,broker:5});
    }
    assert.deepEqual(await read('visitor'),initial);
    assert.deepEqual(await freeState(),{accounts:0,commands:0});
    if(index===2) {
      // A pending checkout gives no rights. Only the existing billing guard
      // may grant paid access. Exercise its sandbox branch, then clean up.
      const prior=process.env.MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS;
      await pending();
      try {
        await bill(3,409);
        process.env.MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS=prior+','+tenantId;
        await bill(3,403);
        await q(`UPDATE management_billing_accounts SET subscription_status='active',initial_payment_verified=1,
          paid_through=DATEADD(day,30,SYSUTCDATETIME()) WHERE tenant_id=@tenantId`,{tenantId});
        const paidHome=await read('free');
        assert.equal(paidHome.trial.status,'existing');
        assert.ok(!paidHome.actions.includes('startTrial'));
        assert.equal((await bill(3)).created.length,1);
        console.log('LK_VERIFIED_PLAN=PASS pending_blocked paid_allowed no_second_trial');
      } finally {
        process.env.MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS=prior;
        await q('DELETE FROM management_billing_accounts WHERE tenant_id=@tenantId',{tenantId});
      }
    }
    console.log('LK_ORDINARY_HOME=PASS',paper?'manual':'provider_boundary',required?'required':'deferred',index===3?'declined':'trial');
  }
  return [...activated].sort();
}

export async function ordinaryScreens(open,errors) {
  const click=async(page,selector)=>{
    await page.bringToFront();
    await page.waitForSelector(selector,{visible:true});
    await page.focus(selector);await page.keyboard.press('Enter');
  };
  const owner=await open('principal',1180);
  await owner.waitForSelector('[data-keys=give] input[name=complete]');
  assert.match(await owner.$eval('[data-keys=give] dl',el=>el.innerText),/Confirmed/);
  await owner.click('[data-keys=give] input[name=complete]');
  await click(owner,'[data-key=give]');
  await owner.waitForSelector('[data-keys=receive]');
  const renter=await open('applicant',360);
  await click(renter,'[data-key=receive]');
  await renter.waitForSelector('[data-keys=confirm]');
  assert.match(await renter.$eval('[data-keys]',el=>el.innerText),/හිමිකරු/);
  assert.equal(await renter.$('[data-fee],[data-trial]'),null);
  await click(owner,'[data-keys] [data-refresh]');
  await owner.waitForSelector('[data-key=finish]');
  assert.match(await owner.$eval('[data-keys]',el=>el.innerText),/Harbour Rentals.*48,000/);
  await click(owner,'[data-key=finish]');
  await owner.waitForSelector('[data-trial=offered]');
  const funds=page=>page.$$eval('[data-opening-statement] dd',els=>els.map(el=>el.innerText));
  assert.deepEqual(await funds(owner),['Rs. 100,000','Rs. 48,000']);
  await click(owner,'[data-trial-start]');
  await owner.waitForSelector('[data-trial=active]');
  await click(owner,'[data-make-draft]');
  await owner.waitForFunction(()=>document.querySelector('[data-trial=active]')?.innerText.includes('Balance Rs. 0'));
  const mobile=await open('principal',360,undefined,'si');
  await mobile.waitForSelector('[data-rent-period]');
  assert.deepEqual(await funds(mobile),['Rs. 100,000','Rs. 48,000']);
  assert.match(await mobile.$eval('[data-rent-period]',el=>el.innerText),/ශේෂය Rs. 0/);
  for(const page of [renter,owner,mobile]){
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  assert.deepEqual(errors,[]);
  console.log('LK_ORDINARY_BROWSER=PASS owner_desktop renter_mobile keys fee_warning explicit_opt_in statement_en_si');
}
