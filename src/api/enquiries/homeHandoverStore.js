import sharp from 'sharp';
import {exact,guard,sameId} from './coordination.js';
import {ownerPlanPreview} from './ownerPlanPreview.js';
import {advanceHandover,handoverView,trialView} from './homeHandover.js';
import {rehearsalExists} from '../leaseRehearsal.js';

const one=async(q,sql,params)=>(await q(sql,params))[0];
const iso=value=>value?new Date(value).toISOString().slice(0,-1):null;

export async function safePhoto(value) {
  guard(typeof value==='string'&&value.length<=220000&&/^[A-Za-z0-9+/]+={0,2}$/.test(value),400);
  try {
    const photo=sharp(Buffer.from(value,'base64'),{limitInputPixels:3000000,failOn:'warning'});
    const meta=await photo.metadata();
    guard(meta.format==='jpeg'&&meta.width>=120&&meta.height>=80,400);
    // Never serve original bytes, metadata or user-provided file types.
    const result=await photo.rotate().resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer();
    guard(result.length<=180000,400);
    return result;
  } catch {guard(false,400);}
}

const schema=async q=>one(q,`SELECT OBJECT_ID('dbo.lk_move_in_slips','U') AS ready`);

async function occupied(q,key,checkWrite) {
  // Use the invoice writer's authority. Pending checkout alone grants no rights.
  let covered;
  try {covered=await checkWrite(key.tenant)===true;}
  catch (error) {
    if (error.code!=='MANAGEMENT_READ_ONLY') {throw error;}
    covered=true;
  }
  const used=await one(q,`SELECT TOP (1) trial_at FROM dbo.lk_home_handovers WITH(UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenant AND property_id=@home AND trial_at IS NOT NULL`,key);
  return {covered,used:!!used};
}

// Match each bank transaction once. A combined credit has one image and two allocations.
// Never return the ledger reference to the payer or use a photo as a ledger entry.
async function moveCredits(q,key,lease,required) {
  const deposits=await q(`SELECT id,amount FROM dbo.tenancy_deposit_transactions WITH(HOLDLOCK)
    WHERE tenant_id=@tenant AND agreement_id=@agreement AND transaction_type='security_deposit'
      AND status='received' AND amount>0 ORDER BY id`,key);
  const rent=required&&await one(q,`SELECT TOP (1) id,JSON_VALUE(metadata,'$.depositId') AS depositId,
      TRY_CONVERT(decimal(18,2),JSON_VALUE(metadata,'$.combinedTotal')) AS total
    FROM dbo.tenancy_lifecycle_events WITH(HOLDLOCK)
    WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='first_rent_confirmed'
      AND TRY_CONVERT(decimal(18,2),JSON_VALUE(metadata,'$.amount'))=@rent`,{...key,rent:lease.rentamount});
  const credits=deposits.map(d=>({key:d.id,kind:'deposit',amount:Number(d.amount)}));
  if (required) {
    guard(rent,409);
    if (rent.depositId) {
      const match=credits.find(item=>sameId(item.key,rent.depositId));
      guard(match&&Math.round(rent.total*100)===Math.round(match.amount*100)+Math.round(lease.rentamount*100),409);
      Object.assign(match,{kind:'combined',deposit:match.amount,rent:Number(lease.rentamount),amount:Number(rent.total)});
    } else {credits.push({key:rent.id,kind:'rent',amount:Number(lease.rentamount)});}
  }
  return credits;
}

async function saveMoveEvidence(q,key,prev,state,body) {
  if (body.action==='sendMoveSlip') {
    const {kind,amount}=body.data;
    const {reference,method,revision,key:credit}=state.move;
    const args={...key,reference,method,revision,credit,kind,amount:amount.toFixed(2)};
    if (kind!=='rent') {
      guard(await one(q,`SELECT id FROM dbo.tenancy_deposit_transactions
        WHERE tenant_id=@tenant AND agreement_id=@agreement AND id=@credit AND status='received'
          AND UPPER(payment_reference)=UPPER(@reference)`,args),409);
    }
    if (kind!=='deposit') {
      guard(await one(q,`SELECT id FROM dbo.tenancy_lifecycle_events
        WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='first_rent_confirmed'
          AND JSON_VALUE(metadata,'$.digest')=CONVERT(varchar(64),HASHBYTES('SHA2_256',UPPER(CONVERT(nvarchar(255),@reference))),2)`,args),409);
    }
    await q(`INSERT dbo.lk_move_in_slips(agreement_id,revision,kind,method,reference,amount,image)
      VALUES(@agreement,@revision,@kind,@method,@reference,@amount,@image)`,{...args,image:await safePhoto(body.data.image)});
  } else if (['confirmMoveCredit','returnMoveSlip'].includes(body.action)) {
    guard(await one(q,`UPDATE dbo.lk_move_in_slips SET checked_at=SYSUTCDATETIME(),matched=@matched
      OUTPUT INSERTED.revision WHERE agreement_id=@agreement AND revision=@revision AND checked_at IS NULL`,
    {...key,revision:prev.move.revision,matched:body.action==='confirmMoveCredit'}),409);
  }
}

// Snapshot only confirmed move-in funds. A combined slip already includes the
// contract rent. Neither the deposit nor the slip is an extra invoice credit.
const openingFunds=(q,key,rent)=>one(q,`SELECT
    COALESCE(SUM(CASE s.kind WHEN 'deposit' THEN s.amount WHEN 'combined' THEN s.amount-@rent ELSE 0 END),0) AS deposit,
    COALESCE(SUM(CASE s.kind WHEN 'rent' THEN s.amount WHEN 'combined' THEN @rent ELSE 0 END),0) AS firstRent
  FROM dbo.lk_home_handovers h JOIN dbo.lk_move_in_slips s ON s.agreement_id=h.agreement_id
  WHERE h.tenant_id=@tenant AND h.property_id=@home AND h.agreement_id=@agreement
    AND h.principal=@principal AND h.renter=@renter AND h.handed_at IS NOT NULL AND s.matched=1`,{...key,rent});

const statement=(q,key)=>q(`SELECT i.id,i.billingperiod AS period,i.status,i.totalamount AS total,i.duedate AS due,
    i.reminderdate AS reminded, ISNULL(pay.paid,0) AS paid,ISNULL(pay.awaiting,0) AS awaiting,
    CASE WHEN lastPayment.status='rejected' AND i.totalamount>ISNULL(pay.paid,0) THEN 1 ELSE 0 END AS correction,
    (SELECT COUNT(*) FROM dbo.payment_receipts r WHERE r.invoice_id=i.id AND r.tenant_id=i.tenant_id) AS receipts
    FROM dbo.invoices i
    OUTER APPLY (SELECT SUM(CASE WHEN p.status='verified' THEN p.amount ELSE 0 END) AS paid,
      COUNT(CASE WHEN p.status='pending' THEN 1 END) AS awaiting
      FROM dbo.payments p WHERE p.invoiceid=i.id AND p.tenant_id=i.tenant_id) pay
    OUTER APPLY (SELECT TOP (1) p.status FROM dbo.payments p
      WHERE p.invoiceid=i.id AND p.tenant_id=i.tenant_id ORDER BY p.createdat DESC,p.id DESC) lastPayment
    WHERE i.tenant_id=@tenant AND i.propertyid=@home AND i.agreementid=@agreement AND i.renteeid=@renter
    ORDER BY i.billingperiod DESC,i.id`,key);

// The caller holds the handover lock. Keep the audit trail out of the customer projection.
// Viewing a file must not invalidate a payment or lease revision.
export async function readProof(q,key,state,actor,kind,photo,image,now){
  guard(image);
  const log=[...(state.proofReads||[]),{actor,kind,photo,at:now}];
  guard(await one(q,`UPDATE dbo.lk_home_handovers
    SET details=JSON_MODIFY(details,'$.proofReads',JSON_QUERY(@log))
    OUTPUT inserted.revision WHERE agreement_id=@agreement AND revision=@revision`,
  {agreement:key.agreement,revision:state.version,log:JSON.stringify(log)}),409);
  return {image};
}

// Store a separately checked, redacted bank entry for each receipt. No other
// attachment in this case or payer's original slip can authorise a second credit.
export async function savePrivatePhoto(q,agreement,state,body){
  if(!body.data.image||!['matchCredit','verifyCredit','reportUnpaid','addEvidence'].includes(body.action)){return;}
  const image=await safePhoto(body.data.image);
  const encoded=image.toString('base64');
  if(['matchCredit','verifyCredit'].includes(body.action)){
    guard(!Object.values(state.caseImages||{}).includes(encoded),409);
    guard(!await one(q,`SELECT revision FROM dbo.lk_fee_slips WHERE agreement_id=@agreement AND image=@image
      UNION ALL SELECT revision FROM dbo.lk_fee_corrections WHERE agreement_id=@agreement AND image=@image`,{agreement,image}),409);
  }
  state.caseImages={...state.caseImages,[state.version]:encoded};
}

async function persist(q,key,prev,state,role,actor,body) {
  if (['expressInterest','keepRecords','saveOwnerPlan'].includes(body.action)) {
    guard(role==='owner'&&sameId(actor,key.principal));
    guard(await one(q,`UPDATE dbo.lk_home_handovers
      SET details=JSON_MODIFY(details,'$.trialChoice',JSON_QUERY(@choice))
      OUTPUT inserted.revision WHERE tenant_id=@tenant AND agreement_id=@agreement AND principal=@principal
        AND revision=@revision AND trial_at<=SYSUTCDATETIME() AND DATEADD(day,45,trial_at)>SYSUTCDATETIME()`,
    {...key,revision:prev.version,choice:JSON.stringify(state.trialChoice)}),409);
    return;
  }
  await savePrivatePhoto(q,key.agreement,state,body);
  const {handed,started,fee,...details}=state;
  const bind={...key,revision:state.version,previous:prev.version||0,details:JSON.stringify(details),
    handed:iso(handed),started:iso(started),fee:fee??null};
  const changed=await one(q,prev.version?
    `UPDATE dbo.lk_home_handovers SET details=@details,revision=@revision,fee=@fee,
      handed_at=CONVERT(datetime2(3),@handed,126),trial_at=CONVERT(datetime2(3),@started,126)
      OUTPUT inserted.revision WHERE tenant_id=@tenant AND agreement_id=@agreement AND revision=@previous`:
    `INSERT dbo.lk_home_handovers(tenant_id,property_id,agreement_id,enquiry_id,principal,renter,broker_id,revision,details)
      OUTPUT inserted.revision VALUES(@tenant,@home,@agreement,@id,@principal,@renter,@broker,@revision,@details)`,bind);
  guard(changed,409);
  await saveMoveEvidence(q,key,prev,state,body);
  if (body.action==='sendSlip') {
    const image=await safePhoto(body.data.image);
    const slip={...key,revision:state.version,image,method:state.method,reference:state.reference};
    guard(!await one(q,`SELECT TOP (1) revision FROM dbo.lk_move_in_slips
      WHERE agreement_id=@agreement AND UPPER(reference)=@reference`,slip),409);
    if(prev.credits?.length){
      const used=await q(`SELECT revision FROM dbo.lk_fee_slips WHERE agreement_id=@agreement AND image=@image
        UNION ALL SELECT revision FROM dbo.lk_fee_corrections WHERE agreement_id=@agreement AND image=@image`,slip);
      guard(!used.some(row=>prev.credits.some(c=>c.proof===row.revision)),409);
    }
    const original=await one(q,`SELECT agreement_id,revision,method FROM dbo.lk_fee_slips WITH(UPDLOCK,HOLDLOCK)
      WHERE broker_id=@broker AND reference=@reference`,slip);
    if (original) {
      guard(prev.mismatch&&prev.reference===slip.reference&&sameId(original.agreement_id,key.agreement)&&original.method===slip.method,409);
      guard(!await one(q,`SELECT revision FROM dbo.lk_fee_slips WHERE agreement_id=@agreement AND image=@image
        UNION ALL SELECT revision FROM dbo.lk_fee_corrections WHERE agreement_id=@agreement AND image=@image`,slip),409);
      await q(`INSERT dbo.lk_fee_corrections(agreement_id,revision,original_revision,image)
        VALUES(@agreement,@revision,@original,@image)`,{...slip,original:original.revision});
    } else {
      await q(`INSERT dbo.lk_fee_slips(agreement_id,revision,broker_id,reference,method,image)
        VALUES(@agreement,@revision,@broker,@reference,@method,@image)`,slip);
    }
  }
  // No broker evidence, scores, or trial data in the shared tenancy history.
  if (['sendCopy','acceptCopy','giveKeys','returnCopy','receiveKeys','confirmHandover'].includes(body.action)) {
    await q(`INSERT dbo.tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
      VALUES(@tenant,@agreement,@event,@actor,@summary)`,{...key,actor,event:'lk_'+body.action,
      summary:JSON.stringify({role,pages:state.pages,revision:state.version})});
  }
}

// Called only inside the enquiry store's verified serializable transaction.
export async function ordinaryHandover(q,{e,row,f,role,who,body,checkWrite,env}) {
  const tables=await schema(q);
  if (!tables.ready||typeof f.firstRentBeforeKeys!=='boolean') {return null;}
  const key={tenant:e.tenant_id,home:e.property_id,id:e.id,agreement:f.agreementId,renter:e.seeker_id};
  const lease=await one(q,`SELECT a.status,a.rentamount,a.depositamount,a.signature_status,a.startdate,
    linked.actor_user_id AS principal,
    CASE WHEN (a.signature_completed_at IS NOT NULL OR a.signeddate IS NOT NULL
      OR a.signature_status IN ('fully_signed','signed','complete','completed','signing_complete'))
      AND a.depositamount>=0 AND a.rentamount>0
      AND a.depositamount<=COALESCE((SELECT SUM(d.amount) FROM dbo.tenancy_deposit_transactions d WITH(HOLDLOCK)
        WHERE d.tenant_id=@tenant AND d.agreement_id=a.id AND d.transaction_type='security_deposit' AND d.status='received'),0)
      AND (JSON_VALUE(a.terms,'$.firstRentBeforeKeys')='false' OR EXISTS(
        SELECT 1 FROM dbo.tenancy_lifecycle_events ev WITH(HOLDLOCK) WHERE ev.tenant_id=@tenant
        AND ev.agreement_id=a.id AND ev.event_type='first_rent_confirmed'
        AND TRY_CONVERT(decimal(18,2),JSON_VALUE(ev.metadata,'$.amount'))=a.rentamount))
      AND EXISTS(SELECT 1 FROM dbo.tenancy_lifecycle_events ev WHERE ev.tenant_id=@tenant
        AND ev.agreement_id=a.id AND ev.event_type='tenancy_activated')
      THEN 1 ELSE 0 END AS ready
    FROM dbo.agreements a WITH(UPDLOCK,HOLDLOCK)
    JOIN dbo.rental_offer_agreement_links l ON l.agreement_id=a.id AND l.enquiry_id=@id
    JOIN dbo.tenancy_lifecycle_events linked ON linked.tenant_id=a.tenant_id AND linked.agreement_id=a.id
      AND linked.event_type='accepted_offer_linked'
    JOIN dbo.tenancy_lifecycle_events activation ON activation.tenant_id=a.tenant_id AND activation.agreement_id=a.id
      AND activation.event_type='tenancy_activated'
      AND TRY_CONVERT(uniqueidentifier,JSON_VALUE(activation.metadata,'$.homeHandover'))=l.enquiry_id
    LEFT JOIN dbo.tenant_memberships m ON m.tenant_id=a.tenant_id AND m.app_user_id=a.renteeid
      AND m.status='active' AND m.role IN ('tenant','rentee')
    WHERE a.id=@agreement AND a.tenant_id=@tenant AND a.renteeid=@renter AND a.propertyid=@home
      AND (a.status='closed' OR (a.status='active' AND m.app_user_id IS NOT NULL)) AND a.unitid IS NULL AND l.rent=a.rentamount AND l.deposit=a.depositamount
      AND JSON_VALUE(a.terms,'$.firstRentBeforeKeys')=@rule AND NOT ${rehearsalExists('a')}`,
  {...key,rule:String(f.firstRentBeforeKeys)});
  if (!lease) {return null;}
  key.principal=row?.principal||lease.principal;
  key.broker=row?.broker_id||null;
  guard(role!=='owner'||sameId(who,key.principal));
  guard(!sameId(key.principal,key.renter));
  const saved=await one(q,`SELECT * FROM dbo.lk_home_handovers WITH(UPDLOCK,HOLDLOCK) WHERE agreement_id=@agreement`,key);
  if (saved) {
    guard(sameId(saved.tenant_id,key.tenant)&&sameId(saved.property_id,key.home)&&sameId(saved.enquiry_id,key.id)
      &&sameId(saved.principal,key.principal)&&sameId(saved.renter,key.renter)
      &&(!saved.broker_id&&!key.broker||sameId(saved.broker_id,key.broker)));
  }
  const closed=lease.status==='closed';
  if (closed&&!saved?.handed_at) {return null;}
  const appointment=row&&JSON.parse(row.details);
  const first=row&&await one(q,`SELECT TOP (1) broker_id,summary FROM dbo.lk_broker_history
    WHERE enquiry_id=@id AND event_kind IN ('homeEnquiry','acceptWork') ORDER BY revision`,key);
  // Only the original accepted broker may claim this fee. A later advertising stop pins the signed lease.
  const amount=first&&JSON.parse(first.summary).fee;
  const payable=first&&sameId(first.broker_id,key.broker)&&(appointment.status==='accepted'||sameId(appointment.signedPlacement,key.agreement))&&row.authorised
    &&amount===appointment.fee&&Number.isSafeInteger(amount)&&amount>0;
  const plan=role==='owner'&&!closed?await occupied(q,key,checkWrite):{};
  const now=(await one(q,'SELECT SYSUTCDATETIME() AS moment')).moment.getTime();
  const names=role==='broker'?{}:await one(q,`SELECT
    (SELECT name FROM dbo.app_users WHERE id=@principal) AS owner,
    (SELECT name FROM dbo.app_users WHERE id=@renter) AS renter`,key);
  const facts={...plan,names,closed,caseId:e.id,agreement:f.agreementId,title:e.listing_title,name:row?.display_name,authorised:row?.authorised,
    required:f.firstRentBeforeKeys,paper:lease.signature_status==='manual_signed',ready:!!lease.ready,
    rent:Number(lease.rentamount),deposit:Number(lease.depositamount),fee:payable?amount:null,review:!!first&&!payable};
  // Use the same authoritative timestamps as the invoice writer.
  let state=saved?{...JSON.parse(saved.details),handed:saved.handed_at?.getTime(),
    started:saved.trial_at?.getTime(),fee:saved.fee}:{};
  // Only the verified principal gets invoice references. Recheck unresolved
  // proof in the same transaction as the decision, including stale browser tabs.
  const rows=role==='owner'&&!closed&&!plan.covered&&state.started?await statement(q,key):null;
  const today=new Date(now+19800000).toISOString().slice(0,10);
  facts.paymentReview=rows?.some(r=>r.awaiting>0||r.correction||r.paid>r.total||
    ['verification_pending','rejected'].includes(r.status)||
    (r.status!=='draft'&&r.paid<r.total&&r.due&&new Date(r.due).toISOString().slice(0,10)<today));
  if (rows&&lease.ready&&!facts.paymentReview) {
    const trial=trialView(state,now);
    if (trial?.status==='active'&&(state.trialChoice?.value==='interest'||body?.action==='expressInterest')) {
      facts.planPreview=await ownerPlanPreview(q,key,env,trial.end);
    }
  }
  if (!closed&&!state.handed&&lease.ready&&role!=='broker') {
    facts.credits=await moveCredits(q,key,lease,facts.required);
  }
  if (body!==undefined) {
    if (body?.action==='showMoveSlip') {
      exact(body,['action','revision','data']);exact(body.data,[]);
      guard(!closed&&role==='renter'&&state.move);
      guard(handoverView(facts,state,role,now).revision===body.revision,409);
      const slip=await one(q,`SELECT image FROM dbo.lk_move_in_slips
        WHERE agreement_id=@agreement AND revision=@revision AND checked_at IS NULL`,{...key,revision:state.move.revision});
      guard(slip);
      return readProof(q,key,state,who,'move',state.move.revision,slip.image.toString('base64'),now);
    }
    if (body?.action==='caseImage') {
      exact(body,['action','revision','data']);exact(body.data,['photo']);
      guard(role!=='renter'&&state.fee);
      guard(handoverView(facts,state,role,now).revision===body.revision,409);
      const {photo}=body.data;
      const own=state.dispute?.history.some(h=>h.photo===photo&&h.role===role)||
        (role==='broker'&&state.credits?.some(r=>r.bankProof===photo&&r.confirmedBy==='broker'));
      guard(Number.isSafeInteger(photo)&&own&&state.caseImages?.[photo]);
      return readProof(q,key,state,who,'attachment',photo,state.caseImages[photo],now);
    }
    if (body?.action==='showSlip') {
      exact(body,['action','revision','data']);exact(body.data,[]);
      guard(role==='owner'&&state.pending&&state.fee);
      guard(handoverView(facts,state,role,now).revision===body.revision,409);
      const receipt=await one(q,`SELECT image FROM dbo.lk_fee_slips
        WHERE agreement_id=@agreement AND broker_id=@broker AND revision=@revision
        UNION ALL SELECT c.image FROM dbo.lk_fee_corrections c JOIN dbo.lk_fee_slips s
          ON s.agreement_id=c.agreement_id AND s.revision=c.original_revision
          WHERE c.agreement_id=@agreement AND s.broker_id=@broker AND c.revision=@revision`,{...key,revision:state.pending});
      guard(receipt);
      return readProof(q,key,state,who,'fee',state.pending,receipt.image.toString('base64'),now);
    }
    const next=advanceHandover(facts,state,role,body,now);
    await persist(q,key,state,next,role,who,body);
    state=next;
  }
  const view=handoverView(facts,state,role,now);
  if (role==='owner'&&['offered','active'].includes(view.trial?.status)) {
    view.opening=await openingFunds(q,key,facts.rent);
  }
  if (view.trial?.status==='active') {
    view.statement=rows??await statement(q,key);
    view.firstPeriod=new Date(lease.startdate).toISOString().slice(0,7);
    view.today=today;
  } else if (view.trial?.status==='ended') {
    // Keep issued records available without enabling a new draft or extension.
    view.records=rows.filter(row=>row.status!=='draft');
  }
  return {view};
}

// Add a limit to this free home's draft generation only. The existing billing
// authority runs first and can never be bypassed by a trial or a client flag.
export async function checkHomeTrial(q,tenant,agreement) {
  const tables=await schema(q);
  if (!tables.ready) {return;}
  // Block early drafts in the gap between activation and the first key action.
  // A checkout attempt alone cannot restore access when this trial ends.
  const row=await one(q,`SELECT CASE WHEN h.trial_at<=SYSUTCDATETIME()
    AND DATEADD(day,45,h.trial_at)>SYSUTCDATETIME() THEN 1 ELSE 0 END AS current_trial
    FROM dbo.agreements a
    LEFT JOIN dbo.lk_home_handovers h WITH(HOLDLOCK) ON h.tenant_id=a.tenant_id AND h.agreement_id=a.id
    WHERE a.tenant_id=@tenant AND a.id=@agreement AND a.status='active'
      AND EXISTS(SELECT 1 FROM dbo.tenancy_lifecycle_events ev WHERE ev.tenant_id=a.tenant_id
        AND ev.agreement_id=a.id AND ev.event_type='tenancy_activated'
        AND TRY_CONVERT(uniqueidentifier,JSON_VALUE(ev.metadata,'$.homeHandover')) IS NOT NULL)
      AND NOT ${rehearsalExists('a')}`,{tenant,agreement});
  if (!row) {return false;}
  if (row.current_trial) {return true;}
  throw Object.assign(new Error('Check the trial or management plan for this home. Saved records remain available.'),
    {code:'HOME_TRIAL_REQUIRED',status:409});
}
