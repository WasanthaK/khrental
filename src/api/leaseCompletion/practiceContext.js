// Resolve approved practice identities and lock the rehearsal row before any read or command.
import {REHEARSAL_EVENT} from '../leaseRehearsal.js';
import {requireValue} from './cases.js';

export const same=(a,b)=>Boolean(typeof a==='string' && typeof b==='string' && a && b && a.toLowerCase()===b.toLowerCase());
export const one=q=>async(...args)=>(await q(...args))[0];

export async function loadPracticeContext(q,e,actor,owner,professional) {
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
