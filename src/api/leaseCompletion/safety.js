import {meetingView} from './execution.js';
import {caseEligible,current,digest, requireValue} from './cases.js';

function operator({actor,db}) {
  requireValue(actor.id===db.handler && actor.strong && actor.roles.includes('operations'));
}

// A rehearsal can identify gaps. It has no authority to launch a real case.
// Only host-held evidence is considered. Never accept approvals from a request.
const requirements=[
  ['D1','Counsel and product','Review service scope and engagement terms.'],
  ['D2','Notary and counsel','Verify the route, attendance and filing instructions.'],
  ['D3','Finance and professional','Review the basis, payment route and evidence.'],
  ['D4','Privacy and operations','Repeat access, retention and incident checks.'],
  ['D5','Engineering and QA','Pass all 35 checks and repeat recovery.'],
  ['D6','Product and operations','Obtain separate written authority for one defined case.'],
  ['support','Operations','Name a current duty operator and backup.'],
  ['defects','Engineering','Fix and rerun each critical failure.']
];
function decision(ctx) {
  operator(ctx);
  const report=ctx.db.rehearsalEvidence || {};
  const blockers=[];
  for (const [id,owner,retest] of requirements) {
    const entry=report[id];
    const ok=entry?.passed===true && typeof entry.reference==='string' && entry.reference.trim() && entry.until>ctx.now;
    const staff=id==='support' && (!ctx.db.people.some(p=>p.id===entry?.backup && p.active && p.strong &&
      p.id!==ctx.actor.id && p.expires>ctx.now && p.roles.includes('operations')));
    if (!ok || staff || (id==='D5' && entry.checks!==35) || (id==='defects' && entry.open!==0)) {
      blockers.push({id,owner,retest});
    }
  }
  return {live:false,status:blockers.length?'hold':'human-review',blockers};
}
function pause(ctx) {
  operator(ctx);
  if (ctx.db.starts) {
    ctx.db.starts=false;
    ctx.db.paused={by:ctx.actor.id,at:ctx.now};
  }
  return {newStarts:false,live:false};
}
function workList(ctx) {
  operator(ctx);
  const {db,now}=ctx;
  const items=[];
  for (const c of db.cases) {
    const tasks={...c.tasks};
    const meeting=meetingView({c,db,v:current(c),now,clear:caseEligible(c,db,now)});
    if (meeting.signingReview || meeting.reschedule) {
      tasks.notary={...tasks.notary,status:meeting.signingReview?'review-signing':'reschedule',
        owner:meeting.signingReview==='notary'?tasks.notary.owner:db.handler};
    }
    if (c.renewal) {
      tasks['renewal-classification']=c.renewal.tasks.classification;
      tasks['renewal-authority']=c.renewal.tasks.authority;
    }
    for (const [name,task] of Object.entries(tasks)) {
      if (!task.required || ['classified','verified','exempt','complete','registered','attested'].includes(task.status)) {continue;}
      items.push({caseRef:digest(c.id),task:name,owner:task.owner,status:task.status,originalDue:task.originalDue,
        due:task.due,overdue:Boolean(task.due && task.due<ctx.now)});
    }
  }
  return {newStarts:db.starts,items,incidents:db.incidents.map(({caseId,task,owner,at})=>({caseRef:digest(caseId),task,owner,at}))};
}
export const safetyActions={pause,workList,decision};
