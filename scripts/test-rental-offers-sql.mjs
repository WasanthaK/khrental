import {loadRentalReservationReadiness} from '../src/api/platform/tenancyActivation.js';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import puppeteer from 'puppeteer';
import {createPublicListingsRouter} from '../src/api/publicListings/router.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import sql from 'mssql';
import {createEnquiryStore} from '../src/api/enquiries/store.js';
import {createOfferStore,retireClosedRentalOffers} from '../src/api/enquiries/offerStore.js';
import {createApplicationStore} from '../src/api/enquiries/applicationStore.js';
import {parseOfferAction} from '../src/api/enquiries/offerContract.js';
import {parseEnquiry} from '../src/api/enquiries/contract.js';
import {parseApplicationAction} from '../src/api/enquiries/applicationContract.js';
import {PUBLIC_LISTING_ELIGIBILITY_SQL,PUBLIC_LISTING_SELECT_SQL} from '../src/api/publicListings/store.js';
import {PUBLIC_MEDIA_ELIGIBILITY_SQL} from '../src/api/publicListings/media.js';
import {inspectRentalOffers} from './inspect-rental-offers-schema.mjs';

export const verifyRentalOffers=async({pool,query:q,owner,foreignOwner,denyExpired=async()=>{}})=>{
 assert.equal(process.env.PROPERTY_RENTAL_OFFERS_SCHEMA_READY,'true','Hold predicates must be included in this actual SQL proof');
 await pool.request().batch(fs.readFileSync('migrations/20261029_01_rental_offers_and_holds.sql','utf8'));
 let inspection=await inspectRentalOffers(pool);assert.equal(inspection.satisfied,true,inspection.detail);
 await q('DISABLE TRIGGER dbo.TR_agreements_rental_occupancy ON dbo.agreements');
 assert.equal((await inspectRentalOffers(pool)).satisfied,false);
 await q('ENABLE TRIGGER dbo.TR_agreements_rental_occupancy ON dbo.agreements');
 await q("ALTER TABLE dbo.property_rental_offers NOCHECK CONSTRAINT CK_property_rental_offers_money");
 assert.equal((await inspectRentalOffers(pool)).satisfied,false);
 await q("ALTER TABLE dbo.property_rental_offers WITH CHECK CHECK CONSTRAINT CK_property_rental_offers_money");
 const store=createOfferStore({poolProvider:async()=>pool}),enquiries=createEnquiryStore({poolProvider:async()=>pool});
 const applications=createApplicationStore({poolProvider:async()=>pool});
 const reservation=(id,status='signed')=>loadRentalReservationReadiness({query:async(statement,args)=>(await q(statement,args))[0],tenantId:owner.tenantId,agreement:{id,status},enabled:true});
 const uuid=()=>crypto.randomUUID();
 const request=(action,version,own=false,extra={})=>parseOfferAction({action,version,requestId:uuid(),...extra},own);
 const deadlines=()=>({offerUntil:new Date(Date.now()+86400000).toISOString(),holdUntil:new Date(Date.now()+2*86400000).toISOString()});
 const terms=()=>({applicationVersion:1,unitId:null,rent:'100.00',deposit:'200.00',fees:'0.00',startDate:new Date(Date.now()+3*86400000).toISOString().slice(0,10),endDate:new Date(Date.now()+366*86400000).toISOString().slice(0,10),terms:'Synthetic accepted terms. Reservation expires at the exact stated deadline.',...deadlines()});
 const property=async(units=0)=>{
  const id=uuid(),listingId=uuid();
  await q("INSERT properties(id,tenant_id,status,country_code,propertytype,rentalvalues) VALUES(@id,@tenantId,'available','LK','house',N'{\"listingCategory\":\"residential\",\"rent\":100}')",{id,tenantId:owner.tenantId});
  await q("INSERT public_listing_preferences(public_id,property_id,tenant_id,country_code,opted_out,public_headline,location_label) VALUES(@listingId,@id,@tenantId,'LK',0,'Synthetic rental','General area')",{id,listingId,tenantId:owner.tenantId});
  const unitIds=[];
  for(let n=0;n<units;n++){const unit=uuid();unitIds.push(unit);await q("INSERT property_units(id,tenant_id,propertyid,status,unitnumber) VALUES(@id,@tenantId,@propertyId,'available',@label)",{id:unit,tenantId:owner.tenantId,propertyId:id,label:'Unit '+n});}
  return {id,listingId,unitIds};
 };
 const candidate=async p=>{
  const actor={actorId:uuid(),authId:uuid(),sessionId:uuid()},authUser=uuid(),email=uuid()+'@example.invalid';
  await q("INSERT app_users(id,auth_id,tenant_id,name,email,role,user_type,status) VALUES(@actorId,@authId,NULL,'Synthetic seeker',@email,'authenticated','seeker','active')",{...actor,email});
  await q(`INSERT auth_users(id,auth_id,app_user_id,email,role,metadata) VALUES(@authUser,@authId,@actorId,@email,'authenticated',N'{"global_email_verified":true}')`,{...actor,email,authUser});
  await q('INSERT public_signup_challenges(email_normalized,sent_at,consumed_at) VALUES(@email,SYSUTCDATETIME(),SYSUTCDATETIME())',{email});
  await q('INSERT auth_sessions(id,auth_user_id,expires_at) VALUES(@sessionId,@authUser,DATEADD(day,1,SYSUTCDATETIME()))',{...actor,authUser});
  const saved=await enquiries.submit(actor,parseEnquiry({listingId:p.listingId,country:'LK',requestId:uuid(),message:'Synthetic rental enquiry',consent:true}));
  const id=saved.receipt.id;
  await q(`INSERT property_applications(enquiry_id,status,move_in_date,occupants,term_months,statement,consent_version,consent_at,version)
   VALUES(@id,'accepted',@date,1,12,'Synthetic accepted proposal','rental-application-v1',SYSUTCDATETIME(),1)`,{id,date:new Date(terms().startDate)});
  return {actor,id};
 };
 const available=async p=>Boolean((await q(`SELECT p.id ${PUBLIC_LISTING_ELIGIBILITY_SQL} AND pref.public_id=@listingId`,{listingId:p.listingId}))[0]);
 const p=await property(),c=await candidate(p);
 const issue=request('issue',0,true,{...terms(),firstRentBeforeKeys:false});
 await denyExpired('owner rental offer issue',()=>store.change(owner,c.id,issue,true));
 const issued=await store.change(owner,c.id,issue,true);assert.equal(issued.offer.status,'offered');
 await assert.rejects(q("UPDATE property_rental_offers SET status='accepted',accepted_at=SYSUTCDATETIME(),consent_version=NULL WHERE enquiry_id=@id",{id:c.id}),e=>e.number===547,'Acceptance cannot omit retained consent evidence, even outside the HTTP contract');
 assert.equal((await store.change(owner,c.id,issue,true)).offer.version,1);
 await assert.rejects(store.get(foreignOwner,c.id,true),{code:'ENQUIRY_NOT_FOUND'});
 await assert.rejects(store.change(owner,c.id,{...issue,payloadHash:'changed'},true),{code:'OFFER_REQUEST_CONFLICT'});
 const acceptance=request('accept',1,false,{consent:true});
 const retries=await Promise.allSettled([store.change(c.actor,c.id,acceptance),store.change(c.actor,c.id,acceptance)]);
 assert.ok(retries.some(x=>x.status==='fulfilled'));
 for(const x of retries){if(x.status==='rejected'){assert.equal(x.reason.code,'ENQUIRY_RETRY');}}
 assert.equal((await store.change(c.actor,c.id,acceptance)).offer.version,2);
 assert.equal(await available(p),false,'Accepted whole-property hold hides the catalog/detail/enquiry source');
 await q('CREATE TABLE dbo.public_listing_media(listing_public_id UNIQUEIDENTIFIER)');
 await q('INSERT dbo.public_listing_media VALUES(@listingId)',{listingId:p.listingId});
 assert.equal((await q(`SELECT m.listing_public_id ${PUBLIC_MEDIA_ELIGIBILITY_SQL} AND pref.public_id=@listingId`,{listingId:p.listingId})).length,0,'Copied photo URLs use the same hold predicate');
 await assert.rejects(store.change(c.actor,c.id,request('accept',1,false,{consent:true})),{code:'OFFER_CHANGED'});
 const templateId=uuid();await q("INSERT agreement_templates(id,tenant_id,name,version,content) VALUES(@id,@tenantId,'Synthetic template',1,'<p>Agreed rental: {{monthlyRent}}</p>')",{id:templateId,tenantId:owner.tenantId});
 const beforeUsers=(await q('SELECT COUNT(*) AS n FROM app_users'))[0].n;
 const beforeAuth=(await q('SELECT COUNT(*) AS n FROM auth_users'))[0].n;
 const prepare=request('agreement',2,true,{templateId});
 await denyExpired('owner agreement preparation',()=>store.change(owner,c.id,prepare,true));
 const prepared=await store.change(owner,c.id,prepare,true),agreementId=prepared.offer.agreementId;
 assert.equal(prepared.offer.firstRentBeforeKeys,false);
 const created=(await q('SELECT terms,content FROM agreements WHERE id=@id',{id:agreementId}))[0];
 assert.equal(JSON.parse(created.terms).firstRentBeforeKeys,false);
 assert.match(created.content,/agreed rent due date/);
 assert.equal(prepared.offer.status,'agreement');assert.ok(agreementId);
 assert.deepEqual(await reservation(agreementId),{valid:true});
 assert.equal((await store.change(owner,c.id,prepare,true)).offer.agreementId,agreementId);
 assert.equal((await q('SELECT COUNT(*) AS n FROM app_users'))[0].n,beforeUsers);
 assert.equal((await q('SELECT COUNT(*) AS n FROM auth_users'))[0].n,beforeAuth);
 assert.equal((await q('SELECT COUNT(*) AS n FROM tenant_memberships WHERE app_user_id=@id',{id:c.actor.actorId}))[0].n,1);
 assert.equal((await q('SELECT role FROM tenant_memberships WHERE app_user_id=@id',{id:c.actor.actorId}))[0].role,'rentee');
 assert.equal((await enquiries.list(c.actor,false,0,true)).items[0].id,c.id,'Converted identity retains own enquiry history');
 assert.equal((await enquiries.list(c.actor)).items[0].id,c.id,'Personal enquiry history remains actor-owned after joining a workspace');
 await assert.rejects(q('UPDATE agreements SET rentamount=101 WHERE id=@id',{id:agreementId}),e=>e.number===51102);
 await assert.rejects(q("UPDATE agreements SET status='active' WHERE id=@id",{id:agreementId}),e=>e.number===51104);
 await q("UPDATE agreements SET signature_status='completed',signature_completed_at=SYSUTCDATETIME() WHERE id=@id",{id:agreementId});
 assert.equal((await q('SELECT status FROM agreements WHERE id=@id',{id:agreementId}))[0].status,'draft','Signing alone does not activate');
 await assert.rejects(q("UPDATE agreements SET status='active' WHERE id=@id",{id:agreementId}),e=>e.number===51104);
 await q("INSERT tenancy_deposit_transactions(tenant_id,agreement_id,transaction_type,status,amount) VALUES(@tenantId,@id,'security_deposit','received',200)",{tenantId:owner.tenantId,id:agreementId});
 const checklistId=uuid();await q("INSERT tenancy_move_in_checklists(id,tenant_id,agreement_id,status) VALUES(@checklistId,@tenantId,@id,'completed')",{checklistId,tenantId:owner.tenantId,id:agreementId});
 await q("INSERT tenancy_move_in_checklist_items(tenant_id,checklist_id,is_required,status) VALUES(@tenantId,@checklistId,1,'pending')",{checklistId,tenantId:owner.tenantId});
 await assert.rejects(q("UPDATE agreements SET status='active' WHERE id=@id",{id:agreementId}),e=>e.number===51104);
 await q("UPDATE tenancy_move_in_checklist_items SET status='completed' WHERE checklist_id=@checklistId",{checklistId});
 await q("UPDATE agreements SET status='active' WHERE id=@id",{id:agreementId});
 await q('UPDATE property_rental_offers SET offer_until=DATEADD(day,-3,SYSUTCDATETIME()),hold_until=DATEADD(day,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id:c.id});
 assert.equal((await store.get(c.actor,c.id)).agreement.status,'active');assert.equal(await available(p),false);
 await q("UPDATE agreements SET terms=JSON_MODIFY(terms,'$.billingDay',10) WHERE id=@id",{id:agreementId});
 await assert.rejects(store.change(c.actor,c.id,request('withdraw',3)),{code:'RENTAL_ALREADY_ACTIVE'});
 await q("UPDATE tenant_memberships SET status='revoked' WHERE app_user_id=@id",{id:c.actor.actorId});
 assert.equal((await store.get(c.actor,c.id)).agreement.id,agreementId,'Revoked workspace access does not erase verified personal rental history');
 // A closure before the reservation deadline must release public stock,
 // including legacy closed rows before any lazy retirement write occurs.
 await q('UPDATE property_rental_offers SET offer_until=DATEADD(day,1,SYSUTCDATETIME()),hold_until=DATEADD(day,2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id:c.id});
 assert.equal(await available(p),false,'an active tenancy still suppresses stock');
 await q("UPDATE agreements SET status='closed' WHERE id=@id",{id:agreementId});
 assert.equal(await available(p),true,'closed linked reservation cannot hide available stock until its old deadline');
 // A malformed pointer to another closed dwelling must remain fail-closed.
 const unrelatedClosedProperty=await property(),unrelatedClosedId=uuid();
 await q("INSERT agreements(id,tenant_id,propertyid,status) VALUES(@id,@tenantId,@propertyId,'closed')",{id:unrelatedClosedId,tenantId:owner.tenantId,propertyId:unrelatedClosedProperty.id});
 await q('UPDATE property_rental_offers SET agreement_id=@agreementId WHERE enquiry_id=@id',{agreementId:unrelatedClosedId,id:c.id});
 assert.equal(await available(p),false,'a different closed dwelling cannot release this hold');
 assert.equal(await retireClosedRentalOffers(q,{tenantId:owner.tenantId,propertyId:p.id}),0);
 await q('UPDATE property_rental_offers SET agreement_id=@agreementId WHERE enquiry_id=@id',{agreementId,id:c.id});
 assert.equal(await available(p),true);
 const retirement={tenantId:owner.tenantId,propertyId:p.id,agreementId};
 assert.equal(await retireClosedRentalOffers(q,{...retirement,tenantId:foreignOwner.tenantId}),0);
 assert.equal(await retireClosedRentalOffers(q,{...retirement,agreementId:uuid()}),0);
 // If retirement audit fails, the same transaction must retain the old hold.
 await pool.request().batch("CREATE TRIGGER dbo.closed_offer_fixture_rollback ON dbo.property_rental_offer_events AFTER INSERT AS BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE event_type='tenancy_closed') THROW 51099,'CLOSED_OFFER_AUDIT_ROLLBACK',1; END");
 const releaseTx=new sql.Transaction(pool);await releaseTx.begin();
 const releaseQuery=async(statement,params={})=>{
   const r=new sql.Request(releaseTx);for(const [key,value] of Object.entries(params)){r.input(key,value);}
   return (await r.query(statement)).recordset||[];
 };
 try{await assert.rejects(retireClosedRentalOffers(releaseQuery,retirement),e=>e.number===51099);}
 finally{await releaseTx.rollback().catch(()=>{});await pool.request().batch('DROP TRIGGER dbo.closed_offer_fixture_rollback');}
 assert.equal((await q('SELECT status FROM property_rental_offers WHERE enquiry_id=@id',{id:c.id}))[0].status,'agreement');
 assert.equal(await retireClosedRentalOffers(q,retirement),1);
 assert.equal(await retireClosedRentalOffers(q,retirement),0,'retirement replay must not duplicate audit');
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offer_events WHERE enquiry_id=@id AND event_type='tenancy_closed'",{id:c.id}))[0].n,1);
 assert.equal((await store.get(c.actor,c.id)).offer.status,'invalidated');
 assert.equal((await store.get(c.actor,c.id)).offer.agreementId,agreementId,'retain original linked agreement history');
 const nextCandidate=await candidate(p);
 await store.change(owner,nextCandidate.id,request('issue',0,true,terms()),true);
 await store.change(nextCandidate.actor,nextCandidate.id,request('accept',1,false,{consent:true}));
 assert.equal(await retireClosedRentalOffers(q,retirement),0);
 assert.equal(await available(p),false,'a different valid reservation still withholds the property');
 await store.change(nextCandidate.actor,nextCandidate.id,request('withdraw',2));
 assert.equal(await available(p),true);
 // Cancel/recreate preserves the accepted commercial terms, identity and history.
 const replacementProperty=await property(),replacementCandidate=await candidate(replacementProperty);
 await store.change(owner,replacementCandidate.id,request('issue',0,true,{...terms(),firstRentBeforeKeys:true}),true);
 await store.change(replacementCandidate.actor,replacementCandidate.id,request('accept',1,false,{consent:true}));
 const cancelledDraft=await store.change(owner,replacementCandidate.id,request('agreement',2,true,{templateId}),true);
 assert.equal(cancelledDraft.offer.firstRentBeforeKeys,true);
 assert.match((await q('SELECT content FROM agreements WHERE id=@id',{id:cancelledDraft.offer.agreementId}))[0].content,/before key handover/);
 console.log('OFFER_FIRST_RENT_SQL=PASS checked unchecked accepted_terms');
 await assert.rejects(store.change(owner,replacementCandidate.id,request('agreement',3,true,{templateId}),true),{code:'RENTAL_HOLD_EXPIRED'});
 await q("UPDATE agreements SET status='cancelled' WHERE id=@id",{id:cancelledDraft.offer.agreementId});
 assert.equal((await store.get(owner,replacementCandidate.id,true)).canReplaceAgreement,true);
 assert.equal((await store.get(replacementCandidate.actor,replacementCandidate.id)).canReplaceAgreement,false);
 const newTemplate=uuid();await q("INSERT agreement_templates(id,tenant_id,name,version,content) VALUES(@id,@tenantId,'Replacement',1,'<p>For Tenant:</p><p>For Landlord:</p>')",{id:newTemplate,tenantId:owner.tenantId});
 const replace=request('agreement',3,true,{templateId:newTemplate});
 await assert.rejects(store.change(foreignOwner,replacementCandidate.id,replace,true),{code:'ENQUIRY_NOT_FOUND'});
 const replacement=await store.change(owner,replacementCandidate.id,replace,true);
 assert.notEqual(replacement.offer.agreementId,cancelledDraft.offer.agreementId);
 assert.deepEqual(replacement.offer.holdUntil,cancelledDraft.offer.holdUntil);
 assert.equal(replacement.offer.rent,cancelledDraft.offer.rent);
 assert.equal((await store.change(owner,replacementCandidate.id,replace,true)).offer.agreementId,replacement.offer.agreementId);
 await assert.rejects(store.change(owner,replacementCandidate.id,request('agreement',3,true,{templateId:newTemplate}),true),{code:'OFFER_CHANGED'});
 const oldRecord=(await q('SELECT status FROM agreements WHERE id=@id',{id:cancelledDraft.offer.agreementId}))[0];assert.equal(oldRecord.status,'cancelled');
 const newRecord=(await q('SELECT renteeid,templateid,terms FROM agreements WHERE id=@id',{id:replacement.offer.agreementId}))[0];
 assert.equal(newRecord.renteeid.toLowerCase(),replacementCandidate.actor.actorId.toLowerCase());
 assert.equal(newRecord.templateid.toLowerCase(),newTemplate.toLowerCase());assert.equal(JSON.parse(newRecord.terms).rentalOfferVersion,2);
 assert.equal((await q('SELECT COUNT(*) AS n FROM rental_offer_agreement_links WHERE enquiry_id=@id',{id:replacementCandidate.id}))[0].n,2);
 assert.deepEqual(await reservation(cancelledDraft.offer.agreementId),{valid:false});assert.deepEqual(await reservation(replacement.offer.agreementId),{valid:true});
 await q("UPDATE agreements SET status='cancelled',signature_status='completed' WHERE id=@id",{id:replacement.offer.agreementId});
 assert.equal((await store.get(owner,replacementCandidate.id,true)).canReplaceAgreement,false);
 await assert.rejects(store.change(owner,replacementCandidate.id,request('agreement',4,true,{templateId}),true),{code:'RENTAL_HOLD_EXPIRED'});
 await q("UPDATE agreements SET signature_status=NULL WHERE id=@id",{id:replacement.offer.agreementId});
 await q("UPDATE property_rental_offers SET hold_until=DATEADD(second,-1,SYSUTCDATETIME()),offer_until=DATEADD(day,-1,SYSUTCDATETIME()) WHERE enquiry_id=@id",{id:replacementCandidate.id});
 const expiredReplacement=await store.get(owner,replacementCandidate.id,true);assert.equal(expiredReplacement.canReplaceAgreement,false);
 await assert.rejects(store.change(owner,replacementCandidate.id,request('agreement',expiredReplacement.offer.version,true,{templateId}),true),{code:'RENTAL_HOLD_EXPIRED'});
 // Different seekers race for overlapping whole-property/unit holds.
 const multi=await property(2),whole=await candidate(multi),unit=await candidate(multi);
 await store.change(owner,whole.id,request('issue',0,true,terms()),true);
 await store.change(owner,unit.id,request('issue',0,true,{...terms(),unitId:multi.unitIds[0]}),true);
 const race=await Promise.allSettled([store.change(whole.actor,whole.id,request('accept',1,false,{consent:true})),store.change(unit.actor,unit.id,request('accept',1,false,{consent:true}))]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1,'Exactly one overlapping claim may succeed');
 for(const x of race){if(x.status==='rejected'){assert.ok(['ENQUIRY_RETRY','RENTAL_OCCUPANCY_CONFLICT','RENTAL_OFFER_UNAVAILABLE'].includes(x.reason.code),x.reason.code);}}
 const winner=race[0].status==='fulfilled'?whole:unit;
 const winning=(await store.get(winner.actor,winner.id)).offer;
 assert.equal(await available(multi),Boolean(winning.unitLabel),'Other available units remain visible');
 await store.change(winner.actor,winner.id,request('withdraw',winning.version));
 assert.equal(await available(multi),true);
 // Two seekers targeting the same unit must never both acquire a hold.
 const sameUnit=await property(1),sameCandidates=[await candidate(sameUnit),await candidate(sameUnit)];
 const sameRequests=sameCandidates.map(()=>request('accept',1,false,{consent:true}));
 for(const seeker of sameCandidates){await store.change(owner,seeker.id,request('issue',0,true,{...terms(),unitId:sameUnit.unitIds[0]}),true);}
 const sameRace=await Promise.allSettled(sameCandidates.map((seeker,index)=>store.change(seeker.actor,seeker.id,sameRequests[index])));
 assert.equal(sameRace.filter(result=>result.status==='fulfilled').length,1,'Exactly one same-unit reservation succeeds');
 for(const result of sameRace){if(result.status==='rejected'){assert.ok(['ENQUIRY_RETRY','RENTAL_OCCUPANCY_CONFLICT','RENTAL_OFFER_UNAVAILABLE'].includes(result.reason.code),result.reason.code);}}
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offers WHERE property_id=@id AND status='accepted'",{id:sameUnit.id}))[0].n,1);
 assert.equal(await available(sameUnit),false,'A hold on the only unit hides the property');
 const sameWinner=sameRace.findIndex(result=>result.status==='fulfilled'),winningSeeker=sameCandidates[sameWinner];
 await store.change(winningSeeker.actor,winningSeeker.id,request('withdraw',2));
 const replayAfterWithdrawal=await store.change(winningSeeker.actor,winningSeeker.id,sameRequests[sameWinner]);
 assert.equal(replayAfterWithdrawal.offer.status,'withdrawn','Old acceptance replay cannot resurrect a withdrawn hold');
 assert.equal(replayAfterWithdrawal.offer.version,3);
 assert.equal(await available(sameUnit),true);
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offer_events WHERE enquiry_id=@id AND event_type='accept'",{id:winningSeeker.id}))[0].n,1);
 console.log('RENTAL_SAME_UNIT_CONFLICT=PASS one_winner withdrawal_relist stale_acceptance_no_resurrection');
 // Independent units can both be held. A serialization retry is allowed, but
 // the identical request must succeed once the competing transaction settles.
 const independent=await property(2),independentCandidates=[await candidate(independent),await candidate(independent)];
 const independentRequests=independentCandidates.map(()=>request('accept',1,false,{consent:true}));
 for(let index=0;index<2;index++){await store.change(owner,independentCandidates[index].id,request('issue',0,true,{...terms(),unitId:independent.unitIds[index]}),true);}
 const independentRace=await Promise.allSettled(independentCandidates.map((seeker,index)=>store.change(seeker.actor,seeker.id,independentRequests[index])));
 for(let index=0;index<2;index++){
  if(independentRace[index].status==='rejected'){
   assert.equal(independentRace[index].reason.code,'ENQUIRY_RETRY');
   await store.change(independentCandidates[index].actor,independentCandidates[index].id,independentRequests[index]);
  }
  assert.equal((await store.get(independentCandidates[index].actor,independentCandidates[index].id)).offer.status,'accepted');
 }
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offers WHERE property_id=@id AND status='accepted'",{id:independent.id}))[0].n,2);
 assert.equal(await available(independent),false,'Holding every unit hides the property');
 await store.change(independentCandidates[0].actor,independentCandidates[0].id,request('withdraw',2));
 assert.equal(await available(independent),true,'Releasing one unit restores partial availability');
 assert.equal((await store.get(independentCandidates[1].actor,independentCandidates[1].id)).offer.status,'accepted','Other unit reservation remains intact');
 await store.change(independentCandidates[1].actor,independentCandidates[1].id,request('withdraw',2));
 assert.equal(await available(independent),true);
 console.log('RENTAL_DISTINCT_UNIT_CONCURRENCY=PASS both_held all_hidden partial_release other_hold_preserved');
 // Whole-property availability includes every unit's authoritative status,
 // even where legacy occupancy has no active agreement record.
 const partial=await property(2),partialCandidate=await candidate(partial);
 await q("UPDATE property_units SET status='occupied' WHERE id=@id",{id:partial.unitIds[0]});
 await assert.rejects(store.change(owner,partialCandidate.id,request('issue',0,true,terms()),true),{code:'RENTAL_DWELLING_UNAVAILABLE'});
 await store.change(owner,partialCandidate.id,request('issue',0,true,{...terms(),unitId:partial.unitIds[1]}),true);
 await store.change(partialCandidate.actor,partialCandidate.id,request('accept',1,false,{consent:true}));
 assert.equal(await available(partial),false);
 await store.change(partialCandidate.actor,partialCandidate.id,request('withdraw',2));
 assert.equal(await available(partial),true);
 // Existing active agreement writers must serialize across whole/unit records too.
 const occupancy=await property(1);
 const insertActive=unitId=>q("INSERT agreements(id,tenant_id,propertyid,unitid,status) VALUES(@id,@tenantId,@propertyId,@unitId,'active')",{id:uuid(),tenantId:owner.tenantId,propertyId:occupancy.id,unitId});
 const activationRace=await Promise.allSettled([insertActive(null),insertActive(occupancy.unitIds[0])]);
 assert.equal(activationRace.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await q("SELECT COUNT(*) AS n FROM agreements WHERE propertyid=@id AND status='active'",{id:occupancy.id}))[0].n,1);
 // Historical overlaps are fixture-only setup. Existing non-occupancy
 // edits must work; new insertions and dwelling changes must still fail.
 const legacy=await property(1),legacyWhole=uuid(),legacyUnit=uuid();
 await q('DISABLE TRIGGER dbo.TR_agreements_rental_occupancy ON dbo.agreements');
 try{
  await q("INSERT agreements(id,tenant_id,propertyid,unitid,status) VALUES(@id,@tenantId,@propertyId,NULL,'active'),(@otherId,@tenantId,@propertyId,@unitId,'active')",
   {id:legacyWhole,otherId:legacyUnit,tenantId:owner.tenantId,propertyId:legacy.id,unitId:legacy.unitIds[0]});
 }finally{await q('ENABLE TRIGGER dbo.TR_agreements_rental_occupancy ON dbo.agreements');}
 await q('UPDATE agreements SET terms=@terms WHERE id=@id',{id:legacyWhole,terms:JSON.stringify({billingDay:10})});
 assert.equal(JSON.parse((await q('SELECT terms FROM agreements WHERE id=@id',{id:legacyWhole}))[0].terms).billingDay,10);
 await assert.rejects(q("INSERT agreements(id,tenant_id,propertyid,status) VALUES(@id,@tenantId,@propertyId,'active')",{id:uuid(),tenantId:owner.tenantId,propertyId:legacy.id}),e=>e.number===51101);
 const movable=uuid(),empty=await property();
 await q("INSERT agreements(id,tenant_id,propertyid,status) VALUES(@id,@tenantId,@propertyId,'active')",{id:movable,tenantId:owner.tenantId,propertyId:empty.id});
 await assert.rejects(q('UPDATE agreements SET propertyid=@propertyId WHERE id=@id',{id:movable,propertyId:legacy.id}),e=>e.number===51101);
 const expiry=await property(),exp=await candidate(expiry);
 const original= request('issue',0,true,terms());await store.change(owner,exp.id,original,true);
 await store.change(exp.actor,exp.id,request('accept',1,false,{consent:true}));
 await q('UPDATE property_rental_offers SET offer_until=DATEADD(day,-3,SYSUTCDATETIME()),hold_until=DATEADD(day,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id:exp.id});
 assert.equal(await available(expiry),true,'Time predicate releases stock before the lazy audit materializes');
 assert.equal((await store.get(exp.actor,exp.id)).offer.status,'expired');
 assert.equal((await store.change(owner,exp.id,original,true)).offer.status,'expired','Old replay cannot restore a hold');
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offer_events WHERE enquiry_id=@id AND event_type='expired'",{id:exp.id}))[0].n,1);
 const invalid=await property(),withdrawn=await candidate(invalid);
 await store.change(owner,withdrawn.id,request('issue',0,true,terms()),true);
 await store.change(withdrawn.actor,withdrawn.id,request('accept',1,false,{consent:true}));
 await applications.change(withdrawn.actor,withdrawn.id,parseApplicationAction({action:'withdraw',version:1,requestId:uuid()}));
 assert.equal((await store.get(withdrawn.actor,withdrawn.id)).offer.status,'invalidated');
 assert.equal(await available(invalid),true);
 assert.equal((await q("SELECT COUNT(*) AS n FROM property_rental_offer_events WHERE enquiry_id=@id AND event_type='invalidated'",{id:withdrawn.id}))[0].n,1);
 // Expiry after agreement preparation supports a fresh accepted version without
 // reviving the old agreement or dropping the converted account's history.
 const repeatProperty=await property(),repeat=await candidate(repeatProperty);
 await store.change(owner,repeat.id,request('issue',0,true,terms()),true);
 await store.change(repeat.actor,repeat.id,request('accept',1,false,{consent:true}));
 const firstAgreement=await store.change(owner,repeat.id,request('agreement',2,true,{templateId}),true);
 await q('UPDATE property_rental_offers SET offer_until=DATEADD(day,-3,SYSUTCDATETIME()),hold_until=DATEADD(day,-2,SYSUTCDATETIME()) WHERE enquiry_id=@id',{id:repeat.id});
 assert.deepEqual(await reservation(firstAgreement.offer.agreementId),{valid:false});
 assert.equal((await store.get(repeat.actor,repeat.id)).offer.status,'expired');
 await store.change(owner,repeat.id,request('issue',4,true,{...terms(),rent:'110.00'}),true);
 assert.equal((await enquiries.list(repeat.actor,false,0,true)).items[0].id,repeat.id);
 await store.change(repeat.actor,repeat.id,request('accept',5,false,{consent:true}));
 const secondAgreement=await store.change(owner,repeat.id,request('agreement',6,true,{templateId}),true);
 assert.notEqual(firstAgreement.offer.agreementId,secondAgreement.offer.agreementId);
 assert.deepEqual(await reservation(firstAgreement.offer.agreementId),{valid:false});
 assert.deepEqual(await reservation(secondAgreement.offer.agreementId),{valid:true});
 assert.equal((await q('SELECT COUNT(*) AS n FROM rental_offer_agreement_links WHERE enquiry_id=@id',{id:repeat.id}))[0].n,2);
 assert.equal((await q('SELECT COUNT(*) AS n FROM tenant_memberships WHERE app_user_id=@id',{id:repeat.actor.actorId}))[0].n,1);
 await assert.rejects(q("UPDATE agreements SET status='active' WHERE id=@id",{id:firstAgreement.offer.agreementId}),e=>[51101,51103].includes(e.number));
 await store.change(repeat.actor,repeat.id,request('withdraw',7));
 await assert.rejects(q("UPDATE agreements SET status='active' WHERE id=@id",{id:firstAgreement.offer.agreementId}),e=>e.number===51103);
 // A new, precisely scoped test offer creates a draft without giving the
 // applicant workspace membership. A retry after the switch is removed
 // must return the same agreement with its original restriction.
 // Include the saved address and account columns read by the draft projection
 // in this suite's reduced schema. The onboarding suite uses the full migration.
 await q(`ALTER TABLE app_users ADD permanent_address NVARCHAR(MAX);
   ALTER TABLE properties ADD name NVARCHAR(255),address NVARCHAR(MAX),
     bank_name NVARCHAR(255),bank_branch NVARCHAR(255),bank_account_number NVARCHAR(255);
   ALTER TABLE property_units ADD bank_name NVARCHAR(255),bank_branch NVARCHAR(255),bank_account_number NVARCHAR(255);`);
 const practiceProperty=await property();
 const practice=await candidate(practiceProperty);
 await q("UPDATE properties SET name='Example House',address='12 Example Road' WHERE id=@id",{id:practiceProperty.id});
 await q("UPDATE app_users SET permanent_address='3 Example Lane' WHERE id=@id",{id:practice.actor.actorId});
 await store.change(owner,practice.id,request('issue',0,true,terms()),true);
 await store.change(practice.actor,practice.id,request('accept',1,false,{consent:true}));
 const preparePractice=request('agreement',2,true,{templateId});
 const oldEnv=process.env;
 let rehearsalId;
 try {
   process.env={...oldEnv,NODE_ENV:'test',LEASE_REHEARSAL_TENANT_ID:owner.tenantId,LEASE_REHEARSAL_ENQUIRY_ID:practice.id};
   rehearsalId=(await store.change(owner,practice.id,preparePractice,true)).offer.agreementId;
 } finally {
   process.env=oldEnv;
 }
 assert.equal((await store.change(owner,practice.id,preparePractice,true)).offer.agreementId,rehearsalId);
 assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE tenant_id=@tenantId AND agreement_id=@id AND event_type='lease_rehearsal_started'",{tenantId:owner.tenantId,id:rehearsalId})).length,1);
 assert.equal((await q('SELECT id FROM tenant_memberships WHERE app_user_id=@id',{id:practice.actor.actorId})).length,0);
 const {readLeaseDraft}=await import('../src/api/platform/leaseDraft.js');
 const queryOne=async(...args)=>(await q(...args))[0];
 const savedAgreement=await queryOne(`SELECT a.*,p.name AS property_name,p.address AS property_address,au.name AS rentee_name
   FROM agreements a JOIN properties p ON a.propertyid=p.id AND a.tenant_id=p.tenant_id
   JOIN app_users au ON a.renteeid=au.id WHERE a.id=@id AND a.tenant_id=@tenantId`,{id:rehearsalId,tenantId:owner.tenantId});
 const draft=await readLeaseDraft(savedAgreement,owner.tenantId,queryOne);
 assert.deepEqual(draft.property,{name:'Example House',address:'12 Example Road',country_code:'LK'});
 assert.deepEqual(draft.rentee,{name:'Synthetic seeker',permanent_address:'3 Example Lane'});
 assert.equal(draft.terms.currency,'LKR');
 assert.equal(draft.terms.monthlyRent,100);
 assert.equal(draft.terms.depositAmount,200);
 assert.equal(draft.terms.additionalTerms,terms().terms);
 assert.equal(draft.terms.startDate,savedAgreement.startdate.toISOString().slice(0,10));
 assert.equal(draft.terms.endDate,savedAgreement.enddate.toISOString().slice(0,10));
 assert.equal(draft.revision,0);
 assert.equal(JSON.stringify(draft).includes(practice.actor.actorId.toUpperCase()),false);
 assert.equal(draft.unitRequired,false);
 // Replacing a cancelled draft must not grant the applicant real workspace
 // access. The selection switch was already restored before the replay above.
 await q("UPDATE agreements SET status='cancelled' WHERE id=@id",{id:rehearsalId});
 const replacePractice=request('agreement',3,true,{templateId:newTemplate});
 const replacementId=(await store.change(owner,practice.id,replacePractice,true)).offer.agreementId;
 assert.notEqual(replacementId,rehearsalId);
 assert.equal((await store.change(owner,practice.id,replacePractice,true)).offer.agreementId,replacementId);
 assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE tenant_id=@tenantId AND agreement_id=@id AND event_type='lease_rehearsal_started'",
   {tenantId:owner.tenantId,id:replacementId})).length,1);
 assert.equal((await q('SELECT id FROM tenant_memberships WHERE app_user_id=@id',{id:practice.actor.actorId})).length,0);
 console.log('LEASE_REHEARSAL_OFFER=PASS scoped_new_draft durable_replay no_membership accepted_terms property seeker replacement');
 const catalogFixture=await property(),catalogControl=await property(),catalogRenter=await candidate(catalogFixture);
 await verifyRenderedAvailability(q,owner.tenantId,catalogFixture,catalogControl,async()=>{
  const offer=await store.change(owner,catalogRenter.id,request('issue',0,true,terms()),true);
  const hold=await store.change(catalogRenter.actor,catalogRenter.id,request('accept',offer.offer.version,false,{consent:true}));
  assert.equal(hold.offer.status,'accepted');
  return ()=>store.change(catalogRenter.actor,catalogRenter.id,request('withdraw',hold.offer.version));
 });
 console.log('RENTAL_OFFERS_SQL=PASS exact_schema drift_denial consent version concurrent_replay whole_unit_race partial_unit_availability active_occupancy_race legacy_nonoccupancy_edit catalog_media_hold expiry_audit withdrawal_invalidation existing_identity renter_only history revocation signature_deposit_checklist_explicit_activation');
};

async function verifyRenderedAvailability(q,tenantId,fixture,control,reserve) {
 const app=express();
 app.use('/api/public-listings',createPublicListingsRouter({
  env:{PUBLIC_LISTING_READ_ENABLED:'true',PUBLIC_LISTING_SHARED_RATE_LIMIT_READY:'true'},
  rateLimit:async()=>true,
  list:country=>q(`SELECT ${PUBLIC_LISTING_SELECT_SQL} ${PUBLIC_LISTING_ELIGIBILITY_SQL}
    AND pref.country_code=@country ORDER BY pref.public_id`,{country})
 }));
 app.use(express.static('marketing'));
 const server=app.listen(0,'127.0.0.1');
 let browser;
 try {
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage();
  await page.setViewport({width:1100,height:820});
  await page.setRequestInterception(true);
  page.on('request',async request=>{
   const url=new URL(request.url());
   if(request.method()==='GET' && url.origin==='https://app.quixo.homes' && url.pathname==='/api/public-listings'){
    try {
     const response=await fetch(origin+url.pathname+url.search);
     await request.respond({status:response.status,contentType:'application/json',
      headers:{'Access-Control-Allow-Origin':origin},body:await response.text()});
    } catch {await request.abort();}
   } else if (url.origin===origin && request.method()==='GET'){await request.continue();}
   else {await request.abort();}
  });
  await q("UPDATE public_listing_preferences SET public_headline=CASE WHEN property_id=@id THEN 'R5 catalog dwelling' ELSE 'R5 catalog control' END WHERE tenant_id=@tenantId AND property_id IN (@id,@control)",
   {id:fixture.id,control:control.id,tenantId});
  const params={property:fixture.id,tenantId};
  fs.mkdirSync('enquiry-browser-proof',{recursive:true});
  const verify=async(stage,expected)=>{
   await page.goto(origin+'/lk/search/?type=residential&location=R5+catalog',{waitUntil:'networkidle2'});
   await page.waitForFunction(()=>document.querySelector('[data-public-listing-cards]')?.innerText.includes('R5 catalog control'));
   const ids=await page.$$eval('[data-public-listing-cards] article a[href*="/property/?id="]',links=>
    links.map(link=>new URL(link.href).searchParams.get('id').toLowerCase()));
   assert.ok(ids.includes(control.listingId.toLowerCase()),'Control must stay visible at '+stage);
   assert.equal(ids.includes(fixture.listingId.toLowerCase()),expected,'Fixture at '+stage);
   assert.equal(await page.$$eval('[data-public-listing-cards] article',cards=>cards.length),expected?2:1);
   await page.screenshot({path:'enquiry-browser-proof/catalog-'+stage+'.png',fullPage:true});
  };
  await verify('available',true);
  await q("UPDATE properties SET status='inactive' WHERE id=@property AND tenant_id=@tenantId",params);
  await verify('withdrawn',false);
  await q("UPDATE properties SET status='available' WHERE id=@property AND tenant_id=@tenantId",params);
  await verify('relisted',true);
  await q('UPDATE public_listing_preferences SET opted_out=1 WHERE property_id=@property AND tenant_id=@tenantId',params);
  await verify('opted-out',false);
  await q('UPDATE public_listing_preferences SET opted_out=0 WHERE property_id=@property AND tenant_id=@tenantId',params);
  await verify('opted-in',true);
  const release=await reserve();
  await verify('reserved',false);
  await release();
  await verify('released',true);
  console.log('R5_20_21_22_RENDERED_SEARCH=PASS sql_and_public_route inactive_relisted optout_optin accepted_hold_released control_visible_every_state');
 } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
