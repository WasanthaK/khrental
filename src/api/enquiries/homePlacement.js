import {cleanListingText,hasListingArea,hasListingTitle} from '../../utils/listingCopy.js';
import {checkMarketing,ownerRating} from './feeAccess.js';
import {createHash} from 'node:crypto';
import {isUuid} from './contract.js';
import {guard,exact,sameId} from './coordination.js';
import {parsePreferenceInput} from '../publicListings/contract.js';
import {PUBLIC_LISTING_SELECT_SQL} from '../publicListings/store.js';

export const hasPlacements=async q=>!!(await q("SELECT OBJECT_ID('dbo.lk_broker_placements','U') AS ready"))[0]?.ready;
export const placementAction=action=>['appoint','acceptHome','publishHome','resumeHome','stopHome'].includes(action);

const homes=`SELECT p.id,p.name,p.status,${PUBLIC_LISTING_SELECT_SQL}
 FROM dbo.properties p LEFT JOIN dbo.public_listing_preferences pref ON pref.tenant_id=p.tenant_id AND pref.property_id=p.id
 WHERE p.tenant_id=@tenant AND p.country_code='LK' AND LOWER(p.propertytype) IN('house','apartment','residential','condo')
 AND LOWER(p.status) IN('active','available','inactive')
 AND NOT EXISTS(SELECT 1 FROM dbo.property_units u WHERE u.tenant_id=@tenant AND u.propertyid=p.id)
 AND NOT EXISTS(SELECT 1 FROM dbo.agreements a WHERE a.tenant_id=@tenant AND a.propertyid=p.id AND a.status='active')
 AND NOT EXISTS(SELECT 1 FROM dbo.property_rental_offers o WHERE o.tenant_id=@tenant AND o.property_id=p.id
   AND o.status IN('accepted','agreement') AND o.hold_until>SYSUTCDATETIME())`;

const principalActive=`EXISTS(SELECT 1 FROM dbo.tenant_memberships m JOIN dbo.app_users u ON u.id=m.app_user_id
 WHERE m.tenant_id=x.tenant_id AND m.app_user_id=x.principal AND m.status='active' AND m.role='admin' AND u.status='active')`;
const list=(owner,eligible)=>`SELECT x.*,b.display_name,pref.public_id AS listing,pref.public_headline,pref.location_label,
 p.name,p.status,pref.opted_out,p.propertytype,
 TRY_CONVERT(DECIMAL(18,2),CASE WHEN ISJSON(p.rentalvalues)=1 THEN
 COALESCE(JSON_VALUE(p.rentalvalues,'$.rent'),JSON_VALUE(p.rentalvalues,'$.monthlyRent')) END) AS rent,
 CASE WHEN ${eligible} THEN 1 ELSE 0 END AS eligible
 FROM dbo.lk_broker_placements x
 JOIN dbo.properties p ON p.tenant_id=x.tenant_id AND p.id=x.property_id
 JOIN dbo.public_listing_preferences pref ON pref.property_id=p.id AND pref.tenant_id=p.tenant_id
 JOIN dbo.lk_broker_profiles b ON b.actor_id=x.broker_id
 WHERE x.stopped IS NULL AND x.expires>SYSUTCDATETIME() AND ${owner?
    `x.tenant_id=@tenant AND (x.principal=@actor OR NOT ${principalActive})`:
    "x.broker_id=@actor AND p.country_code='LK' AND "+eligible}`;

export const approvedPlacement=(profileSource,outside)=>`EXISTS(SELECT 1 ${profileSource}
 AND b.actor_id=x.broker_id AND b.public_id=x.profile_id AND ${outside.replace('@tenant','x.tenant_id')})
 AND ${principalActive}`;

const view=async(row,owner,actor,advertState)=>{
  const {id,fee,rent,expires}=row;
  const title=row.proposed_headline||row.public_headline||'Home for rent';
  const area=row.proposed_area||row.location_label||'';
  const successor=owner&&!sameId(actor,row.principal);
  const status=successor?'orphaned':!row.eligible?'paused':row.published?await advertState(row):row.accepted?'accepted':'invited';
  const revision=createHash('sha256').update(JSON.stringify([status,row.code,id,title,area,rent,row.status,row.opted_out,row.accepted,row.published,row.display_name,row.public_headline,row.location_label])).digest('hex');
  if(successor){return {id,revision,status,name:row.name};}
  return {id,fee,rent,expires,revision,title,area,status,...(owner?{name:row.name,broker:row.display_name}:{})};
};

// Stopping an appointment also ends open assignments derived from it. A later
// individual replacement and completed handover history belong to their own cases.
export async function stopHome(q,row,actor){
  const args={id:row.id,tenant:row.tenant_id,actor,code:row.code};
  await q(`UPDATE dbo.lk_broker_placements SET stopped=SYSUTCDATETIME() WHERE id=@id AND tenant_id=@tenant AND stopped IS NULL;
    UPDATE dbo.lk_broker_adverts SET stopped=SYSUTCDATETIME() WHERE code=@code AND tenant_id=@tenant AND stopped IS NULL;
    DECLARE @ended TABLE(enquiry UNIQUEIDENTIFIER,revision INT,broker UNIQUEIDENTIFIER);
    -- Ending advertising revokes the appointment, but preserves the signed placement.
    UPDATE c SET revision=c.revision+1,updated_at=SYSUTCDATETIME(),
      details=JSON_MODIFY(JSON_MODIFY(JSON_MODIFY(c.details,'$.status','revoked'),'$.revision',c.revision+1),
        '$.signedPlacement',(SELECT CONVERT(varchar(36),l.agreement_id) FROM dbo.rental_offer_agreement_links l
          JOIN dbo.property_rental_offers o ON o.enquiry_id=l.enquiry_id AND o.agreement_id=l.agreement_id AND o.status='agreement'
          JOIN dbo.agreements a WITH(HOLDLOCK) ON a.id=l.agreement_id AND a.tenant_id=c.tenant_id AND a.propertyid=c.property_id
          WHERE l.enquiry_id=c.enquiry_id AND (a.signature_completed_at IS NOT NULL OR a.signeddate IS NOT NULL
          OR a.signature_status IN ('manual_signed','fully_signed','signed','complete','completed','signing_complete')))
          )
    OUTPUT INSERTED.enquiry_id,INSERTED.revision,INSERTED.broker_id INTO @ended
    FROM dbo.lk_broker_cases c WHERE tenant_id=@tenant AND TRY_CONVERT(UNIQUEIDENTIFIER,JSON_VALUE(details,'$.placement'))=@id
      AND JSON_VALUE(details,'$.status')='accepted';
    INSERT dbo.lk_broker_history(enquiry_id,revision,actor_id,broker_id,event_kind,summary)
      SELECT enquiry,revision,@actor,broker,'stopHome',N'{"action":"stopHome"}' FROM @ended;`,args);
}

export async function placementDesk({q,owner,args,checkWrite,profiles,body,eligible,advertise,advertState}){
  if(!await hasPlacements(q)){guard(!placementAction(body?.action),409);return undefined;}
  const scope=list(owner,eligible);
  if(body?.action==='appoint'){
    exact(body,['action','property','broker','days','fee','agree']);
    guard(owner);
    const {property,broker,days,fee,agree}=body;
    guard(isUuid(property)&&isUuid(broker)&&agree===true&&[7,14,30,60,90].includes(days)&&
      Number.isSafeInteger(fee)&&fee>0&&fee<=99999999,400);
    const profile=profiles.find(p=>sameId(p.id,broker));
    const [home]=await q(homes+' AND p.id=@property',{...args,property});
    guard(profile&&home);
    guard(home.monthly_rent>0,409);
    await checkWrite(args.tenant);
    const bind={...args,property,broker:profile.actor_id,profile:profile.id,days,fee};
    if(!home.public_id){
      await q("INSERT dbo.public_listing_preferences(tenant_id,property_id,country_code,opted_out) VALUES(@tenant,@property,'LK',1)",bind);
    }
    await q(`UPDATE dbo.lk_broker_placements SET stopped=SYSUTCDATETIME() WHERE tenant_id=@tenant AND property_id=@property
      AND stopped IS NULL AND expires<=SYSUTCDATETIME()`,bind);
    guard(!(await q('SELECT id FROM dbo.lk_broker_placements WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenant AND property_id=@property AND stopped IS NULL',bind)).length,409);
    await q(`INSERT dbo.lk_broker_placements(tenant_id,property_id,principal,broker_id,profile_id,fee,expires)
      VALUES(@tenant,@property,@actor,@broker,@profile,@fee,DATEADD(day,@days,SYSUTCDATETIME()))`,bind);
  } else if(placementAction(body?.action)){
    const {action,id,revision}=body;
    exact(body,action==='acceptHome'?['action','id','revision','headline','locationLabel']:['action','id','revision']);
    guard(isUuid(id),400);
    const [row]=await q(scope+' AND x.id=@id',{...args,id});
    guard(row);
    const before=await view(row,owner,args.actor,advertState);
    guard(before.revision===revision,409);
    if(action==='acceptHome'){await checkMarketing(q,row.principal);}
    if(before.status==='orphaned'){guard(action==='stopHome');}
    if(action==='stopHome'){await stopHome(q,row,args.actor);}
    else if(action==='resumeHome'){
      guard(owner&&before.status==='resume'&&row.eligible&&row.rent>0,409);
      await checkWrite(args.tenant);
      const code=await advertise(row);
      await q('UPDATE dbo.lk_broker_placements SET published=SYSUTCDATETIME(),code=@code WHERE id=@id',{id,code});
    }
    else if(action==='acceptHome'){
      guard(!owner&&row.eligible&&!row.accepted,409);
      // Keep the broker's wording private until the owner has seen it and approved publication.
      const {headline,locationLabel}=parsePreferenceInput({headline:body.headline,locationLabel:body.locationLabel});
      guard(hasListingTitle(headline)&&hasListingArea(locationLabel),400);
      await q(`UPDATE dbo.lk_broker_placements SET accepted=SYSUTCDATETIME(),
        proposed_headline=@headline,proposed_area=@locationLabel WHERE id=@id AND accepted IS NULL`,{id,headline:cleanListingText(headline),locationLabel:cleanListingText(locationLabel)});
    } else {
      guard(owner&&row.eligible&&row.accepted&&!row.published&&row.rent>0,409);
      await checkWrite(args.tenant);
      const bind={...args,id,property:row.property_id,listing:row.listing,headline:row.proposed_headline,area:row.proposed_area};
      guard((await q(homes+' AND p.id=@property',bind)).length,409);
      await q(`UPDATE dbo.properties SET status='available' WHERE tenant_id=@tenant AND id=@property AND status='inactive';
        UPDATE dbo.public_listing_preferences SET public_headline=@headline,location_label=COALESCE(@area,location_label),
          opted_out=0,opted_out_at=NULL,updated_at=SYSUTCDATETIME(),updated_by=@actor
        WHERE tenant_id=@tenant AND property_id=@property AND public_id=@listing AND country_code='LK'`,bind);
      const code=await advertise(row);
      await q('UPDATE dbo.lk_broker_placements SET published=SYSUTCDATETIME(),code=@code WHERE id=@id',{id,code});
    }
  }
  const rows=await q(scope+' ORDER BY x.starts DESC',args);
  const available=owner?(await q(homes+` AND NOT EXISTS(SELECT 1 FROM dbo.lk_broker_placements x
    WHERE x.tenant_id=@tenant AND x.property_id=p.id AND x.stopped IS NULL AND x.expires>SYSUTCDATETIME()) ORDER BY p.name`,args))
    .map(r=>({id:r.id,name:r.name,rent:r.monthly_rent,private:!r.public_id||!!r.opted_out||r.status==='inactive'})):[];
  const items=[];
  const ratings=new Map();
  for(const row of rows){
    const item=await view(row,owner,args.actor,advertState);
    if(!owner&&item.status==='invited'){
      if(!ratings.has(row.principal)){ratings.set(row.principal,await ownerRating(q,row.principal));}
      item.ownerRating=ratings.get(row.principal);
    }
    items.push(item);
  }
  return {homes:available,items};
}

export async function attachPlacement(q,e,row){
  const details={placement:row.id,profile:row.profile_id,status:'accepted',revision:1,fee:row.fee,
    start:new Date(row.starts).getTime(),end:new Date(row.expires).getTime()};
  guard(sameId(e.tenant_id,row.tenant_id)&&sameId(e.property_id,row.property_id)&&!sameId(e.seeker_id,row.broker_id));
  await q(`INSERT dbo.lk_broker_cases(enquiry_id,tenant_id,property_id,principal,broker_id,revision,details)
    VALUES(@enquiry,@tenant,@property,@owner,@broker,1,@details);
    INSERT dbo.lk_broker_history(enquiry_id,revision,actor_id,broker_id,event_kind,summary)
    VALUES(@enquiry,1,@renter,@broker,'homeEnquiry',@summary)`,
  {enquiry:e.id,tenant:e.tenant_id,property:e.property_id,owner:row.principal,broker:row.broker_id,renter:e.seeker_id,
    details:JSON.stringify(details),summary:JSON.stringify({action:'homeEnquiry',placement:row.id,fee:row.fee})});
}
