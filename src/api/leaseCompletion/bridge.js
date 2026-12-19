// The host opts in one test enquiry. Every command runs within the existing
// verified actor transaction. No request can choose a role, clock or policy.
import {isRehearsalOffer,REHEARSAL_EVENT} from '../leaseRehearsal.js';
import {readLeaseDraft} from '../platform/leaseDraft.js';
import {initialLeaseAnswers} from '../../utils/leaseDraft.js';
import {qualified} from './professionals.js';
import {createPracticeOffice} from './index.js';
import {current,digest,packageFromDraft,requireValue,checkedVersion} from './cases.js';

const participant=['review','advice','approve','costs','copy','renewal','engage','terms','acceptQuote',
  'release','private-file','revoke','myFiles','preview','download','read','releaseChange','proposals','respond','consentNotary'];
const roles={
  reviewer:['credential','countersign'],checker:['credential','countersign','resolve'],
  lawyer:['screen','quote','acceptQuote','fileList','advise','read','preview','download','terms'],
  notary:['instrument','authority','confirm','stamp','appointment','attendance','signature','attest','filing'],
  finance:['assessmentInfo','post','assess','proof','exception','costs'],
  operations:['assign','suspend','tasks','activate','followUp','pause','workList','decision']
};
const same=(a,b)=>Boolean(typeof a==='string' && typeof b==='string' && a && b && a.toLowerCase()===b.toLowerCase());
const date=value=>new Date(value).toISOString();
const one=q=>async(...args)=>(await q(...args))[0];

async function load(q,e,actor,owner,professional) {
  const params={tenant:e.tenant_id,enquiry:e.id,property:e.property_id,renter:e.seeker_id,marker:REHEARSAL_EVENT};
  const row=await one(q)(`SELECT a.*,p.name AS property_name,p.address AS property_address,
    p.propertytype,pu.unitnumber AS unit_number,au.name AS rentee_name,ev.actor_user_id AS principal,
    o.hold_until,o.application_version,l.accepted_version,o.terms AS offer_terms,o.fees,
    c.state,c.profile,c.serial,c.sealed,SYSUTCDATETIME() AS db_now
    FROM dbo.property_rental_offers o WITH(UPDLOCK,HOLDLOCK)
    JOIN dbo.agreements a WITH(UPDLOCK,HOLDLOCK) ON a.id=o.agreement_id AND a.tenant_id=o.tenant_id
      AND a.propertyid=o.property_id AND a.renteeid=@renter
    JOIN dbo.rental_offer_agreement_links l ON l.agreement_id=a.id AND l.enquiry_id=o.enquiry_id
      AND l.application_version=o.application_version AND l.rent=o.rent AND l.deposit=o.deposit
      AND l.start_date=o.start_date AND l.end_date=o.end_date
      AND (l.unit_id=o.unit_id OR (l.unit_id IS NULL AND o.unit_id IS NULL))
    JOIN dbo.tenancy_lifecycle_events ev ON ev.tenant_id=a.tenant_id AND ev.agreement_id=a.id AND ev.event_type=@marker
    JOIN dbo.tenant_memberships m ON m.tenant_id=a.tenant_id AND m.app_user_id=ev.actor_user_id
      AND m.role='admin' AND m.status='active'
    JOIN dbo.app_users principal ON principal.id=m.app_user_id AND COALESCE(principal.status,'active')='active'
    JOIN dbo.tenants t ON t.id=a.tenant_id AND COALESCE(t.status,'active')='active'
    JOIN dbo.properties p ON p.tenant_id=a.tenant_id AND p.id=a.propertyid AND p.country_code='LK'
    JOIN dbo.app_users au ON au.id=a.renteeid AND COALESCE(au.status,'active')='active'
    LEFT JOIN dbo.property_units pu ON pu.id=a.unitid AND pu.propertyid=p.id AND pu.tenant_id=p.tenant_id
    JOIN dbo.lease_practice_cases c WITH(UPDLOCK,HOLDLOCK)
      ON c.tenant_id=a.tenant_id AND c.agreement_id=a.id AND c.enquiry_id=o.enquiry_id
    WHERE o.enquiry_id=@enquiry AND o.tenant_id=@tenant AND o.property_id=@property
      AND a.status='draft' AND o.status='agreement' AND o.currency='LKR' AND o.hold_until>SYSUTCDATETIME()
      AND o.rent=a.rentamount AND o.deposit=a.depositamount
      AND o.start_date=CAST(a.startdate AS DATE) AND o.end_date=CAST(a.enddate AS DATE)
      AND (o.unit_id=pu.id OR (o.unit_id IS NULL AND a.unitid IS NULL))`,params);
  requireValue(row && !same(row.principal,row.renteeid));
  if (!professional) {requireValue(same(actor.actorId,owner?row.principal:row.renteeid));}
  const terms=JSON.parse(row.terms);
  requireValue(same(terms.rentalOfferEnquiry,e.id) && terms.rentalOfferVersion===row.accepted_version &&
    terms.additionalTerms===row.offer_terms && Number(terms.feesAmount)===Number(row.fees),'OFFER_CHANGED');
  const roster=await q(`SELECT r.alias,r.duty,r.actor_id,r.session_id,r.expires_at,au.name
    FROM dbo.lease_practice_assignments r WITH(HOLDLOCK)
    JOIN dbo.app_users au ON au.id=r.actor_id AND COALESCE(au.status,'active')='active'
    JOIN dbo.auth_users u ON u.app_user_id=au.id AND u.auth_id=au.auth_id
    JOIN dbo.auth_sessions s ON s.auth_user_id=u.id AND s.id=r.session_id
    WHERE r.tenant_id=@tenant AND r.agreement_id=@id AND r.revoked_at IS NULL
      AND r.expires_at>SYSUTCDATETIME() AND s.revoked_at IS NULL AND s.expires_at>SYSUTCDATETIME()`,
  {tenant:e.tenant_id,id:row.id});
  requireValue(roster.every(r=>!same(r.actor_id,row.renteeid) && !same(r.actor_id,row.principal) &&
    !['owner','renter'].includes(r.alias) && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(r.alias)));
  const assigned=roster.find(r=>same(r.actor_id,actor.actorId)&&same(r.session_id,actor.sessionId));
  if (professional) {requireValue(assigned);}
  return {row,roster,assigned};
}

function bind(db,row,profile,roster,source,tenant) {
  const until=date(row.hold_until);
  const homeId=row.unitid || row.propertyid;
  const home={id:homeId,owner:'owner',renter:'renter',country:'LK',title:profile.title,
    premises:['house','apartment','residential'].includes(row.propertytype?.toLowerCase())?'home':'other',
    district:profile.district,reservationUntil:until,start:date(row.startdate),end:date(row.enddate),
    deposit:String(source.terms.depositAmount),depositReference:profile.depositReference,
    checklist:profile.checklist===true,keys:profile.keys===true,membership:profile.testHandover===true};
  const participantRow=(id,name)=>({id,screenName:name,active:true,expires:until,roles:[id]});
  const people=[{...participantRow('owner',source.saved.landlord),homes:[homeId]},
    participantRow('renter',source.rentee.name),...roster.map(r=>({id:r.alias,screenName:r.name,
      active:true,roles:[r.duty],strong:true,expires:date(r.expires_at)}))];
  const handler=roster.find(r=>r.duty==='operations')?.alias;
  requireValue(profile.practiceOnly===true && profile.rule?.duty?.example===true && handler);
  Object.assign(db,{id:tenant,people,homes:[home],handler,rule:profile.rule,
    servicesCleared:profile.servicesCleared===true,practiceOnly:true});
  return home;
}

async function perform(q,e,actor,owner,professional,body,env) {
  requireValue(isRehearsalOffer(e,env));
  const {row,roster,assigned}=await load(q,e,actor,owner,professional);
  const {action,data={}}=body;
  const sharing=owner && action==='share';
  const who=professional?assigned.alias:owner?'owner':'renter';
  requireValue(sharing || (professional?roles[assigned.duty]?.includes(action):participant.includes(action)));
  requireValue(same(body.agreementId,row.id) && data && typeof data==='object' && !Array.isArray(data));
  const now=date(row.db_now);
  const source=await readLeaseDraft(row,e.tenant_id,one(q));
  const profile=JSON.parse(row.profile);
  let db=row.state?JSON.parse(row.state):{starts:true,cases:[],audit:[],credentials:[],incidents:[],occupancy:[],effects:[]};
  requireValue(!row.state || (db.id===e.tenant_id && db.agreement===row.id &&
    db.renter===row.renteeid && db.owner===row.principal && db.enquiry===e.id));
  const home=bind(db,row,profile,roster,source,e.tenant_id);
  if (action==='credential') {
    requireValue(db.people.some(p=>p.id===data.person && p.roles.includes(data.role)));
  }
  if (action==='engage') {
    requireValue(data.until<=db.people.find(p=>p.id===data.person)?.expires,'CHECK_CONFLICT');
  }
  // A role alias cannot carry an earlier person's consent or file grants.
  const bindings=db.bindings || {};
  for (const r of roster) {
    requireValue(!Object.hasOwn(bindings,r.alias) || bindings[r.alias]===r.actor_id);
    bindings[r.alias]=r.actor_id;
  }
  db.bindings=bindings;
  const snapshot=digest({source,homeId:home.id,property:row.propertyid,offer:row.accepted_version});
  const c=db.cases[0];
  let denial;
  const store={async transaction(workspace,change) {
    requireValue(workspace===e.tenant_id);
    const {state,...out}=change(db);
    db=state;
    if (out.error) {denial=out.error;}
    return out;
  }};
  const act=createPracticeOffice({store,authenticate:async()=>({workspace:e.tenant_id,id:who}),clock:()=>now});
  let result;
  if (sharing) {
    requireValue(source.revision>0 && data.revision===source.revision && data.confirm===true,'REVISION_CHANGED');
    const answers=initialLeaseAnswers(source);
    if (answers.paymentMethods==='Bank transfer') {
      requireValue(['unit','property'].includes(data.account),'CHECK_ACCOUNT');
      answers.account=data.account;
    }
    const doc=packageFromDraft(source,answers);
    if (!c) {
      await act(null,null,'start',{home:home.id,renter:'renter',country:home.country,title:home.title,
        premises:home.premises,district:home.district,localSigners:profile.localSigners,
        inDistrict:profile.inDistrict,package:doc});
    } else if (db.snapshot!==snapshot || db.account!==answers.account) {
      const v=current(c);
      requireValue(!v.signatures.length && c.status!=='active','FROZEN');
      if (v.digest!==digest(doc)) {
        await act(null,c.id,'revise',{version:v.number,digest:v.digest,package:doc});
      }
    }
    Object.assign(db,{agreement:row.id,enquiry:e.id,renter:row.renteeid,owner:row.principal,
      snapshot,sharedRevision:source.revision,account:answers.account});
    result={shared:true,version:current(db.cases[0]).number};
  } else {
    // A later profile edit cannot rewrite or hide the signed package. The
    // participants, accepted offer and session are still checked on each read.
    const frozenRead=row.sealed && c && current(c).signatures.length && ['copy','review'].includes(action);
    // Pausing or removing access must remain possible during a revision.
    const safety=['pause','workList','decision','suspend','revoke'].includes(action);
    requireValue(c && (db.snapshot===snapshot || frozenRead || safety),'REVISION_CHANGED');
    if (action==='advice') {checkedVersion(c,{id:who},now,data);}
    try {
      result=await act(null,c.id,action,data);
    } catch (error) {
      if (!denial || error.code!==denial) {throw error;}
      // Persist only the redacted refusal. Never save a failed transition.
      const saved=await one(q)(`UPDATE dbo.lease_practice_cases
        SET state=JSON_MODIFY(state,'$.audit',JSON_QUERY(@audit)),serial=serial+1
        OUTPUT inserted.serial WHERE agreement_id=@id AND tenant_id=@tenant AND enquiry_id=@enquiry AND serial=@serial`,
      {id:row.id,tenant:e.tenant_id,enquiry:e.id,audit:JSON.stringify(db.audit),serial:row.serial});
      requireValue(saved,'REVISION_CHANGED');
      return {refusal:error};
    }
  }
  if (action==='review' && !result.referral) {
    const review=db.cases[0];
    const engagement=review.reviews[who].engagement;
    const directory=role=>db.people.filter(p=>p.roles.includes(role) && qualified(db,p.id,role,review,now))
      .map(p=>({person:p.id,name:p.screenName,until:p.expires}));
    const grant=review.grants.find(g=>g.client===who && !g.revoked && g.until>now && g.assignment===engagement?.id);
    if (result.advice==='requested' && db.servicesCleared) {
      result.lawyers=directory('lawyer');
      if (engagement) {
        const selected=result.lawyers.find(person=>person.person===engagement.person);
        const available=selected && engagement.until>now;
        result.privateReview={id:engagement.id,person:selected?.name,status:available?engagement.status:'expired',
          until:engagement.until,quote:available?engagement.quotes.at(-1):null,grant:grant?.id};
      }
      result.notes=review.files.filter(f=>f.client===who && f.kind==='advice' && f.version===result.version)
        .map(f=>({id:f.id,content:f.content}));
    }
    if (result.bothApproved && !result.locked && db.servicesCleared) {
      result.notaries=directory('notary');
      result.chosen=review.notaryChoices?.[who]?.person;
    }
    result.costs=await act(null,c.id,'costs');
  }
  // Keep private material out of the public agreement and lifecycle metadata.
  // A failure rolls back both the command and any attempted state replacement.
  const saved=await one(q)(`UPDATE dbo.lease_practice_cases SET state=@state,sealed=@sealed,serial=serial+1
    OUTPUT inserted.serial WHERE agreement_id=@id AND tenant_id=@tenant AND enquiry_id=@enquiry AND serial=@serial`,
  {id:row.id,tenant:e.tenant_id,enquiry:e.id,state:JSON.stringify(db),sealed:current(db.cases[0]).signatures.length>0,serial:row.serial});
  requireValue(saved,'REVISION_CHANGED');
  return {result};
}

export async function leaseCommand({store,actor,id,owner,professional,body,env}) {
  requireValue(env.NODE_ENV==='test' && same(id,env.LEASE_REHEARSAL_ENQUIRY_ID) && body &&
    typeof body.action==='string' && Object.keys(body).every(k=>['agreementId','action','data'].includes(k)));
  const work=(q,e)=>perform(q,e,actor,owner,professional,body,env);
  const outcome=await (professional?store.withPracticeAssignment(actor,id,work):store.withEnquiry(actor,id,owner,work,true,owner));
  if (outcome.refusal) {throw outcome.refusal;}
  return outcome.result;
}
