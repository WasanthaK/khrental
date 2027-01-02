import {randomUUID} from 'node:crypto';
import {mayReview} from './brokerReview.js';
import {exact,guard,sameId} from './coordination.js';
import {note} from './feeProtection.js';
import {isUuid} from './contract.js';

// Support intake stays on the introduction, never on a fabricated agreement.
// All brokers who actually handled this enquiry share one investigation.
// Private statements are visible only to their writer and the assigned reviewer.
function summary(row,role,actor){
  const c=JSON.parse(row.details).missingHandover;
  const mine=c?.messages.some(m=>sameId(m.actor,actor));
  const assigned=sameId(c?.reviewer,actor);
  const actions=[];
  if(role==='reviewer'){
    if(!c.reviewer){actions.push('take');}
    else if(assigned&&!c.outcome){actions.push('close','release');}
  }else if(!c?.outcome){
    if(role==='broker'&&!mine&&!row.handed){actions.push('report');}
    else if(c&&(role==='owner'||mine)&&c.messages.filter(m=>sameId(m.actor,actor)).length<10){actions.push('reply');}
  }
  return {id:row.id,revision:c?.revision||0,caseId:c?.id,actions,at:row.introduced,
    title:role==='reviewer'?'':row.title,assigned:c?.assigned,outcome:c?.outcome,
    messages:(c?.messages||[]).filter(m=>assigned||sameId(m.actor,actor)).map(m=>({role:m.role,text:m.text,at:m.at,source:m.source}))};
}

export function introductionCases({store,actor,owner,review,env,body,params}){
  guard(env.LK_BROKER_COORDINATION_ENABLED==='true'&&env.LK_BROKER_SCHEMA_READY==='true');
  return store.withCoordination(actor,owner,async q=>{
    const role=review?'reviewer':owner?'owner':'broker';
    const actorId=actor.actorId,write=body!==undefined;
    const args={actor:actorId};
    if(review){guard(!owner&&await mayReview(q,actor,env));}
    if(owner){args.tenant=actor.tenantId;}
    if(write){
      exact(body,['id','revision','action','data']);guard(isUuid(body.id),400);args.id=body.id;
    }else{
      exact({...params},['offset']);guard(/^\d{1,6}$/.test(params.offset),400);args.offset=Number(params.offset);
    }
    const member=`SELECT 1 FROM dbo.tenant_memberships m WHERE m.tenant_id=c.tenant_id
      AND m.app_user_id=@actor AND m.status='active'`;
    const scope=owner?`c.tenant_id=@tenant AND c.principal=@actor AND EXISTS(${member} AND m.role='admin')`:
      review?`c.principal<>@actor AND c.broker_id<>@actor AND NOT EXISTS(${member})
        AND NOT EXISTS(SELECT 1 FROM dbo.lk_broker_history b WHERE b.enquiry_id=c.enquiry_id AND b.broker_id=@actor)`:
      `c.principal<>@actor AND NOT EXISTS(${member}) AND EXISTS(SELECT 1 FROM dbo.lk_broker_profiles p
        WHERE p.actor_id=@actor AND p.review_status='approved')`;
    const rows=await q(`SELECT c.enquiry_id AS id,c.details,c.revision,e.listing_title AS title,
        i.event_time AS introduced,i.revision AS introRevision,h.handed_at AS handed,u.name,SYSUTCDATETIME() AS moment
      FROM dbo.lk_broker_cases c ${write?'WITH(UPDLOCK,HOLDLOCK)':''}
      JOIN dbo.property_enquiries e ON e.id=c.enquiry_id AND e.tenant_id=c.tenant_id AND e.property_id=c.property_id
      JOIN dbo.app_users u ON u.id=@actor AND u.status='active'
      JOIN dbo.tenants t ON t.id=c.tenant_id AND COALESCE(t.status,'active')='active'
      LEFT JOIN dbo.lk_home_handovers h ON h.enquiry_id=c.enquiry_id
      CROSS APPLY(SELECT TOP(1) b.event_time,b.revision FROM dbo.lk_broker_history b
        WHERE b.enquiry_id=c.enquiry_id AND b.event_kind IN ('homeEnquiry','acceptWork')
        ${role==='broker'?'AND b.broker_id=@actor':''} ORDER BY b.revision) i
      WHERE e.country_code='LK' AND e.seeker_id<>@actor AND ${scope}
        AND (JSON_VALUE(c.details,'$.missingHandover.id') IS NOT NULL
          ${role==='broker'?'OR h.handed_at IS NULL':''})
      ${write?'AND c.enquiry_id=@id':`ORDER BY c.updated_at DESC,c.enquiry_id OFFSET @offset ROWS FETCH NEXT 11 ROWS ONLY`}`,args);
    if(!write){return {items:rows.slice(0,10).map(r=>summary(r,role,actorId)),more:rows.length>10};}
    const row=rows[0];guard(row);
    const before=summary(row,role,actorId);
    const {action,revision,data}=body;
    guard(revision===before.revision,409);guard(before.actions.includes(action));
    exact(data,['report','reply','close'].includes(action)?['text']:[]);
    const at=row.moment.getTime();
    const c=JSON.parse(row.details).missingHandover||{id:randomUUID(),revision:0,messages:[],history:[]};
    if(action==='take'){
      const name=row.name?.trim();guard(name&&!name.includes('@')&&name.length<=100,409);
      c.reviewer=actorId;c.assigned=name;
    }else if(action==='release'){delete c.reviewer;delete c.assigned;}
    else if(action==='close'){c.outcome=note(data.text);}
    else{c.messages.push({actor:actorId,role,text:note(data.text),at,source:row.introRevision});}
    c.revision++;c.history.push({at,action,actor:actorId});
    const [saved]=await q(`UPDATE dbo.lk_broker_cases
      SET details=JSON_MODIFY(details,'$.missingHandover',JSON_QUERY(@report))
      OUTPUT INSERTED.enquiry_id WHERE enquiry_id=@id AND revision=@revision`,
    {id:row.id,revision:row.revision,report:JSON.stringify(c)});
    guard(saved,409);
    return {caseId:c.id};
  });
}
