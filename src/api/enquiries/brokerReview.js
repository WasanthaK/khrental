import {reservedProfile} from './privateBrokerTest.js';
import {createHash} from 'node:crypto';
import {isPlatformAdmin} from '../mssql/platformAdminRouter.js';
import {PERSONAL_RENTAL_EMAIL_PROOF_SQL} from '../auth/seekerContext.js';
import {isUuid} from './contract.js';
import {exact,guard,sameId} from './coordination.js';

// Check the persisted global role inside the same transaction as the profile.
// A workspace administrator or an assignment to review a lease is insufficient.
export async function mayReview(q,actor,env) {
  const [user]=await q('SELECT id,auth_id,email FROM dbo.app_users WHERE id=@actor AND auth_id=@auth',
    {actor:actor.actorId,auth:actor.authId});
  return isPlatformAdmin(user,{query:async(sql,args)=>(await q(sql,args))[0],env});
}

const list=`SELECT p.actor_id,p.public_id AS id,p.display_name AS name,p.district,
  p.review_status AS status,p.review_revision,au.name AS account,au.email,
  CASE WHEN au.status='active' AND JSON_VALUE(CASE WHEN ISJSON(auth.metadata)=1 THEN auth.metadata ELSE N'{}' END,'$.global_email_verified')='true'
    AND ${PERSONAL_RENTAL_EMAIL_PROOF_SQL} THEN 1 ELSE 0 END AS verified
  FROM dbo.lk_broker_profiles p WITH(HOLDLOCK)
  JOIN dbo.app_users au ON au.id=p.actor_id
  LEFT JOIN dbo.auth_users auth ON auth.app_user_id=au.id AND auth.auth_id=au.auth_id AND LOWER(auth.email)=LOWER(au.email)`;

function card(row) {
  const {id,name,district,status,account,email,verified,review_revision}=row;
  const revision=createHash('sha256').update(JSON.stringify([id,name,district,status,account,email,verified,review_revision])).digest('hex');
  return {id,name,district,status,account,email,verified:!!verified,revision,...(reservedProfile(row)?{privateOnly:true}:{})};
}

export function decision(row,reviewer,body) {
  guard(row && !reservedProfile(row) && !sameId(row.actor_id,reviewer));
  const current=card(row);
  guard(current.revision===body.revision,409);
  const {action,identityChecked,districtChecked}=body;
  guard(typeof identityChecked==='boolean' && typeof districtChecked==='boolean',400);
  if (action==='pause') {
    guard(current.status==='approved' && !identityChecked && !districtChecked,400);
    return 'paused';
  }
  guard(['pending','paused'].includes(current.status),409);
  if (action==='return') {
    guard(!identityChecked && !districtChecked,400);
    return 'rejected';
  }
  guard(action==='approve' && current.verified && identityChecked && districtChecked,400);
  return 'approved';
}

export async function reviewProfiles({store,actor,body,params,env}) {
  guard(env.LK_BROKER_COORDINATION_ENABLED==='true' && env.LK_BROKER_SCHEMA_READY==='true');
  return store.withCoordination(actor,false,async q=>{
    guard(await mayReview(q,actor,env));
    const reviewer=actor.actorId;
    if (body===undefined) {
      const {status,offset}=params;
      guard(['pending','approved','paused'].includes(status) && typeof offset==='string' && /^\d{1,6}$/.test(offset),400);
      const rows=await q(list+` WHERE p.actor_id<>@reviewer AND p.review_status=@status
        ORDER BY p.submitted_at,p.public_id OFFSET @offset ROWS FETCH NEXT 11 ROWS ONLY`,
      {reviewer,status,offset:Number(offset)});
      return {items:rows.slice(0,10).map(card),more:rows.length>10};
    }
    exact(body,['id','revision','action','identityChecked','districtChecked']);
    guard(isUuid(body.id),400);
    const [row]=await q(list.replace('WITH(HOLDLOCK)','WITH(UPDLOCK,HOLDLOCK)')+' WHERE p.public_id=@id',{id:body.id});
    const status=decision(row,reviewer,body);
    const args={reviewer,broker:row.actor_id,previous:row.status,status,revision:row.review_revision,
      identityChecked:body.identityChecked,districtChecked:body.districtChecked};
    // Retire the public reference on suspension. Approval later must never
    // turn a former appointment or saved invitation back on.
    const [saved]=await q(`UPDATE dbo.lk_broker_profiles SET review_status=@status,reviewed_by=@reviewer,
      reviewed_at=SYSUTCDATETIME(),review_revision=review_revision+1,
      public_id=CASE WHEN @status='paused' THEN NEWID() ELSE public_id END
      OUTPUT INSERTED.review_revision WHERE actor_id=@broker AND review_revision=@revision`,args);
    guard(saved,409);
    await q(`INSERT dbo.lk_broker_reviews(broker_id,review_revision,reviewer,previous_status,new_status,identity_checked,district_checked)
      VALUES(@broker,@revision+1,@reviewer,@previous,@status,@identityChecked,@districtChecked)`,args);
    return {status};
  });
}
