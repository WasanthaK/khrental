import {isRehearsalOffer} from '../leaseRehearsal.js';
import {loadPracticeContext} from '../leaseCompletion/practiceContext.js';
import {requireValue} from '../leaseCompletion/cases.js';
import {newLetting,runLetting} from './brokerJourney.js';

// Only the disposable practice schema has this column. The case is already locked
// and bound to the authenticated owner, renter or named professional by the host.
export async function coordinateCase(q,context,owner,professional,body) {
  const {row,roster,assigned}=context;
  const role=professional?assigned.duty:owner?'owner':'renter';
  requireValue(!professional || ['broker','relief','reviewer'].includes(role));
  requireValue(JSON.parse(row.profile).practiceOnly===true);
  const people={owner:row.principal,renter:row.renteeid};
  for (const person of roster.filter(r=>['broker','relief','reviewer'].includes(r.duty))) {
    requireValue(!people[person.duty] && person.alias===person.duty);
    people[person.duty]=person.actor_id;
  }
  const key={tenant:row.tenant_id,agreement:row.id};
  const [saved]=await q(`SELECT broker_journey FROM dbo.lease_practice_cases WITH(UPDLOCK,HOLDLOCK)
    WHERE tenant_id=@tenant AND agreement_id=@agreement`,key);
  requireValue(saved);
  const now=new Date(row.db_now).getTime();
  const record=saved.broker_journey?JSON.parse(saved.broker_journey):{bindings:{},state:newLetting(now)};
  for (const [person,id] of Object.entries(people)) {
    requireValue(!record.bindings[person] || record.bindings[person]===id);
    record.bindings[person]=id;
  }
  if (body?.action==='invite' || body?.action==='replace') {
    requireValue(people[body.action==='invite'?'broker':'relief']);
  }
  const {state,view}=runLetting(record.state,role,body,now);
  if (state.revision!==record.state.revision) {
    const [updated]=await q(`UPDATE dbo.lease_practice_cases SET broker_journey=@journey
      OUTPUT INSERTED.agreement_id WHERE tenant_id=@tenant AND agreement_id=@agreement`,
    {...key,journey:JSON.stringify({bindings:record.bindings,state})});
    requireValue(updated,'TASK_CHANGED');
  }
  return {task:view};
}

export function brokerCommand({actor,owner,professional,body,id,env,store}) {
  requireValue(env.NODE_ENV==='test' && env.LK_BROKER_PRACTICE==='true' &&
    id.toLowerCase()===env.LEASE_REHEARSAL_ENQUIRY_ID?.toLowerCase() && !(owner && professional));
  const work=async(q,e)=>{
    requireValue(isRehearsalOffer(e,env));
    const context=await loadPracticeContext(q,e,actor,owner,professional);
    return coordinateCase(q,context,owner,professional,body);
  };
  return professional?store.withPracticeAssignment(actor,id,work):store.withEnquiry(actor,id,owner,work,true,owner);
}
