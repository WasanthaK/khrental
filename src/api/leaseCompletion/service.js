import {meetingView} from './execution.js';
import { audit, current, deny, caseEligible, instant, member, openCase, partyCommand, requireValue, sideOf } from './cases.js';

// Each store gives the operation an isolated copy and commits once. The host
// resolves a verified session independently of the request body on every call.
export function practiceDesk({store, authenticate, clock, handlers = {}, professionalAccess = () => false}) {
  return async function act(session, caseId, action, input = {}) {
    const identity=await authenticate(session);
    requireValue(identity?.workspace && identity.id);
    requireValue(typeof action==='string' && input && typeof input==='object' && !Array.isArray(input));
    const data=structuredClone(input);
    const outcome=await store.transaction(identity.workspace, original => {
      const now=instant(clock());
      const db=structuredClone(original);
      const actor=member(db,identity.id,now);
      const event=Object.hasOwn(handlers,action) || ['start','view','review','link','open-link','revise','approve',
        'advice','private-file','revoke','preview','download','read','tasks'].includes(action) ? action : 'unknown';
      try {
        requireValue(db.practiceOnly===true && db.id===identity.workspace && actor && event!=='unknown');
        let result;
        let c=db.cases.find(x=>x.id===caseId && x.workspace===identity.workspace);
        if (action==='start') {
          requireValue(!caseId && actor.homes?.includes(data.home));
          c=openCase(db,actor,data,now);
          result={id:c.id};
        } else {
          requireValue(c);
          const side=sideOf(c,actor.id);
          requireValue(!side || actor.roles.includes(side));
          const ctx={c,actor,db,now,side,v:current(c),clear:caseEligible(c,db,now)};
          if (!db.starts && ['assign','engage','acceptQuote','release','appointment','reconvene','attendance','signature','approve','consentNotary'].includes(action)) {
            deny('PAUSED');
          }
          if (action==='tasks') {
            requireValue(actor.id===db.handler && actor.strong && actor.roles.includes('operations'));
            result={tasks:c.tasks,policy:c.rule,refreshRequired:!ctx.clear};
          } else if (['preview','download','read'].includes(action)) {
            const file=c.files.find(f=>f.id===data.id && f.version===ctx.v.number && data.version===f.version);
            requireValue(file && (actor.id===file.client || professionalAccess(ctx,file)));
            result={content:file.content,kind:file.kind};
          } else if (Object.hasOwn(handlers,action)) {
            result=handlers[action](ctx,data);
          } else {
            result=partyCommand(ctx,action,data);
            if ((action==='review' || action==='view') && !result.referral) {
              Object.assign(result,meetingView(ctx));
              if (action==='review' && handlers.costs) {result.costs=handlers.costs(ctx);}
            }
          }
        }
        audit(db,actor.id,event,now,c.id);
        return {state:db,result:structuredClone(result)};
      } catch (error) {
        if (![404,409].includes(error.status)) {throw error;}
        // Denials append a redacted event without committing partial work.
        audit(original,identity.id,event,now,caseId || '', 'denied');
        return {state:original,error:error.code};
      }
    });
    if (outcome.error) {deny(outcome.error);}
    return outcome.result;
  };
}
