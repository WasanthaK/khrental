import sharp from 'sharp';
import {exact,guard,sameId} from './coordination.js';
import {advanceHandover,handoverView} from './homeHandover.js';
import {rehearsalExists} from '../leaseRehearsal.js';

const one=async(q,sql,params)=>(await q(sql,params))[0];
const iso=value=>value?new Date(value).toISOString().slice(0,-1):null;

async function safePhoto(value) {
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

const schema=async q=>one(q,`SELECT OBJECT_ID('dbo.lk_home_handovers','U') AS ready,
  OBJECT_ID('dbo.management_customer_comps','U') AS comps,OBJECT_ID('dbo.management_live_orders','U') AS orders`);

async function occupied(q,key,tables) {
  // Never grant, replace or extend existing billing rights. A previous account
  // (including a suspended account) requires its own billing path.
  const record=await one(q,`SELECT CASE WHEN
    EXISTS(SELECT 1 FROM dbo.management_billing_accounts WITH(HOLDLOCK) WHERE tenant_id=@tenant)
    ${tables.comps?' OR EXISTS(SELECT 1 FROM dbo.management_customer_comps WITH(HOLDLOCK) WHERE tenant_id=@tenant)':''}
    ${tables.orders?' OR EXISTS(SELECT 1 FROM dbo.management_live_orders WITH(HOLDLOCK) WHERE tenant_id=@tenant)':''}
    THEN 1 ELSE 0 END AS covered,
    CASE WHEN EXISTS(SELECT 1 FROM dbo.lk_home_handovers WITH(UPDLOCK,HOLDLOCK)
      WHERE tenant_id=@tenant AND property_id=@home AND trial_at IS NOT NULL)
    THEN 1 ELSE 0 END AS used`,key);
  return {covered:!!record.covered,used:!!record.used};
}

const statement=(q,key)=>q(`SELECT i.billingperiod AS period,i.status,i.totalamount AS total,i.duedate AS due,
    ISNULL((SELECT SUM(p.amount) FROM dbo.payments p WHERE p.invoiceid=i.id AND p.tenant_id=i.tenant_id AND p.status='verified'),0) AS paid,
    (SELECT COUNT(*) FROM dbo.payment_receipts r WHERE r.invoice_id=i.id AND r.tenant_id=i.tenant_id) AS receipts
    FROM dbo.invoices i WHERE i.tenant_id=@tenant AND i.propertyid=@home AND i.agreementid=@agreement AND i.renteeid=@renter
    ORDER BY i.billingperiod DESC,i.id`,key);

async function persist(q,key,prev,state,role,actor,body) {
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
  if (body.action==='sendSlip') {
    const image=await safePhoto(body.data.image);
    const slip={...key,revision:state.version,image,method:state.method,reference:state.reference};
    guard(!await one(q,`SELECT revision FROM dbo.lk_fee_slips WITH(UPDLOCK,HOLDLOCK)
      WHERE broker_id=@broker AND reference=@reference`,slip),409);
    await q(`INSERT dbo.lk_fee_slips(agreement_id,revision,broker_id,reference,method,image)
      VALUES(@agreement,@revision,@broker,@reference,@method,@image)`,slip);
  }
  // No broker evidence, scores, or trial data in the shared tenancy history.
  if (['sendCopy','acceptCopy','giveKeys','returnCopy','receiveKeys','confirmHandover'].includes(body.action)) {
    await q(`INSERT dbo.tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
      VALUES(@tenant,@agreement,@event,@actor,@summary)`,{...key,actor,event:'lk_'+body.action,
      summary:JSON.stringify({role,pages:state.pages,revision:state.version})});
  }
}

// Called only inside the enquiry store's verified serializable transaction.
export async function ordinaryHandover(q,{e,row,f,role,who,body}) {
  const tables=await schema(q);
  if (!tables.ready||typeof f.firstRentBeforeKeys!=='boolean') {return null;}
  const key={tenant:e.tenant_id,home:e.property_id,id:e.id,agreement:f.agreementId,renter:e.seeker_id};
  const lease=await one(q,`SELECT a.rentamount,a.depositamount,a.signature_status,a.startdate,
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
    JOIN dbo.tenant_memberships m ON m.tenant_id=a.tenant_id AND m.app_user_id=a.renteeid
      AND m.status='active' AND m.role IN ('tenant','rentee')
    WHERE a.id=@agreement AND a.tenant_id=@tenant AND a.renteeid=@renter AND a.propertyid=@home
      AND a.status='active' AND a.unitid IS NULL AND l.rent=a.rentamount AND l.deposit=a.depositamount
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
  const appointment=row&&JSON.parse(row.details);
  const first=row&&await one(q,`SELECT TOP (1) broker_id,summary FROM dbo.lk_broker_history
    WHERE enquiry_id=@id AND event_kind IN ('homeEnquiry','acceptWork') ORDER BY revision`,key);
  // Never turn a reassignment, revoked appointment or competing introduction into an automatic fee.
  const amount=first&&JSON.parse(first.summary).fee;
  const payable=first&&sameId(first.broker_id,key.broker)&&appointment.status==='accepted'&&row.authorised
    &&amount===appointment.fee&&Number.isSafeInteger(amount)&&amount>0;
  const plan=role==='owner'?await occupied(q,key,tables):{};
  const now=(await one(q,'SELECT SYSUTCDATETIME() AS moment')).moment.getTime();
  const names=role==='broker'?{}:await one(q,`SELECT
    (SELECT name FROM dbo.app_users WHERE id=@principal) AS owner,
    (SELECT name FROM dbo.app_users WHERE id=@renter) AS renter`,key);
  const facts={...plan,names,agreement:f.agreementId,title:e.listing_title,name:row?.display_name,authorised:row?.authorised,
    required:f.firstRentBeforeKeys,paper:lease.signature_status==='manual_signed',ready:!!lease.ready,
    rent:Number(lease.rentamount),deposit:Number(lease.depositamount),fee:payable?amount:null,review:!!first&&!payable};
  // Use the same authoritative timestamps as the invoice writer.
  let state=saved?{...JSON.parse(saved.details),handed:saved.handed_at?.getTime(),
    started:saved.trial_at?.getTime(),fee:saved.fee}:{};
  if (body!==undefined) {
    if (body?.action==='showSlip') {
      exact(body,['action','revision','data']);exact(body.data,[]);
      guard(role==='broker'&&facts.authorised&&state.pending&&state.fee);
      guard(handoverView(facts,state,role,now).revision===body.revision,409);
      const receipt=await one(q,`SELECT image FROM dbo.lk_fee_slips
        WHERE agreement_id=@agreement AND broker_id=@broker AND revision=@revision`,{...key,revision:state.pending});
      guard(receipt);
      return {image:receipt.image.toString('base64')};
    }
    const next=advanceHandover(facts,state,role,body,now);
    await persist(q,key,state,next,role,who,body);
    state=next;
  }
  const view=handoverView(facts,state,role,now);
  if (view.trial?.status==='active') {
    view.statement=await statement(q,key);
    view.firstPeriod=new Date(lease.startdate).toISOString().slice(0,7);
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
    WHERE a.tenant_id=@tenant AND a.id=@agreement AND (h.agreement_id IS NOT NULL OR (
      a.unitid IS NULL AND JSON_VALUE(CASE WHEN ISJSON(a.terms)=1 THEN a.terms END,'$.firstRentBeforeKeys') IN ('true','false')
      AND EXISTS(SELECT 1 FROM dbo.rental_offer_agreement_links l
        JOIN dbo.lk_broker_cases b ON b.enquiry_id=l.enquiry_id AND b.tenant_id=a.tenant_id AND b.property_id=a.propertyid
        WHERE l.agreement_id=a.id)
      AND EXISTS(SELECT 1 FROM dbo.tenancy_lifecycle_events ev WHERE ev.tenant_id=a.tenant_id
        AND ev.agreement_id=a.id AND ev.event_type='tenancy_activated')
      AND NOT ${rehearsalExists('a')}))`,{tenant,agreement});
  if (!row||row.current_trial) {return;}
  throw Object.assign(new Error('Check the trial or management plan for this home. Saved records remain available.'),
    {code:'HOME_TRIAL_REQUIRED',status:409});
}
