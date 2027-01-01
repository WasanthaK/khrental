import {createHash} from 'node:crypto';
import {PERSONAL_RENTAL_EMAIL_PROOF_SQL} from '../auth/seekerContext.js';
import {guard,sameId} from './coordination.js';
import {advancePractice,emptyPractice,practiceView} from './privateJourney.js';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reference=p=>digest([p.public_id,p.review_revision]).slice(0,16);
const roles=['broker','owner','renter'];
const aliases=['saman','maya','ravi'];
const address=value=>value.trim().toLowerCase();
export const reservedProfile=p=>p?.name==='Saman Quixo Test'&&p.district==='Colombo'&&p.status==='pending';
const candidates=`SELECT actor_id,public_id,review_revision FROM dbo.lk_broker_profiles WITH(HOLDLOCK)
  WHERE display_name=N'Saman Quixo Test' AND district=N'Colombo' AND review_status='pending'`;
const verified=`SELECT au.id,au.auth_id,au.email FROM dbo.app_users au
  JOIN dbo.auth_users auth ON auth.app_user_id=au.id AND auth.auth_id=au.auth_id
    AND LOWER(auth.email)=LOWER(au.email) AND LOWER(au.role)=LOWER(auth.role)
  WHERE au.status='active' AND JSON_VALUE(CASE WHEN ISJSON(auth.metadata)=1 THEN auth.metadata ELSE N'{}' END,'$.global_email_verified')='true'
    AND ${PERSONAL_RENTAL_EMAIL_PROOF_SQL}`;

async function roster(q,p) {
  if (!p) {return null;}
  const [broker]=await q(verified+' AND au.id=@id',{id:p.actor_id});
  const parts=broker&&/^([^@+]+)\+saman@([^@]+)$/.exec(address(broker.email));
  if (!parts) {return null;}
  const emails=aliases.map(alias=>parts[1]+'+'+alias+'@'+parts[2]);
  const rows=await q(verified+' AND LOWER(au.email) IN (@broker,@owner,@renter)',
    {broker:emails[0],owner:emails[1],renter:emails[2]});
  const people=emails.map(email=>rows.find(u=>address(u.email)===email));
  if (rows.length!==3||!people.every(Boolean)||!sameId(people[0].id,p.actor_id)) {return null;}
  const [brokerId,ownerId,renterId]=people.map(u=>u.id);
  return {brokerId,ownerId,renterId,binding:digest([p.public_id,p.review_revision,...people.map(u=>[u.id,u.auth_id,address(u.email)])])};
}

// Production operator only. No HTTP route calls this function.
// The short reference selects a random pending profile, never authenticates a user.
export async function controlPractice(q,mode,ref,run) {
  guard(['approve','stop'].includes(mode)&&/^[a-f0-9]{16}$/.test(ref)&&/^[1-9]\d{0,22}$/.test(run),400);
  const matches=(await q(candidates)).filter(p=>reference(p)===ref);
  guard(matches.length===1);
  const p=matches[0];
  const [existing]=await q('SELECT *,CASE WHEN expires_at>SYSUTCDATETIME() AND stopped_at IS NULL THEN 1 ELSE 0 END AS active FROM dbo.lk_private_broker_tests WITH(UPDLOCK,HOLDLOCK) WHERE broker_id=@id',{id:p.actor_id});
  if (mode==='stop') {
    guard(existing);
    await q('UPDATE dbo.lk_private_broker_tests SET stopped_at=COALESCE(stopped_at,SYSUTCDATETIME()) WHERE broker_id=@id',{id:p.actor_id});
    return;
  }
  const group=await roster(q,p);
  guard(group);
  if (existing) {guard(existing.active&&existing.binding===group.binding,409);return p.actor_id;}
  await q(`INSERT dbo.lk_private_broker_tests(broker_id,owner_id,renter_id,binding,approved_run,expires_at,progress)
    VALUES(@brokerId,@ownerId,@renterId,@binding,@run,DATEADD(day,7,SYSUTCDATETIME()),@progress)`,
  {...group,run,progress:JSON.stringify(emptyPractice())});
  return p.actor_id;
}

export async function privateDesk(q,actorId,profile,body) {
  const pending=reservedProfile(profile);
  const [schema]=await q("SELECT OBJECT_ID('dbo.lk_private_broker_tests','U') AS testTable");
  if (!schema?.testTable) {guard(!body);return null;}
  const [test]=await q(`SELECT * FROM dbo.lk_private_broker_tests WITH(UPDLOCK,HOLDLOCK)
    WHERE @id IN (broker_id,owner_id,renter_id) AND stopped_at IS NULL AND expires_at>SYSUTCDATETIME()`,{id:actorId});
  if (!test&&!pending) {guard(!body);return null;}
  const [p]=await q(candidates+' AND actor_id=@id',{id:test?.broker_id||actorId});
  if (!test) {
    guard(!body);
    return p?{pending:true,reference:reference(p)}:null;
  }
  const group=await roster(q,p);
  if (!group||group.binding!==test.binding||!roles.every(r=>sameId(group[r+'Id'],test[r+'_id']))) {
    guard(!body);return null;
  }
  const role=roles.find(r=>sameId(group[r+'Id'],actorId));
  guard(role);
  // Sample time after acquiring the group lock, never from a request field.
  const [clock]=await q('SELECT SYSUTCDATETIME() AS moment');
  const now=clock.moment.getTime();
  guard(Number.isSafeInteger(now)&&now<test.expires_at.getTime(),409);
  const progress=JSON.parse(test.progress);
  if (body) {
    advancePractice(progress,body,role,test.version,now);
    const [saved]=await q(`UPDATE dbo.lk_private_broker_tests SET progress=@progress,version=version+1
      OUTPUT inserted.version WHERE broker_id=@id AND version=@version AND stopped_at IS NULL AND expires_at>SYSUTCDATETIME()`,
    {id:group.brokerId,version:test.version,progress:JSON.stringify(progress)});
    guard(saved,409);
    test.version=saved.version;
  }
  return {role,version:test.version,serverNow:now,expiresAt:test.expires_at,routes:practiceView(progress,role,now)};
}
