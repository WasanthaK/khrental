// Real customer routes, disposable server only. No external providers or mail.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createMonthlyBillingRouter} from '../src/api/platform/monthlyBillingRouter.js';

export async function ordinaryChecks({app,origin,users,q,one,screens}) {
  const free=users.free,tenantId=free.tenantId;
  app.use('/api/billing',createMonthlyBillingRouter());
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
  const broker=(await one("SELECT public_id AS id FROM lk_broker_profiles WHERE actor_id=@actor",{actor:users.broker.id})).id;
  const {id:templateId}=await one(`INSERT agreement_templates(tenant_id,name,content) OUTPUT inserted.id
    VALUES(@tenantId,'Home agreement','<p>{{premises}} · {{monthlyRent}} · {{renteeName}}</p>')`,{tenantId});
  const day=86400000,now=new Date(),future=n=>new Date(now.getTime()+day*n).toISOString();
  const date=n=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+n,1)).toISOString().slice(0,10);
  const image=(await sharp({create:{width:400,height:200,channels:3,background:'#efeefe'}}).jpeg().toBuffer()).toString('base64');
  for (const [index,paper,required] of [[0,false,true],[1,true,false],[2,false,false],[3,true,true]]) {
    const name='Ordinary house '+index;
    await api('free','platform/query',{table:'properties',action:'insert',payload:{name,address:'Example street',
      country_code:'LK',propertytype:'house',status:'inactive',checklistitems:['Inspect rooms'],rentalvalues:{rent:48000,listingCategory:'residential'}}});
    const {id:home}=await one('SELECT id FROM properties WHERE tenant_id=@tenantId AND name=@name',{tenantId,name});
    const pick=r=>r.placements.items.find(item=>item.id===assigned);
    const appointed=await kit('free',{action:'appoint',broker,property:home,fee:48000,agree:true,days:30});
    const assigned=appointed.placements.items.find(item=>item.name===name).id;
    const invite=pick(await kit('broker'));
    await kit('broker',{action:'acceptHome',id:assigned,revision:invite.revision,headline:name,locationLabel:'Colombo'});
    const accepted=pick(await kit('free'));
    await kit('free',{action:'publishHome',id:assigned,revision:accepted.revision});
    const {listingId}=await one('SELECT public_id AS listingId FROM public_listing_preferences WHERE property_id=@home',{home});
    const {id}=await api('visitor','/',{listingId,placementId:assigned,country:'LK',consent:true,
      message:'Could I see this home?',requestId:randomUUID()},201);
    const path='/'+id+'/coordination';
    const read=async who=>(await api(who,path)).view;
    const act=async(who,action,data={},expected=200)=>{
      const result=await api(who,action==='sendSlip'?'/'+id+'/fee-slip':path,
        {action,revision:(await read(who)).revision,data},expected);
      return result?.view;
    };
    const task=(who,route,action,version,data={})=>api(who,'/'+id+'/'+route,{action,version,requestId:randomUUID(),...data});
    await act('broker','viewing',{action:'propose',version:0,requestId:randomUUID(),startsAt:future(1),endsAt:future(1.04),instructions:'Meet outside'});
    await task('visitor','viewing','accept',1);
    // Move only the disposable appointment into the past.
    await q('UPDATE property_viewings SET starts_at=DATEADD(hour,-3,SYSUTCDATETIME()),ends_at=DATEADD(hour,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id});
    await act('broker','viewing',{action:'complete',version:2,requestId:randomUUID()});
    await task('visitor','application','submit',0,{moveInDate:date(1),occupants:2,termMonths:12,statement:'Request a one year lease',consent:true});
    await act('broker','recommend',{result:'proceed'});
    await task('free','application','accept',1,{note:'Application approved'});
    await task('free','offer','issue',0,{rent:'48000',deposit:'100000',unitId:null,fees:'0',firstRentBeforeKeys:required,
      applicationVersion:2,terms:'One year lease',offerUntil:future(2),holdUntil:future(5),startDate:date(1),endDate:date(13)});
    await task('visitor','offer','accept',1,{consent:true});
    await act('broker','proposeDraft',{templateId,checklist:'ready'});
    const {preparation}=await api('free','/'+id+'/offer');
    assert.equal(preparation.ready,true);
    const linked=await task('free','offer','agreement',2,{templateId,proposal:preparation.proposal});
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
      await at('first-rent',{received:true,amount:'48000.00',reference:'EXAMPLE-RENT-'+index});
    }
    assert.equal((await read('free')).phase,'handover');
    await at('activate',{});
    const ready=await read('free');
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
      const before=await read('free');
      assert.equal(before.due,48000);assert.equal(before.trial,null);
      assert.equal((await one('SELECT fee FROM lk_home_handovers WHERE agreement_id=@agreement',{agreement})).fee,null);
      const post=()=>api('free',path,{action:'confirmHandover',data:{fee:48000},revision:before.revision},null);
      assert.deepEqual((await Promise.all([post(),post()])).sort(),[200,409]);
    }
    const initial=await read('visitor');
    assert.equal(initial.step,'done');
    assert.doesNotMatch(JSON.stringify(initial),/fee|trial|broker|score|reference|receipt/i);
    const bill=(month,expected=200)=>api('free','billing/monthly-invoices',{agreementId:agreement,billingPeriod:date(month).slice(0,7)},expected);
    if (index===2) {
      // Advance only this fixture's handover, keeping the database clock authoritative.
      await q("UPDATE lk_home_handovers SET handed_at=DATEADD(day,-6,handed_at) WHERE agreement_id=@agreement",{agreement});
    }
    const owner=await read('free');
    assert.equal(owner.fee.status,'due');
    if (index!==0) {
      assert.equal(owner.trial.status,'offered');
      await act('visitor','startTrial',{endDate:owner.trial.endDate},404);
      await act('broker','startTrial',{endDate:owner.trial.endDate},404);
      await bill(1,409);
      if (index===3) {
        await act('free','declineTrial');
        assert.equal((await read('free')).trial.status,'declined');
        await bill(1,409);
      } else {
        const post=()=>api('free',path,{action:'startTrial',revision:owner.revision,data:{endDate:owner.trial.endDate}},null);
        assert.deepEqual((await Promise.all([post(),post()])).sort(),[200,409]);
      }
    }
    if (index!==3) {
      const {trial}=await read('free');
      assert.equal(trial.status,'active');assert.equal(trial.end-trial.start,45*day);
      await bill(1);await bill(1);await bill(2);
      const {statement}=await read('free');
      assert.equal(statement.length,2);
      assert.equal(statement[1].paid,required?48000:0);
      assert.equal(statement[0].paid,0);
      assert.equal(statement[0].total,48000);
      if(index===2){
        const start=await one('SELECT DATEDIFF(day,handed_at,trial_at) AS waited FROM lk_home_handovers WHERE agreement_id=@agreement',{agreement});
        assert.equal(start.waited,6);
        await q("UPDATE lk_home_handovers SET handed_at=DATEADD(day,-46,handed_at),trial_at=DATEADD(day,-46,trial_at) WHERE agreement_id=@agreement",{agreement});
        const ended=await read('free');
        assert.equal(ended.trial.status,'ended');
        assert.equal(ended.statement,undefined);
        await bill(3,409);
        assert.equal((await at('onboarding')).agreement.id,agreement);
        assert.equal((await one('SELECT COUNT(*) n FROM invoices WHERE agreementid=@agreement',{agreement})).n,2);
        console.log('LK_TRIAL_WINDOW=PASS late_acceptance full_term expired_no_draft records_retained');
      }
    }
    if(index===1) {
      await act('broker','reportUnpaid');
      assert.ok((await read('free')).fee.unpaid);
      assert.equal((await read('free')).fee.receipt,undefined);
    }
    const slip={method:paper?'deposit':'transfer',reference:'EXAMPLE-FEE-'+index,image};
    await act('free','sendSlip',{...slip,image:'invalid'},400);
    await act('free','sendSlip',slip);
    assert.equal((await read('broker')).fee.status,'checking');
    if (index===2) {
      await act('broker','reportMismatch');
      await act('free','sendSlip',slip,409);
      await act('free','sendSlip',{...slip,reference:'CORRECTED-02'});
    }
    const load=who=>api(who,path,{action:'showSlip',revision:'untrusted',data:{}},404);
    await load('visitor');
    const photo=await api('broker',path,{action:'showSlip',revision:(await read('broker')).revision,data:{}});
    assert.equal((await sharp(Buffer.from(photo.image,'base64')).metadata()).format,'jpeg');
    await act('broker','matchCredit',{amount:47000,received:true},400);
    const paid=await act('broker','matchCredit',{amount:48000,received:true});
    assert.equal((await read('free')).fee.receipt.id,paid.fee.receipt.id);
    await act('free','rateService',{score:4});
    assert.equal((await read('broker')).fee.scores,undefined);
    assert.deepEqual((await act('broker','rateService',{score:5})).fee.scores,{owner:4,broker:5});
    assert.deepEqual(await read('visitor'),initial);
    assert.deepEqual(await freeState(),{accounts:0,commands:0});
    console.log('LK_ORDINARY_HOME=PASS',paper?'manual':'provider_boundary',required?'required':'deferred',index===3?'declined':'trial');
  }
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
  assert.match(await owner.$eval('[data-keys]',el=>el.innerText),/Sample Broker.*48,000/);
  await click(owner,'[data-key=finish]');
  await owner.waitForSelector('[data-trial=offered]');
  await click(owner,'[data-trial-start]');
  await owner.waitForSelector('[data-trial=active]');
  await click(owner,'[data-make-draft]');
  await owner.waitForFunction(()=>document.querySelector('[data-trial=active]')?.innerText.includes('Balance Rs. 0'));
  assert.equal(await renter.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  console.log('LK_ORDINARY_BROWSER=PASS owner_desktop renter_mobile keys fee_warning explicit_opt_in');
}
