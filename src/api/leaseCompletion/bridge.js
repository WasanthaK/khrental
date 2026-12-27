// The host opts in one test enquiry. Every command runs within the existing
// verified actor transaction. No request can choose a role, clock or policy.
import {isRehearsalOffer} from '../leaseRehearsal.js';
import {loadPracticeContext,one,same} from './practiceContext.js';
import {readLeaseDraft} from '../platform/leaseDraft.js';
import {initialLeaseAnswers} from '../../utils/leaseDraft.js';
import {decorateReview,leaseNotices} from './notices.js';
import {createPracticeOffice} from './index.js';
import {current,digest,packageFromDraft,requireValue,checkedVersion} from './cases.js';

const participant=['review','advice','approve','costs','copy','renewal','engage','terms','acceptQuote',
  'release','private-file','revoke','myFiles','preview','download','read','releaseChange','proposals','respond','consentNotary'];
const roles={
  reviewer:['credential','countersign'],checker:['credential','countersign','resolve'],
  lawyer:['screen','quote','acceptQuote','fileList','advise','read','preview','download','terms'],
  notary:['instrument','authority','confirm','stamp','appointment','reconvene','attendance','signature','attest','filing'],
  finance:['assessmentInfo','reconcileCredit','post','assess','proof','exception','costs'],
  operations:['assign','suspend','tasks','activate','followUp','pause','workList','decision']
};
const date=value=>new Date(value).toISOString();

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
  const {row,roster:all,assigned}=await loadPracticeContext(q,e,actor,owner,professional);
  const roster=all.filter(person=>!['broker','relief'].includes(person.duty));
  requireValue(!professional || roster.includes(assigned));
  const {action,data={}}=body;
  const sharing=owner && action==='share';
  const who=professional?assigned.alias:owner?'owner':'renter';
  const inbox=['notices','markNoticeRead'].includes(action);
  requireValue(sharing || (inbox && (!professional || Object.hasOwn(roles,assigned.duty))) ||
    (professional?roles[assigned.duty]?.includes(action):participant.includes(action)));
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
  if (inbox) {
    requireValue(c && Object.keys(data).every(key=>action==='markNoticeRead' && key==='id'));
    if (db.snapshot!==snapshot && !row.sealed) {
      requireValue(action==='notices');
      return {result:{items:[]}};
    }
  } else if (sharing) {
    requireValue(db.starts,'PAUSED');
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
    decorateReview(result,db,db.cases[0],who,now);
  }
  // Generate the in-app and captured email records in the same transaction.
  const priorCount=db.cases[0].notices?.length || 0;
  const notices=leaseNotices(db,db.cases[0],who,action,data,now);
  if (inbox) {
    result=notices;
    if (action==='notices' && db.cases[0].notices.length===priorCount) {return {result};}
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
