import {readProof,savePrivatePhoto} from './homeHandoverStore.js';
import {mayReview} from './brokerReview.js';
import {isUuid} from './contract.js';
import {exact,guard,sameId} from './coordination.js';
import {balance,caseView,credits,reviewChange,reviewerActions} from './feeProtection.js';

const one=async(q,sql,args)=>(await q(sql,args))[0];
// Only real fee-bearing handovers enter the queue. Keep the tenancy, contact
// details, trial and all service scores out of operations responses.
const source=` FROM dbo.lk_home_handovers h
  JOIN dbo.app_users u ON u.id=@actor AND u.status='active'
  WHERE h.handed_at IS NOT NULL AND h.fee>0
  AND h.principal<>@actor AND h.renter<>@actor AND h.broker_id<>@actor
  AND NOT EXISTS(SELECT 1 FROM dbo.tenant_memberships m WHERE m.tenant_id=h.tenant_id
    AND m.app_user_id=@actor AND m.status='active')
  AND JSON_VALUE(h.details,'$.dispute.id') IS NOT NULL
  AND ISNULL(JSON_VALUE(h.details,'$.dispute.previous'),'')<>CONVERT(varchar(36),@actor)`;

export async function feeReview({store,actor,env,params,body}){
  guard(env.LK_BROKER_COORDINATION_ENABLED==='true'&&env.LK_BROKER_SCHEMA_READY==='true');
  return store.withCoordination(actor,false,async q=>{
    guard(await mayReview(q,actor,env));
    const args={actor:actor.actorId};
    if(body===undefined){
      exact({...params},['offset']);
      guard(typeof params.offset==='string'&&/^\d{1,6}$/.test(params.offset),400);
      const rows=await q(`SELECT JSON_VALUE(h.details,'$.dispute.id') AS id,
        JSON_VALUE(h.details,'$.dispute.stage') AS stage,
        JSON_VALUE(h.details,'$.dispute.assigned') AS assigned,
        JSON_VALUE(h.details,'$.dispute.opened') AS opened`+source+`
        AND JSON_VALUE(h.details,'$.dispute.stage')<>'settled'
        AND (JSON_VALUE(h.details,'$.dispute.stage') NOT IN ('dismissed','adjusted')
          OR JSON_VALUE(h.details,'$.dispute.appealBy') IS NULL)
        ORDER BY TRY_CONVERT(bigint,JSON_VALUE(h.details,'$.dispute.opened')),h.agreement_id
        OFFSET @offset ROWS FETCH NEXT 11 ROWS ONLY`,{...args,offset:Number(params.offset)});
      return {items:rows.slice(0,10),more:rows.length>10};
    }
    exact(body,['id','revision','action','data']);
    const {id,action,data,revision}=body;
    guard(isUuid(id),400);
    const row=await one(q,`SELECT h.agreement_id,h.details,h.revision,h.fee,u.name,SYSUTCDATETIME() AS moment`
      +source.replace('handovers h','handovers h WITH(UPDLOCK,HOLDLOCK)')+
      " AND JSON_VALUE(h.details,'$.dispute.id')=@id",{...args,id});
    guard(row);
    const now=row.moment.getTime();
    const stored=JSON.parse(row.details);
    const state={...stored,fee:row.fee};
    const c=state.dispute;
    guard(!sameId(c.previous,args.actor));
    if(action==='inspect'){
      exact(data,[]);
      const mine=sameId(c.reviewer,args.actor);
      const details=caseView(state,now);
      if(!mine){delete details.history;}
      return {id,revision:row.revision,details,actions:reviewerActions(state,args.actor,now),
        ...(mine?{amount:state.adjustedFee??row.fee,original:row.fee,remaining:balance(state),credits:credits(state),pending:state.pending,
          reference:state.reference,submitted:state.submitted??balance(state),returned:state.returnedProof}:{})};
    }
    guard(row.revision===revision,409);
    if(action==='image'){
      exact(data,['photo']);
      guard(sameId(c.reviewer,args.actor)&&Number.isSafeInteger(data.photo));
      const record=image=>readProof(q,{agreement:row.agreement_id},state,args.actor,'review',data.photo,image,now);
      if((c.history.some(h=>h.photo===data.photo)||credits(state).some(r=>r.bankProof===data.photo))&&state.caseImages?.[data.photo]){
        return record(state.caseImages[data.photo]);
      }
      guard([state.pending,state.returnedProof,...credits(state).map(r=>r.proof)].includes(data.photo));
      const proof=await one(q,`SELECT image FROM dbo.lk_fee_slips WHERE agreement_id=@agreement AND revision=@revision
        UNION ALL SELECT image FROM dbo.lk_fee_corrections WHERE agreement_id=@agreement AND revision=@revision`,
      {agreement:row.agreement_id,revision:data.photo});
      guard(proof);return record(proof.image.toString('base64'));
    }
    const name=row.name?.trim();
    guard(name&&!name.includes('@')&&name.length<=100,409);
    const next=reviewChange(state,args.actor,name,action,data,now);
    await savePrivatePhoto(q,row.agreement_id,next,body);
    delete next.fee;
    guard(await one(q,`UPDATE dbo.lk_home_handovers SET details=@details,revision=revision+1
      OUTPUT INSERTED.revision WHERE agreement_id=@agreement AND revision=@revision`,
    {agreement:row.agreement_id,revision,details:JSON.stringify(next)}),409);
    return {saved:true};
  });
}
