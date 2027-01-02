import {checkMarketing,directoryScores} from './feeAccess.js';
import {approvedPlacement,hasPlacements,placementAction,placementDesk} from './homePlacement.js';
import {createHash,randomBytes} from 'node:crypto';
import {guard,exact,sameId} from './coordination.js';
import {isUuid} from './contract.js';
import {PUBLIC_LISTING_ELIGIBILITY_SQL,PUBLIC_LISTING_SELECT_SQL} from '../publicListings/store.js';
import {publicMediaEnabled,mediaRelativeUrl} from '../publicListings/media.js';
import {toPublicDTO} from '../publicListings/contract.js';
import {PERSONAL_RENTAL_EMAIL_PROOF_SQL} from '../auth/seekerContext.js';

export const mediaKitsEnabled=env=>['LK_BROKER_SCHEMA_READY','LK_BROKER_COORDINATION_ENABLED',
  'PROPERTY_RENTAL_OFFERS_SCHEMA_READY','PROPERTY_ENQUIRIES_ENABLED','LK_BROKER_MEDIA_ENABLED'].every(k=>env[k]==='true');

const publicCode=()=>randomBytes(12).toString('hex');
export const isCode=code=>typeof code==='string' && /^[0-9a-f]{24}$/.test(code);
const inPilot=(env,id)=>!Object.hasOwn(env,'PUBLIC_LISTING_PILOT_PUBLIC_ID') ||
  String(id).toLowerCase()===String(env.PUBLIC_LISTING_PILOT_PUBLIC_ID).trim().toLowerCase();

// Reuse the available, public inventory projection. No raw address, contact,
// private gallery, bank settings, enquiry or source file enters the media kit.
const stock=`SELECT ${PUBLIC_LISTING_SELECT_SQL},
  (SELECT TOP(6) im.media_id AS id,im.derivative_sha256 AS digest
    FROM dbo.public_listing_media im WHERE im.listing_public_id=pref.public_id
      AND im.media_status='ready' AND im.rights_confirmed=1 AND im.privacy_reviewed=1
      AND im.withdrawn_at IS NULL ORDER BY im.display_order,im.media_id FOR JSON PATH) AS photos
  ${PUBLIC_LISTING_ELIGIBILITY_SQL}
  AND pref.country_code='LK' AND LOWER(p.propertytype) IN('house','apartment','condo','residential')
  AND NOT EXISTS(SELECT 1 FROM dbo.property_units un WHERE un.tenant_id=p.tenant_id AND un.propertyid=p.id)
  AND NOT EXISTS(SELECT 1 FROM dbo.property_rental_offers h WHERE h.property_id=p.id AND h.tenant_id=p.tenant_id
    AND h.status IN('accepted','agreement') AND h.hold_until>SYSUTCDATETIME())`;

export function publicHome(row,env) {
  const dto=toPublicDTO(row);
  if (!dto||dto.category!=='residential'||dto.country!=='LK'||!isUuid(dto.id)||!inPilot(env,dto.id)) {return null;}
  const {id,title,location,monthlyRent}=dto;
  const photos=publicMediaEnabled(env)?JSON.parse(row.photos||'[]').slice(0,6).filter(p=>isUuid(p.id)):[];
  const images=photos.map(p=>mediaRelativeUrl({listingId:id,mediaId:p.id,country:'LK'}));
  const version=createHash('sha256').update(JSON.stringify([id,title,location,monthlyRent,photos])).digest('hex');
  return {id,title,location,monthlyRent,images,version};
}

const profileSource=` FROM dbo.lk_broker_profiles b
 JOIN dbo.app_users au ON au.id=b.actor_id AND au.status='active'
 JOIN dbo.auth_users auth ON auth.app_user_id=au.id AND auth.auth_id=au.auth_id AND LOWER(auth.email)=LOWER(au.email)
 WHERE b.review_status='approved'
 AND JSON_VALUE(CASE WHEN ISJSON(auth.metadata)=1 THEN auth.metadata ELSE N'{}' END,'$.global_email_verified')='true'
 AND ${PERSONAL_RENTAL_EMAIL_PROOF_SQL}`;
const outside=`NOT EXISTS (SELECT 1 FROM dbo.tenant_memberships tm WHERE tm.app_user_id=b.actor_id
  AND tm.tenant_id=@tenant AND tm.status='active')`;
const eligible=approvedPlacement(profileSource,outside);
const directory=`SELECT b.public_id AS id,b.display_name AS name,b.district,b.actor_id
 ${profileSource} AND b.actor_id<>@actor AND ${outside}`;

// Reissuing terms clears accepted_at. The acceptance event still retires
// every link issued before that reservation, even after the hold expires.
const unreserved=(ad,listing)=>`NOT EXISTS(SELECT 1 FROM dbo.property_rental_offers booked
 WHERE booked.tenant_id=${ad}.tenant_id AND booked.property_id=${listing}.property_id
 AND (booked.accepted_at>=${ad}.issued OR EXISTS(
   SELECT 1 FROM dbo.property_rental_offer_events ev WHERE ev.enquiry_id=booked.enquiry_id
   AND ev.event_type='accept' AND ev.created_at>=${ad}.issued)))`;
const current=`SELECT a.code,a.listing,a.principal,a.tenant_id,a.expires,a.accepted,a.enquiry_id,
  CASE WHEN a.starts<=SYSUTCDATETIME() THEN 1 ELSE 0 END AS started,b.display_name AS broker
 FROM dbo.lk_broker_adverts a
 JOIN dbo.lk_broker_profiles b ON b.actor_id=a.broker_id AND a.profile_id=b.public_id
 JOIN dbo.tenant_memberships m ON m.tenant_id=a.tenant_id AND m.app_user_id=a.principal AND m.role='admin' AND m.status='active'
 JOIN dbo.app_users principal ON principal.id=a.principal AND principal.status='active'
 JOIN dbo.public_listing_preferences pl ON pl.public_id=a.listing AND pl.tenant_id=a.tenant_id
 WHERE a.stopped IS NULL AND a.expires>SYSUTCDATETIME()
 AND EXISTS(SELECT 1 ${profileSource} AND b.actor_id=a.broker_id AND ${outside.replace('@tenant','a.tenant_id')})
 AND ${unreserved('a','pl')}
 AND (a.enquiry_id IS NULL OR EXISTS(
    SELECT 1 FROM dbo.lk_broker_cases c JOIN dbo.property_enquiries e ON e.id=c.enquiry_id
    LEFT JOIN dbo.property_applications ap ON ap.enquiry_id=e.id
    LEFT JOIN dbo.property_rental_offers o ON o.enquiry_id=e.id
    WHERE c.enquiry_id=a.enquiry_id AND c.principal=a.principal AND c.broker_id=a.broker_id
      AND c.tenant_id=a.tenant_id AND c.property_id=pl.property_id AND e.status IN('pending','responded')
      AND JSON_VALUE(c.details,'$.status')='accepted' AND e.seeker_id<>a.broker_id
      AND COALESCE(ap.status,'') NOT IN ('declined','withdrawn')
      AND (o.enquiry_id IS NULL OR (o.status='offered' AND o.offer_until>SYSUTCDATETIME()))))`;

const lookup=async(q,row,env)=>{
  const [found]=await q(stock+' AND pref.public_id=@listing AND pref.tenant_id=@tenant',{listing:row.listing,tenant:row.tenant_id});
  return publicHome(found,env);
};

// Require the exact appointment the renter saw. An old advert, a link
// for a different home or a replacement broker cannot inherit this consent.
export async function enquiryPlacement(q,env,listing,seeker){
  if(!mediaKitsEnabled(env)||!isUuid(listing)||!inPilot(env,listing)||!await hasPlacements(q)){return null;}
  const [row]=await q(`SELECT x.*,b.display_name FROM dbo.lk_broker_placements x
    JOIN dbo.lk_broker_profiles b ON b.actor_id=x.broker_id
    JOIN dbo.public_listing_preferences pref ON pref.property_id=x.property_id AND pref.tenant_id=x.tenant_id
    JOIN dbo.lk_broker_adverts ad ON ad.code=x.code AND ad.listing=pref.public_id AND ad.tenant_id=x.tenant_id
    WHERE pref.public_id=@listing AND x.principal<>@seeker AND x.broker_id<>@seeker
      AND x.stopped IS NULL AND x.accepted IS NOT NULL AND x.published IS NOT NULL
      AND x.expires>SYSUTCDATETIME() AND ad.stopped IS NULL AND ${eligible}
      AND ad.principal=x.principal AND ad.broker_id=x.broker_id AND ad.profile_id=x.profile_id
      AND ad.accepted IS NOT NULL AND ad.starts<=SYSUTCDATETIME() AND ad.expires>SYSUTCDATETIME()
      AND ${unreserved('ad','pref')}`,{listing,seeker});
  return row&&await lookup(q,{listing,tenant_id:row.tenant_id},env)?row:null;
}

export async function publicAdvert(q,env,code) {
  if (!mediaKitsEnabled(env)||!isCode(code)) {return null;}
  const sql=current+' AND a.code=@code AND a.accepted IS NOT NULL AND a.starts<=SYSUTCDATETIME()';
  const [ad]=await q(sql,{code});
  if (!ad) {return null;}
  const home=await lookup(q,ad,env);
  if (!home||!(await q(sql,{code})).length) {return null;}
  return {home,broker:ad.broker};
}

const insert=`INSERT dbo.lk_broker_adverts(code,listing,tenant_id,principal,broker_id,profile_id,enquiry_id,starts,expires,accepted)
 VALUES(@code,@listing,@tenant,@actor,@broker,@profile,@enquiry,@starts,@expires,@accepted)`;

// Accepting the normal appointment already permits sharing public information.
// No second permission request or per-channel approval.
export async function syncMedia(q,env,action,e,principal,broker,oldBroker,state,now) {
  if(!mediaKitsEnabled(env)){return;}
  const args={listing:e.listing_public_id,tenant:e.tenant_id,actor:principal,broker:oldBroker};
  const protect=await hasPlacements(q)?" AND NOT EXISTS(SELECT 1 FROM dbo.lk_broker_placements x WHERE x.code=lk_broker_adverts.code AND x.stopped IS NULL)":"";
  if (oldBroker && ['replace','takeOver','invite'].includes(action)) {
    await q(`UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME() WHERE listing=@listing
      AND tenant_id=@tenant AND principal=@actor AND broker_id=@broker AND stopped IS NULL${protect}`,args);
  }
  if(action!=='acceptWork'||!inPilot(env,args.listing)){return;}
  const existing=await q('SELECT * FROM dbo.lk_broker_adverts WITH(UPDLOCK,HOLDLOCK) WHERE listing=@listing AND broker_id=@broker AND stopped IS NULL',
    {...args,broker});
  if(existing.length) {
    const old=existing[0];
    if(protect&&(await q('SELECT id FROM dbo.lk_broker_placements WHERE code=@code AND stopped IS NULL AND expires>SYSUTCDATETIME()',{code:old.code})).length){return;}
    // Keep the original social posts working as the same broker moves from
    // advertising into the first enquiry. A closed mandate never revives.
    const [live]=await q(current+' AND a.code=@code',{code:old.code});
    if(live && sameId(old.principal,principal) && sameId(old.profile_id,state.profile)){
      if(old.enquiry_id){return;}
      await q(`UPDATE dbo.lk_broker_adverts SET enquiry_id=@enquiry,accepted=COALESCE(accepted,SYSUTCDATETIME()),
        starts=@starts,expires=@expires WHERE code=@code`,
      {code:old.code,enquiry:e.id,starts:new Date(state.start),expires:new Date(state.end)});
      return;
    }
    if(live){return;}
    await q('UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME() WHERE code=@code',{code:old.code});
  }
  await q(insert,{...args,code:publicCode(),broker,profile:state.profile,enquiry:e.id,
    starts:new Date(state.start),expires:new Date(state.end),accepted:new Date(now)});
}

export async function mediaDesk({store,actor,owner,body,env}) {
  guard(mediaKitsEnabled(env));
  return store.withCoordination(actor,owner,async (q,checkWrite)=>{
    const args={actor:actor.actorId,...(owner?{tenant:actor.tenantId}:{})};
    if(owner&&['appoint','publishHome','resumeHome','handover'].includes(body?.action)){await checkMarketing(q,args.actor);}
    const scoped=owner?' AND a.principal=@actor AND a.tenant_id=@tenant':' AND a.broker_id=@actor';
    const availableHomes=async()=>owner?(await q(stock+' AND pref.tenant_id=@tenant ORDER BY pref.public_id',args))
      .map(r=>publicHome(r,env)).filter(Boolean):[];
    const homes=await availableHomes();
    const profiles=owner?await q(directory+' ORDER BY b.display_name,b.public_id',args):[];
    if (!owner) {guard((await q('SELECT b.actor_id'+profileSource+' AND b.actor_id=@actor',args)).length);}
    const placements=await placementDesk({q,owner,args,checkWrite,profiles,body,eligible,
      advertState:async row=>{
        if(!await lookup(q,row,env)){return 'unavailable';}
        const [live]=await q(current+' AND a.code=@code AND a.listing=@listing AND a.broker_id=@broker AND a.principal=@principal',
          {code:row.code,listing:row.listing,broker:row.broker_id,principal:row.principal});
        return live?.started&&live.accepted?'published':'resume';
      },advertise:async row=>{
      guard(await lookup(q,row,env),409);
      const code=publicCode();
      const bind={...args,code,listing:row.listing,broker:row.broker_id,profile:row.profile_id,
        enquiry:null,starts:row.starts,expires:row.expires,accepted:row.accepted};
      await q(`UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME()
        WHERE tenant_id=@tenant AND principal=@actor AND listing=@listing AND broker_id=@broker AND stopped IS NULL`,bind);
      await q(insert,bind);
      return code;
    }});
    if(['publishHome','resumeHome'].includes(body?.action)){homes.splice(0,homes.length,...await availableHomes());}
    if (body!==undefined&&!placementAction(body?.action)) {
      if (owner && body?.action==='handover') {
        exact(body,['action','listing','broker','days']);
        const {listing,broker,days}=body;
        guard(isUuid(listing)&&isUuid(broker)&&[7,14,30,60,90].includes(days),400);
        const profile=profiles.find(p=>p.id===broker);
        guard(profile&&homes.some(h=>h.id===listing));
        await checkWrite(args.tenant);
        const bind={...args,listing,broker:profile.actor_id,profile:broker};
        const [previous]=await q('SELECT code FROM dbo.lk_broker_adverts WITH(UPDLOCK,HOLDLOCK) WHERE listing=@listing AND broker_id=@broker AND stopped IS NULL',bind);
        if (previous) {
          if(placements){guard(!(await q('SELECT id FROM dbo.lk_broker_placements WHERE code=@code AND stopped IS NULL AND expires>SYSUTCDATETIME()',{code:previous.code})).length,409);}
          const [live]=await q(current+' AND a.code=@code',{code:previous.code});
          guard(!live,409);
          await q('UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME() WHERE code=@code',{code:previous.code});
        }
        const [{now,until}]=await q('SELECT SYSUTCDATETIME() AS now,DATEADD(day,@days,SYSUTCDATETIME()) AS until',{days});
        await q(insert,{...bind,code:publicCode(),starts:now,expires:until,enquiry:null,accepted:null});
      } else {
        exact(body,['action','code']);
        const {action,code}=body;
        guard(isCode(code)&&['accept','stop'].includes(action),400);
        const [ad]=await q(current+scoped+' AND a.code=@code',{...args,code});
        guard(ad);
        if(placements){guard(!(await q('SELECT id FROM dbo.lk_broker_placements WHERE code=@code AND stopped IS NULL',{code})).length,409);}
        if(action==='accept'){
          guard(!owner&&!ad.accepted&&!ad.enquiry_id&&await lookup(q,ad,env));
          await checkMarketing(q,ad.principal);
          await q('UPDATE dbo.lk_broker_adverts SET accepted=SYSUTCDATETIME() WHERE code=@code AND accepted IS NULL',{code});
        } else {
          await q('UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME() WHERE code=@code',{code});
        }
      }
    }
    const records=await q(current+scoped+' ORDER BY a.issued DESC',args);
    const kits=[];
    for(const ad of records){
      const home=owner?homes.find(h=>h.id===ad.listing):await lookup(q,ad,env);
      const status=!home?'unavailable':!ad.accepted?'invited':!ad.started?'scheduled':'ready';
      const assigned=placements&&(await q('SELECT id FROM dbo.lk_broker_placements WHERE code=@code AND stopped IS NULL',{code:ad.code})).length;
      kits.push({...(assigned?{assigned:true}:{}),code:ad.code,broker:ad.broker,expires:ad.expires,status,home:home||null});
    }
    if(owner){await directoryScores(q,profiles);}
    return {kits,placements,...(owner?{homes,brokers:profiles.map(({id,name,district,ratings})=>({id,name,district,...(ratings?{ratings}:{})}))}:{})};
  });
}
