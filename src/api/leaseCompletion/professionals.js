import {randomUUID} from 'node:crypto';
import {deny, digest, instant, member, requireValue, text, current, revise} from './cases.js';

export function qualified(db, person, role, c, now) {
  const entry=member(db,person,now);
  return Boolean(entry?.strong && db.credentials.some(k=>k.person===person && k.role===role &&
    k.second && !k.suspended && k.until>now && k.district===c.district &&
    k.language===current(c).document.language && (role!=='notary' || k.warrant)));
}
function credential(ctx,data) {
  const {db,actor,now}=ctx;
  requireValue(actor.strong && actor.roles.some(r=>['reviewer','checker'].includes(r)) &&
    actor.id!==data.person && member(db,data.person,now)?.strong);
  requireValue(['lawyer','notary'].includes(data.role) && data.goodStanding===true && data.officeChecked===true &&
    data.accessChecked===true && instant(data.until)>now && (data.role!=='notary'|| data.warrant), 'CHECK_CREDENTIAL');
  const record={id:randomUUID(),person:data.person,role:data.role,first:actor.id,until:data.until,
    district:text(data.district),language:text(data.language),source:text(data.source),
    warrant:data.role==='notary'?text(data.warrant):null,verifiedAt:now};
  db.credentials.push(record);
  return {id:record.id};
}
function countersign({db,actor,now},data) {
  const record=db.credentials.find(x=>x.id===data.id && !x.second && !x.suspended && x.until>now);
  requireValue(record && actor.strong && actor.roles.some(r=>['reviewer','checker'].includes(r)) &&
    ![record.first,record.person].includes(actor.id) && data.confirm===true);
  record.second=actor.id;
  return {verified:true};
}
function revoke(c,client,now) {
  for (const g of c.grants) {if (g.client===client && !g.revoked) {g.revoked=now;}}
}
function suspend({actor,db,now},data) {
  requireValue(actor.roles.includes('operations') && actor.strong && actor.id===db.handler);
  const records=db.credentials.filter(x=>x.person===data.person);
  requireValue(records.length);
  for (const k of records) {k.suspended=now;}
  for (const record of db.cases) {
    for (const side of ['owner','renter']) {
      const engagement=record.reviews[side].engagement;
      if (engagement?.person===data.person) {
        engagement.status='suspended';
        revoke(record,record[side],now);
        db.incidents.push({caseId:record.id,task:'reconfirm-service',owner:db.handler,at:now});
      }
    }
    for (const [side,choice] of Object.entries(record.notaryChoices || {})) {
      if (choice.person===data.person) {
        record.history.push({type:'notary-consent-ended',side,choice,at:now});
        delete record.notaryChoices[side];
      }
    }
    if (record.tasks.notary.owner===data.person) {
      record.history.push({type:'officer-suspended',at:now,priorOwner:data.person,
        appointment:record.appointment,deadline:record.tasks.filing.originalDue});
      record.tasks.notary.owner=db.handler;
      record.tasks.filing.owner=db.handler;
      if (!current(record).signatures.length) {
        record.appointment=null;
        record.tasks.notary.status='reschedule';
      }
      db.incidents.push({caseId:record.id,task:'replace-notary',owner:db.handler,at:now});
    }
  }
  return {suspended:true};
}
function engage(ctx,data) {
  const {c,db,actor,side,now,v,clear}=ctx;
  requireValue(side && clear && c.reviews[side].state==='requested' && !v.signatures.length &&
    data.consent===true && data.version===v.number && db.servicesCleared &&
    qualified(db,data.person,'lawyer',c,now) && ![c.owner,c.renter].includes(data.person));
  const other=c.reviews[side==='owner'?'renter':'owner'].engagement;
  requireValue(other?.person!==data.person && instant(data.until)>now,'CHECK_CONFLICT');
  const previous=c.reviews[side].engagement;
  if (previous) {
    revoke(c,actor.id,now);
    c.history.push({type:'assignment',record:structuredClone(previous)});
  }
  const e={id:randomUUID(),person:data.person,client:actor.id,version:v.number,consented:now,
    until:data.until,status:'screening',quotes:[],proposals:[]};
  c.reviews[side].engagement=e;
  return {id:e.id};
}
function assignment(ctx,id) {
  const {actor,db,c,now,v}=ctx;
  const e=Object.values(c.reviews).find(r=>r.state==='requested' && r.engagement?.id===id)?.engagement;
  requireValue(ctx.clear && db.servicesCleared && e && e.version===v.number && e.until>now &&
    [e.person,e.client].includes(actor.id) && qualified(db,e.person,'lawyer',c,now) && member(db,e.client,now));
  return e;
}
function screen(ctx,data) {
  const e=assignment(ctx,data.id);
  requireValue(e.person===ctx.actor.id && e.status==='screening');
  // The conflict screen never includes the package, identity proofs or advice.
  if (!data.decision) {
    return {client:ctx.c.owner===e.client?'owner':'renter',propertyRef:ctx.c.home,
      parties:[ctx.c.owner,ctx.c.renter].map(id=>text(member(ctx.db,id,ctx.now)?.screenName))};
  }
  requireValue(['clear','conflict','declined'].includes(data.decision));
  e.status=data.decision;
  return {status:e.status};
}
function quote(ctx,data) {
  const e=assignment(ctx,data.id);
  requireValue(e.person===ctx.actor.id && ['clear','quoted'].includes(e.status) && instant(data.expires)>ctx.now &&
    data.expires<=e.until && ['review','negotiation','completion'].includes(data.scope));
  requireValue(Array.isArray(data.items) && data.items.length && data.items.length<=20 &&
    data.items.every(i=>i && Number.isSafeInteger(i.minor) && i.minor>=0) &&
    Number.isInteger(data.revisions) && data.revisions>=0 && instant(data.target)>ctx.now,'CHECK_QUOTE');
  const terms={scope:data.scope,items:data.items.map(i=>({label:text(i.label),minor:i.minor})),currency:'LKR',
    target:data.target,expires:data.expires,revisions:data.revisions,cancellation:text(data.cancellation),
    complaint:text(data.complaint),payee:e.person,client:e.client,package:ctx.v.digest,sequence:e.quotes.length+1};
  e.status='quoted';
  e.quotes.push({terms,hash:digest(terms),accepted:[]});
  return {hash:digest(terms)};
}
function acceptQuote(ctx,data) {
  const e=assignment(ctx,data.id);
  const q=e.quotes.at(-1);
  requireValue(e.status==='quoted' && data.confirm===true && q.hash===data.hash && q.terms.expires>ctx.now,'QUOTE_EXPIRED');
  if (!q.accepted.includes(ctx.actor.id)) {q.accepted.push(ctx.actor.id);}
  if (q.accepted.length===2) {e.status='engaged';}
  return {engaged:e.status==='engaged'};
}
function release(ctx,data) {
  const e=assignment(ctx,data.id);
  requireValue(ctx.actor.id===e.client && e.status==='engaged' && data.confirm===true && data.version===ctx.v.number &&
    instant(data.until)>ctx.now && data.until<=e.until && Array.isArray(data.files));
  for (const id of data.files) {
    requireValue(ctx.c.files.some(f=>f.id===id && f.client===e.client && f.version===e.version));
  }
  revoke(ctx.c,e.client,ctx.now);
  const g={id:randomUUID(),person:e.person,assignment:e.id,client:e.client,files:data.files,version:e.version,
    issued:ctx.now,until:data.until};
  ctx.c.grants.push(g);
  return {id:g.id};
}
function activeGrant(ctx) {
  const {actor,c,v,now}=ctx;
  const g=c.grants.find(x=>x.person===actor.id && x.version===v.number && !x.revoked && x.until>now);
  requireValue(g && assignment(ctx,g.assignment).status==='engaged');
  return g;
}
export function professionalAccess(ctx,file) {
  const g=activeGrant(ctx);
  return g.client===file.client && g.files.includes(file.id);
}
function advise(ctx,data) {
  const g=activeGrant(ctx);
  const id=randomUUID();
  ctx.c.files.push({id,kind:'advice',client:g.client,assignment:g.assignment,version:g.version,content:text(data.content,30000)});
  g.files.push(id);
  return {id};
}
function releaseChange(ctx,data) {
  const {actor,c,v,side,now}=ctx;
  requireValue(side && data.confirm===true && data.version===v.number && !v.signatures.length);
  const e=assignment(ctx,data.id);
  requireValue(e.client===actor.id && e.status==='engaged');
  const proposal={id:randomUUID(),from:side,change:text(data.change,4000),version:v.number,status:'proposed',at:now};
  e.proposals.push(proposal);
  c.proposals ||= [];
  c.proposals.push({...proposal});
  return {id:proposal.id};
}
function respond(ctx,data) {
  const {c,v,side,now}=ctx;
  const p=c.proposals?.find(x=>x.id===data.id && x.status==='proposed' && x.version===v.number);
  requireValue(side && p && side!==p.from && !v.signatures.length && typeof data.accept==='boolean');
  p.status=data.accept?'accepted':'rejected';
  if (!data.accept) {return {status:'negotiation'};}
  // Even a negotiated amendment requires both parties to approve a new version.
  return revise(c,{version:v.number,digest:v.digest,package:{...v.document,body:v.document.body+'\n'+p.change}},now);
}
export const professionalActions={credential,countersign,suspend,engage,screen,quote,acceptQuote,release,advise,releaseChange,respond,
  terms(ctx,data) {
    const e=assignment(ctx,data.id);
    if (!['quoted','engaged'].includes(e.status)) {deny();}
    return e.quotes.at(-1);
  },
  fileList(ctx) {
    const g=activeGrant(ctx);
    return {package:ctx.v.document,files:g.files};
  },
  proposals(ctx) {
    requireValue(ctx.side);
    return (ctx.c.proposals || []).filter(p=>p.version===ctx.v.number);
  },
  myFiles(ctx) {
    requireValue(ctx.side);
    return ctx.c.files.filter(f=>f.client===ctx.actor.id && f.version===ctx.v.number).map(({id,kind})=>({id,kind}));
  }
};
