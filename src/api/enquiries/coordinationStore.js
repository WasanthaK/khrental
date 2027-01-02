import {checkMarketing} from './feeAccess.js';
import {ordinaryHandover} from './homeHandoverStore.js';
import {readOfferTerms,draftContent,reviewOfferTemplate} from './offerTerms.js';
import {privateDesk} from './privateBrokerTest.js';
import {syncMedia} from './brokerMedia.js';
import {PERSONAL_RENTAL_EMAIL_PROOF_SQL} from '../auth/seekerContext.js';
import {mayReview} from './brokerReview.js';
import {createHash} from 'node:crypto';
import {change,exact,guard,project,sameId} from './coordination.js';
import {isUuid} from './contract.js';
import {isRehearsalOffer} from '../leaseRehearsal.js';
import {viewingReceipt} from './viewingContract.js';

const stamp=value=>value?new Date(value).getTime():null;
const hash=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const one=async(q,sql,args)=>(await q(sql,args))[0];
const valid=(value,limit)=>typeof value==='string' && value.trim().length>=2 && value.length<=limit &&
  /^(?:[\p{L}\p{M}\p{Zs}.'’-]|\u200d)+$/u.test(value);
const flag=env=>env.LK_BROKER_COORDINATION_ENABLED==='true' && env.LK_BROKER_SCHEMA_READY==='true';

export async function brokerDesk({store,actor,body,env,offset=0}) {
  guard(flag(env));
  guard((offset===0||typeof offset==='string'&&/^\d{1,6}$/.test(offset))&&Number(offset)%50===0,400);
  return store.withCoordination(actor,false,async q=>{
    const actorId=actor.actorId;
    const canReview=await mayReview(q,actor,env);
    const practice=body?.action==='privateTest';
    if (!practice && body!==undefined) {
      exact(body,['displayName','district','consent']);
      guard(body.consent===true && valid(body.displayName,80) && valid(body.district,60),400);
      const row=await one(q,'SELECT * FROM dbo.lk_broker_profiles WITH(UPDLOCK,HOLDLOCK) WHERE actor_id=@actorId',{actorId});
      const name=body.displayName.trim(),district=body.district.trim();
      if (!row) {
        await q('INSERT dbo.lk_broker_profiles(actor_id,display_name,district) VALUES(@actorId,@name,@district)',{actorId,name,district});
      } else if (row.review_status==='rejected') {
        await q(`UPDATE dbo.lk_broker_profiles SET display_name=@name,district=@district,review_status='pending',
          review_revision=review_revision+1,submitted_at=SYSUTCDATETIME(),reviewed_at=NULL,reviewed_by=NULL
          WHERE actor_id=@actorId`,{actorId,name,district});
      } else {guard(row.display_name===name && row.district===district,409);}
    }
    const profile=await one(q,'SELECT review_status AS status,display_name AS name,district FROM dbo.lk_broker_profiles WHERE actor_id=@actorId',{actorId});
    const privateTest=await privateDesk(q,actorId,profile,practice?body:undefined);
    if (privateTest) {return {canReview,profile:profile||null,privateTest,items:[]};}
    if (profile?.status!=='approved') {return {canReview,profile:profile||null,items:[]};}
    const page=await brokerWorkPage(q,actorId,Number(offset),id=>coordinate(q,null,{actor,id,owner:false,env}));
    return {canReview,profile,...page};
  });
}

// Page after access checks. Ineligible or revoked assignments do not count as visible slots.
export async function brokerWorkPage(q,actorId,offset,read) {
  const receipts=await one(q,"SELECT OBJECT_ID('dbo.lk_home_handovers','U') AS ready");
  const rows=await q(`SELECT c.enquiry_id AS id FROM dbo.lk_broker_cases c
    ${receipts.ready?`LEFT JOIN dbo.lk_home_handovers h ON h.enquiry_id=c.enquiry_id
      AND h.tenant_id=c.tenant_id AND h.broker_id=@actorId`:''}
    WHERE c.broker_id=@actorId AND (JSON_VALUE(c.details,'$.status') IN ('invited','accepted')
      ${receipts.ready?`OR h.fee IS NOT NULL OR JSON_VALUE(h.details,'$.review')='true'`:''})
    ORDER BY ${receipts.ready?`CASE WHEN JSON_VALUE(h.details,'$.pending') IS NOT NULL THEN 0
      WHEN JSON_VALUE(h.details,'$.receipt.id') IS NOT NULL THEN 2 ELSE 1 END,`:''}
      c.updated_at DESC,c.enquiry_id`,{actorId});
  // Signing ends the assignment. Only a separate, earned fee projection can remain.
  const items=[];
  let skip=Number(offset);
  for (const row of rows) {
    try {
      const {view}=await read(row.id);
      if (view?.role==='broker') {
        if (skip>0) {skip--;continue;}
        items.push({id:row.id});
      }
    } catch (error) {if (error.code!=='COORDINATION_UNAVAILABLE') {throw error;}}
    if (items.length>50) {break;}
  }
  return {items:items.slice(0,50),hasMore:items.length>50,offset:Number(offset)};
}

// Extract only the public progress of the invited parties. A lawyer's details,
// private notes, bank evidence and the signing material never enter a task.
export function progressFromLease(record,revision) {
  const c=record?.cases?.[0],v=c?.versions?.at(-1);
  if (!v) {return {};}
  const signers=new Set(v.signatures.map(x=>x.person));
  const signed=signers.has('owner') && signers.has('renter');
  if (signed) {return {signed:true};}
  if (!record.starts || c.exceptions?.some(item=>!item.resolved) || c.status==='paused') {return {paused:true};}
  if (record.sharedRevision!==revision && !signers.size) {return {};}
  if (signers.size) {return {signer:signers.has('owner')?'renter':'owner'};}
  const missing=['owner','renter'].filter(person=>!v.approvals.some(a=>a.actor===person));
  return missing.length?{waiting:missing.length===2?'both':missing[0]}:{approved:true};
}

async function facts(q,e,row,env) {
  const key={id:e.id,tenant:e.tenant_id,property:e.property_id,renter:e.seeker_id};
  const viewing=await one(q,'SELECT * FROM dbo.property_viewings WITH(UPDLOCK,HOLDLOCK) WHERE enquiry_id=@id',{id:e.id});
  const a=await one(q,'SELECT status,version FROM dbo.property_applications WITH(HOLDLOCK) WHERE enquiry_id=@id',{id:e.id});
  const o=await one(q,'SELECT * FROM dbo.property_rental_offers WITH(HOLDLOCK) WHERE enquiry_id=@id',{id:e.id});
  await readOfferTerms(q,o);
  guard(!o || (sameId(e.tenant_id,o.tenant_id) && sameId(e.property_id,o.property_id) && o.currency==='LKR'));
  const f={
    enquiry:e.status,enquiryVersion:e.version,viewing:viewing?.status,viewingVersion:viewing?.version,
    viewingAt:stamp(viewing?.starts_at),viewingsEnabled:env.PROPERTY_VIEWINGS_ENABLED==='true',
    application:a?.status,applicationVersion:a?.version,offer:o?.status,offerVersion:o?.version,
    firstRentBeforeKeys:o?.firstRentBeforeKeys,
    rent:o?Number(o.rent):null,deposit:o?Number(o.deposit):null,offerEnd:stamp(o?.offer_until),hold:stamp(o?.hold_until),
    authorised:!!row?.authorised,name:row?.display_name,document:null
  };
  if (o?.status==='accepted' && row?.authorised) {
    const {options,review}=await draftOptions(q,e,o,JSON.parse(row.details).proposal);
    // Only the readiness flag belongs in the broker task. The merged
    // wording and private answers stay in the owner review.
    f.draftMissing=review?.missing===true;
    f.templates=options;
    f.dates=[o.start_date,o.end_date].map(d=>new Date(d).toISOString().slice(0,10));
    f.fees=Number(o.fees);
  }
  if (o?.status==='agreement') {
    const agreement=await one(q,'SELECT id,status,signature_status,signature_sent_at,signature_completed_at,signeddate,content FROM dbo.agreements WHERE id=@agreement AND tenant_id=@tenant AND propertyid=@property AND renteeid=@renter',
      {...key,agreement:o.agreement_id});
    guard(agreement);
    const signature=(agreement.signature_status||'').toLowerCase();
    f.agreement=agreement.status;
    f.agreementId=agreement.id;
    f.signed=!!(agreement.signature_completed_at || agreement.signeddate || ['fully_signed','completed','signed'].includes(signature));
    f.sent=!!agreement.signature_sent_at;
    let revision=null;
    if (isRehearsalOffer(e,env)) {
      const review=await one(q,"SELECT state FROM dbo.lease_practice_cases WHERE tenant_id=@tenant AND enquiry_id=@id AND agreement_id=@agreement",
        {tenant:e.tenant_id,id:e.id,agreement:o.agreement_id});
      const saved=await one(q,"SELECT MAX(TRY_CONVERT(int,JSON_VALUE(metadata,'$.revision'))) AS revision FROM dbo.tenancy_lifecycle_events WHERE tenant_id=@tenant AND agreement_id=@agreement AND event_type='lease_rehearsal_saved'",
        {tenant:e.tenant_id,agreement:o.agreement_id});
      revision=saved?.revision;
      if (review?.state) {
        const db=JSON.parse(review.state);
        guard(sameId(db.agreement,o.agreement_id) && sameId(db.enquiry,e.id) && sameId(db.renter,e.seeker_id) && sameId(db.id,e.tenant_id));
        Object.assign(f,progressFromLease(db,revision));
      }
    }
    // An accepted broker proposal has already been checked. A different
    // template or revision must go back for checks.
    const prepared=row&&JSON.parse(row.details).proposal;
    if (prepared && prepared.version+1===o.version && !revision &&
        prepared.content===hash(agreement.content)) {f.prepared=true;}
    f.document=hash([agreement.id,agreement.content,revision,o.version]);
  }
  return {f,viewing};
}

const approved=String.raw`SELECT p.actor_id,p.public_id,p.display_name,p.district
 FROM dbo.lk_broker_profiles p WITH(HOLDLOCK)
 JOIN dbo.app_users au ON au.id=p.actor_id AND au.status='active'
 JOIN dbo.auth_users auth ON auth.app_user_id=au.id AND auth.auth_id=au.auth_id AND LOWER(auth.email)=LOWER(au.email)
 WHERE JSON_VALUE(CASE WHEN ISJSON(auth.metadata)=1 THEN auth.metadata ELSE N'{}' END,'$.global_email_verified')='true'
 AND ${PERSONAL_RENTAL_EMAIL_PROOF_SQL}
 AND p.review_status='approved' AND p.actor_id<>@owner AND p.actor_id<>@renter
 AND NOT EXISTS(SELECT 1 FROM dbo.tenant_memberships m WHERE m.tenant_id=@tenant AND m.app_user_id=p.actor_id AND m.status='active')`;

// A proposal pins the accepted offer and the exact template, without
// granting the broker access to the lease, workspace or applicant account.
async function draftOptions(q,e,o,proposal) {
  const templates=await q(`SELECT id,name,version,content,language FROM dbo.agreement_templates WITH(HOLDLOCK)
    WHERE tenant_id=@tenant AND LEN(LTRIM(RTRIM(content)))>0 ORDER BY name,id`,{tenant:e.tenant_id});
  const options=templates.map(({id,name,version,content,language})=>({
    id,name,version,content:hash(draftContent(content,o.firstRentBeforeKeys,language)),
    key:hash([e.id,o.version,o.application_version,id,version,content,language,o.firstRentBeforeKeys])
  }));
  const selected=proposal?options.findIndex(t=>t.key===proposal.key):-1;
  const review=selected<0?null:await reviewOfferTemplate(e,o,templates[selected]);
  return {options,selected:options[selected],review};
}

export async function ownerDraftReview(q,e,o,env,actorId) {
  if (!flag(env)||e.country_code!=='LK') {return null;}
  const row=await one(q,`SELECT *,SYSUTCDATETIME() AS moment FROM dbo.lk_broker_cases WITH(UPDLOCK,HOLDLOCK)
    WHERE enquiry_id=@id AND tenant_id=@tenant AND property_id=@property`,
  {id:e.id,tenant:e.tenant_id,property:e.property_id});
  if (!row) {return null;}
  const s=JSON.parse(row.details),now=stamp(row.moment);
  if (s.status!=='accepted'||s.start>now||s.end<=now) {return null;}
  const profile=await one(q,approved+' AND p.actor_id=@broker AND p.public_id=@profile',
    {owner:row.principal,renter:e.seeker_id,tenant:e.tenant_id,broker:row.broker_id,profile:s.profile});
  if (!profile) {return null;}
  if (!sameId(actorId,row.principal)) {return {otherOwner:true};}
  const base={broker:profile.display_name};
  const {selected,review}=await draftOptions(q,e,o,s.proposal);
  if (!selected) {return base;}
  return {...base,...review,proposal:hash([s.profile,s.revision,s.proposal.key]),
    ready:s.checklist==='ready'&&!review.missing,templateId:selected.id,templateName:selected.name};
}

async function coordinate(q,checkWrite,{actor,id,owner,body,env,writeViewing}) {
  const who=actor.actorId;
  const e=await one(q,`SELECT e.*,SYSUTCDATETIME() AS server_now FROM dbo.property_enquiries e WITH(UPDLOCK,HOLDLOCK)
    JOIN dbo.tenants t ON t.id=e.tenant_id AND COALESCE(t.status,'active')='active'
    JOIN dbo.properties p ON p.tenant_id=e.tenant_id AND p.id=e.property_id AND p.country_code='LK'
    AND LOWER(p.propertytype) IN ('house','apartment','residential','condo')
    WHERE e.id=@id AND e.country_code='LK'`,{id});
  guard(e && !sameId(e.seeker_id,owner?who:null));
  if (owner) {guard(sameId(actor.tenantId,e.tenant_id));}
  const now=stamp(e.server_now);
  const row=await one(q,'SELECT * FROM dbo.lk_broker_cases WITH(UPDLOCK,HOLDLOCK) WHERE enquiry_id=@id',{id});
  const role=owner?'owner':sameId(who,e.seeker_id)?'renter':'broker';
  if (row) {
    guard(sameId(row.tenant_id,e.tenant_id) && sameId(row.property_id,e.property_id));
    if (owner) {guard(sameId(who,row.principal));}
  }
  if (role==='broker') {guard(row && sameId(who,row.broker_id));}

  const params={owner:row?.principal||who,renter:e.seeker_id,tenant:e.tenant_id};
  const s=row?JSON.parse(row.details):null;
  if (row) {
    guard(s.revision===row.revision);
    const principal=await one(q,"SELECT m.app_user_id FROM dbo.tenant_memberships m JOIN dbo.app_users u ON u.id=m.app_user_id WHERE m.tenant_id=@tenant AND m.app_user_id=@owner AND m.role='admin' AND m.status='active' AND COALESCE(u.status,'active')='active'",params);
    const profile=await one(q,approved+' AND p.actor_id=@broker AND p.public_id=@profile',{...params,broker:row.broker_id,profile:s.profile});
    row.authorised=!!principal && !!profile;
    row.display_name=profile?.display_name;
  }
  const {f,viewing}=await facts(q,e,row,env);
  if (['active','closed'].includes(f.agreement)) {
    const result=await ordinaryHandover(q,{e,row,f,role,who,body,checkWrite,env});
    if (result) {return result;}
    if (f.agreement==='closed') {guard(body===undefined&&role!=='broker');return {view:null};}
  }
  if (body!==undefined) {guard(env.PROPERTY_RENTAL_OFFERS_ENABLED==='true',409);}
  if (!owner && !row) {guard(body===undefined);return {view:null};}
  if (body!==undefined) {
    const {state,event,viewing:appointment}=change(f,s,role,body,now);
    await checkWrite(e.tenant_id);
    let broker=row?.broker_id;
    if (['invite','replace','acceptWork'].includes(body.action)) {await checkMarketing(q,params.owner);}
    if (['invite','replace'].includes(body.action)) {
      const next=await one(q,approved+' AND p.public_id=@profile',{...params,profile:state.profile});
      guard(next);
      broker=next.actor_id;
    }
    if (appointment) {await writeViewing(q,e,actor,e.id,appointment,true);}
    if(s?.missingHandover){state.missingHandover=s.missingHandover;}
    const args={id,tenant:e.tenant_id,property:e.property_id,owner:params.owner,broker,
      expected:row?.revision||0,revision:state.revision,details:JSON.stringify(state)};
    const changed=await one(q,row?
      'UPDATE dbo.lk_broker_cases SET details=@details,revision=@revision,broker_id=@broker,updated_at=SYSUTCDATETIME() OUTPUT INSERTED.revision WHERE enquiry_id=@id AND revision=@expected':
      'INSERT dbo.lk_broker_cases(enquiry_id,tenant_id,property_id,principal,broker_id,revision,details) OUTPUT INSERTED.revision VALUES(@id,@tenant,@property,@owner,@broker,@revision,@details)',args);
    guard(changed,409);
    await q('INSERT dbo.lk_broker_history(enquiry_id,revision,actor_id,broker_id,event_kind,summary) VALUES(@id,@revision,@actor,@broker,@kind,@summary)',
      {id,revision:state.revision,actor:who,broker,kind:event.action,summary:JSON.stringify(event)});
    await syncMedia(q,env,body.action,e,params.owner,broker,row?.broker_id,state,now);
    if (body.action==='declineWork') {return {view:null};}
    return coordinate(q,null,{actor,id,owner,env});
  }
  const view=project(f,s,role,now);
  view.title=e.listing_title;
  if (owner&&view.phase==='handover'&&f.agreement!=='active'&&!isRehearsalOffer(e,env)) {
    view.onboardingId=f.agreementId;
  }
  if (owner && view.turn==='owner' && ['prepare','checkDraft'].includes(view.phase) && isUuid(f.agreementId)) {
    view.draftId=f.agreementId;
  }
  if (view.actions.includes('viewing')) {
    view.viewing=viewingReceipt(viewing);
    if (view.viewing) {view.viewing.instructions=null;}
  }
  if (owner && s) {
    // The history contains labels and timestamps only. Never join the contents of
    // an application, private instructions, bank details or a document snapshot.
    const history=await q(`SELECT TOP (12) kind,at_time FROM (
      SELECT event_kind AS kind,event_time AS at_time,revision AS ordinal FROM dbo.lk_broker_history
        WHERE enquiry_id=@id AND event_kind<>'viewing'
      UNION ALL SELECT 'view_'+status,created_at,version FROM dbo.property_viewing_events WHERE enquiry_id=@id
      UNION ALL SELECT 'apply_'+status,created_at,version FROM dbo.property_application_events WHERE enquiry_id=@id
      UNION ALL SELECT 'offer_'+event_type,created_at,version FROM dbo.property_rental_offer_events WHERE enquiry_id=@id
    ) AS timeline ORDER BY at_time DESC,ordinal DESC,kind`,{id});
    view.history=history.map(item=>({kind:item.kind,at:stamp(item.at_time)}));
  }
  if (owner && (view.actions.includes('invite') || view.actions.includes('replace'))) {
    const list=await q(approved+' ORDER BY p.district,p.display_name,p.public_id',params);
    view.directory=list.map(r=>({id:r.public_id,name:r.display_name,district:r.district}));
  }
  return {view};
}

export function coordinationCommand(input) {
  guard(flag(input.env) && isUuid(input.id));
  return input.store.withCoordination(input.actor,input.owner,(q,checkWrite)=>coordinate(q,checkWrite,input));
}
