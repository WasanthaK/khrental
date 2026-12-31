import {draftContent,reviewOfferTemplate} from '../src/api/enquiries/offerTerms.js';
import {reviewProfiles} from '../src/api/enquiries/brokerReview.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {change,project} from '../src/api/enquiries/coordination.js';
import {brokerDesk,coordinationCommand,progressFromLease} from '../src/api/enquiries/coordinationStore.js';
import {guidance,labels,roles,tasks,updates,waitingFor} from '../src/components/broker/coordinationText.js';

const day=86400000,now=Date.parse('2026-12-27T10:00:00Z');
const offer={enquiry:'pending',authorised:true,offer:'offered',offerVersion:3,offerEnd:now+day,hold:now+day*5,rent:50000,deposit:100000,document:null};
const terms={broker:randomUUID(),start:null,end:now+10*day,agree:true,fee:50000};
const act=(f,s,role,action,data={},at=now)=>change(f,s,role,{action,revision:project(f,s,role,at).revision,data},at).state;
const proposed=act(offer,null,'owner','invite',terms);
const invitation=act(offer,proposed,'renter','allowBroker');
const appointed=act(offer,invitation,'broker','acceptWork',{agree:true});
const lease={...offer,offer:'agreement',agreement:'draft',document:'current'};
test('One assignment, separate consent, future start, end and expiry without automatic acceptance',()=>{
  const future=act(offer,act(offer,null,'owner','invite',{...terms,start:now+day/2}),'renter','allowBroker');
  assert.equal(project(offer,future,'broker',now).rent,undefined);
  assert.throws(()=>act(offer,future,'broker','acceptWork',{agree:false}),{status:400});
  const accepted=act(offer,future,'broker','acceptWork',{agree:true});
  assert.equal(project(offer,accepted,'owner',now).phase,'scheduled');
  assert.deepEqual(project(offer,accepted,'broker',now).actions,[]);
  assert.equal(project(offer,accepted,'renter',now+day/2).lead,'broker');
  assert.throws(()=>project(offer,accepted,'broker',now+day),{status:404});
  assert.throws(()=>project({...offer,authorised:false},accepted,'broker',now),{status:404});
});
test('Only the assigned broker may coordinate. Owner and renter actions stay with them',()=>{
  for (const key of ['sign','approve','accept','acceptOffer','issue','share','activate','giveKeys','confirmKeys','switch','transfer']) {
    assert.throws(()=>act(offer,appointed,'broker',key),{status:404});
  }
  const requested=act(offer,appointed,'renter','counter',{rent:48000});
  assert.equal(project(offer,requested,'broker',now).phase,'relay');
  const relayed=act(offer,requested,'broker','relay');
  const owner=project(offer,relayed,'owner',now);
  assert.equal(owner.turn,'owner');assert.equal(owner.rent,50000);assert.equal(owner.requested,48000);
  const newer={...offer,offerVersion:4,rent:49000};
  assert.equal(project(newer,relayed,'owner',now).requested,undefined);
  assert.equal(project(newer,relayed,'renter',now).fee,undefined);
  assert.throws(()=>change(newer,relayed,'owner',{action:'takeOver',data:{},revision:owner.revision},now),{status:409});
});
test('A changed application invalidates a recommendation. No application content goes to the broker',()=>{
  const f={enquiry:'responded',authorised:true,application:'submitted',applicationVersion:2,privateNote:'never return'};
  const s=act(f,appointed,'broker','recommend',{result:'check'});
  assert.equal(project(f,s,'owner',now).phase,'choose');
  const next=project({...f,applicationVersion:3},s,'broker',now);
  assert.equal(next.recommendation,undefined);assert.equal(next.phase,'recommend');
  assert.doesNotMatch(JSON.stringify(next),/never return/);
  assert.throws(()=>project({...f,application:'withdrawn'},s,'broker',now),{status:404});
});
test('One appointment at a time. Revocation removes old work, messages and fee access',()=>{
  const requested=act(offer,appointed,'owner','ask');
  const answered=act(offer,requested,'broker','update',{note:'delayed'});
  const replacement=act(offer,answered,'owner','replace',{...terms,broker:randomUUID(),fee:35000});
  assert.throws(()=>project(offer,replacement,'broker',now),{status:404});
  const decision=project({...offer,name:'New broker'},replacement,'renter',now);
  assert.equal(decision.broker,'New broker');
  assert.equal(decision.fee,undefined);
  assert.deepEqual(decision.actions,['allowBroker','keepOwner']);
  const refused=act(offer,replacement,'renter','keepOwner');
  assert.equal(project(offer,refused,'renter',now).lead,'owner');
  assert.throws(()=>act(offer,refused,'broker','acceptWork',{agree:true}),{status:404});
  const next=act(offer,replacement,'owner','replace',terms);
  assert.throws(()=>change(offer,next,'renter',{action:'allowBroker',data:{},revision:decision.revision},now),{status:409});
  assert.equal(project(offer,act(offer,next,'renter','allowBroker'),'broker',now).latest,undefined);
  const closed=act(offer,replacement,'owner','takeOver');
  assert.throws(()=>project(offer,closed,'broker',now),{status:404});
  assert.equal(project(offer,closed,'renter',now).lead,'owner');
  assert.equal(project(offer,closed,'renter',now).broker,undefined);
});
test('Approved terms are fixed. A revised draft cancels the old checklist and proposed meeting',()=>{
  const checked=act(lease,appointed,'broker','prepare',{checklist:'ready'});
  assert.equal(project(lease,checked,'owner',now).phase,'checkDraft');
  assert.equal(project({...lease,document:'changed'},checked,'broker',now).phase,'prepare');
  const ready={...lease,approved:true};
  const meeting=act(ready,checked,'broker','schedule',{at:now+day});
  assert.equal(project(ready,meeting,'owner',now).meeting,now+day);
  assert.equal(project({...ready,document:'changed'},meeting,'renter',now).meeting,undefined);
  assert.throws(()=>act(ready,meeting,'broker','schedule',{at:offer.hold}),{status:400});
});
test('The proposed venue follows the active signing version and accepts no address or extra fields',()=>{
  const ready={...lease,approved:true};
  const suggest=data=>act(ready,appointed,'broker','schedule',data);
  const at=now+day;
  for (const place of ['home','notary','other']) {
    const s=suggest({at,place});
    for (const who of ['owner','broker','renter']) {
      const current=project(ready,s,who,now);
      assert.equal(current.meetingPlace,place);
      assert.equal(current.meeting,at);
      assert.match(guidance(current).detail,who==='broker'?/^Confirm the signing details/:/will confirm the signing details/);
      assert.equal(project({...ready,document:'changed'},s,who,now).meetingPlace,undefined);
      assert.equal(project({...ready,paused:true},s,who,now).meetingPlace,undefined);
    }
    assert.equal(project({...ready,signer:'renter'},s,'renter',now).meetingPlace,place);
  }
  for (const data of [{at,place:'address'},{at,place:null},{at,place:'home',address:'private'}]) {
    assert.throws(()=>suggest(data),{status:400});
  }
  assert.equal(project(ready,suggest({at}),'owner',now).meetingPlace,'other');
  assert.throws(()=>act(ready,appointed,'renter','schedule',{at,place:'home'}),{status:404});
});
test('Review and both signatures come from the current lease version. Handover is never authorised by a broker',()=>{
  const v={approvals:[],signatures:[]},c={versions:[{signatures:[{person:'owner'}]},v],files:['private advice']};
  const db={starts:true,cases:[c],sharedRevision:2};
  const read=()=>({...lease,...progressFromLease(db,2)});
  assert.deepEqual(progressFromLease(db,1),{});
  assert.equal(read().waiting,'both');v.approvals.push({actor:'owner'});
  assert.equal(read().waiting,'renter');v.approvals.push({actor:'renter'});assert.equal(read().approved,true);
  c.exceptions=[{resolved:false}];assert.equal(read().paused,true);c.exceptions[0].resolved=true;
  v.signatures.push({person:'owner',evidence:'test evidence'});
  const reminder=act(read(),appointed,'broker','remind');
  assert.equal(project(read(),reminder,'renter',now).reminder,true);
  assert.throws(()=>act(read(),reminder,'broker','remind'),{status:404});
  v.signatures.push({person:'renter'});
  assert.throws(()=>project(read(),reminder,'broker',now),{status:404});
  const owner=project(read(),reminder,'owner',now);
  assert.equal(owner.phase,'handover');assert.deepEqual(owner.actions,[]);
  assert.doesNotMatch(JSON.stringify(owner),/private advice|test evidence/);
});
test('Quotas, deadlines, roles and action fields are enforced independently of the browser',()=>{
  for (const item of [{...terms,fee:0},{...terms,end:now},{...terms,agree:false},{...terms,tenant:randomUUID()}]) {
    assert.throws(()=>act(offer,null,'owner','invite',item),{status:400});
  }
  for (const key of [...Object.values(roles),...Object.values(tasks),...Object.values(labels)]) {
    assert.match(key,/^[^|]+\|.*[\u0D80-\u0DFF]/u);
  }
  const v={enquiry:'pending',authorised:true,viewingsEnabled:true,viewing:'requested'};
  assert.throws(()=>act(v,appointed,'broker','viewing',{action:'confirm',version:1,requestId:randomUUID(),role:'owner'}),{status:400});
  assert.throws(()=>act({...v,viewingsEnabled:false},appointed,'broker','viewing',{}),{status:404});
});
test('Disabled or incomplete install cannot query any broker data',async()=>{
  for (const env of [{},{LK_BROKER_COORDINATION_ENABLED:'true'},{LK_BROKER_SCHEMA_READY:'true'}]) {
    await assert.rejects(brokerDesk({env}),{status:404});
    await assert.rejects(reviewProfiles({env}),{status:404});
    assert.throws(()=>coordinationCommand({env,id:randomUUID()}),{status:404});
  }
});

test('An overdue update never creates approval. Invalidation removes broker work immediately',()=>{
  const requested=act(lease,appointed,'owner','ask');
  const overdue=project(lease,requested,'owner',now+day);
  assert.equal(overdue.late,true);
  assert.equal(overdue.phase,'prepare');
  assert.equal(overdue.turn,'broker');
  assert.equal(project(lease,requested,'renter',now+day).replyBy,undefined);
  assert.throws(()=>project({...lease,offer:'invalidated'},requested,'broker',now),{status:404});
  const changed=act(lease,requested,'broker','update',{note:'waiting'});
  assert.equal(project(lease,changed,'owner',now+day).late,undefined);
});

test('A verified address without a global staff role cannot open the review list or write a decision',async()=>{
  const env={LK_BROKER_COORDINATION_ENABLED:'true',LK_BROKER_SCHEMA_READY:'true'};
  const actor={actorId:randomUUID(),authId:randomUUID()};
  const store={withCoordination:async(target,owner,work)=>{
    assert.equal(target,actor);assert.equal(owner,false);
    return work(async statement=>{
      assert.doesNotMatch(statement,/lk_broker/);
      if (statement.includes('SELECT id,auth_id,email')) {return [{id:actor.actorId,auth_id:actor.authId,email:'user@example.invalid'}];}
      if (statement.includes('AS email_proof')) {return [{metadata:{global_email_verified:true},email_proof:1}];}
      if (statement.includes('AS exists_value')) {return [{exists_value:1}];}
      return [];
    });
  }};
  for (const body of [undefined,{action:'approve',role:'admin'}]) {
    await assert.rejects(reviewProfiles({env,actor,store,body,params:{status:'pending',offset:'0'}}),{status:404});
  }
});

test('Everyone sees whose turn it is, with separate instructions and updates in both languages',()=>{
  assert.deepEqual(Object.keys(updates).sort(),Object.keys(tasks).sort());
  assert.deepEqual(Object.keys(waitingFor).sort(),Object.keys(roles).sort());
  for (const line of [...Object.values(updates),...Object.values(waitingFor)]) {
    assert.match(line,/^[^|]+\|.*[\u0D80-\u0DFF]/u);
  }
  const view={role:'renter',turn:'owner',phase:'checkDraft',actions:[]};
  assert.equal(guidance(view).detail,updates.checkDraft);
  assert.equal(guidance({...view,role:'owner'}).detail,tasks.checkDraft);
  assert.equal(guidance({...view,role:'broker',actions:['update']}).primary,'update');
  assert.equal(guidance({...view,turn:'both',phase:'review'}).detail,tasks.review);
  assert.equal(guidance({...view,role:'broker',turn:'both',phase:'review'}).detail,updates.review);
});

test('Waiting messages use the assigned broker or the owner-visible enquiry name in both languages',()=>{
  const invitation={role:'owner',turn:'broker',phase:'invitation',actions:[],broker:'Nimal Silva'};
  assert.match(guidance(invitation,'Chamari').detail,/^Nimal Silva needs to accept the appointment.\|Nimal Silva /);
  const changed=guidance({...invitation,broker:'Asha Fernando'},'Chamari').detail;
  assert.match(changed,/^Asha Fernando .*\|Asha Fernando /);
  assert.doesNotMatch(changed,/Nimal|Chamari/);
  const signing={...invitation,turn:'renter',phase:'signature'};
  assert.equal(guidance(signing,'සඳුනි').detail,'සඳුනි needs to sign the agreement.|සඳුනි ගිවිසුමට අත්සන් කළ යුතුයි.');
  assert.equal(guidance({...signing,role:'renter'},'Chamari').detail,tasks.signature);
  assert.equal(guidance({...signing,role:'broker'},'Chamari').detail,updates.signature);
  assert.equal(guidance({...signing,turn:'owner',role:'renter'},'Chamari').heading,waitingFor.owner);
  for(const unusable of [null,'','Seeker','contact@example.invalid','A|B','{broker}','+94 0000']) {
    assert.equal(guidance(signing,unusable).detail,updates.signature);
  }
  assert.equal(guidance({...invitation,role:'broker',actions:['update'],turn:'owner'}).detail,labels.update);
});

test('Accepted offer goes to the appointed broker, then only the owner can review the pinned proposal',()=>{
  const template={id:randomUUID(),name:'Home',version:1,key:'v1',content:'private'};
  const f={...offer,offer:'accepted',templates:[template],firstRentBeforeKeys:false};
  const data={templateId:template.id,checklist:'ready'};
  assert.equal(project(f,null,'owner',now).turn,'owner');
  assert.equal(project(f,appointed,'owner',now).turn,'broker');
  assert.match(guidance(project(f,appointed,'owner',now)).detail,/broker will prepare/i);
  const broker=project(f,appointed,'broker',now);
  assert.ok(broker.actions.includes('proposeDraft'));
  assert.equal(broker.templates[0].content,undefined);
  assert.equal(broker.firstRentBeforeKeys,false);
  for(const role of ['owner','renter']){assert.throws(()=>act(f,appointed,role,'proposeDraft',data));}
  assert.throws(()=>act(f,appointed,'broker','proposeDraft',{...data,firstRentBeforeKeys:true}));
  assert.throws(()=>act(f,appointed,'broker','proposeDraft',{...data,templateId:randomUUID()}));
  const s=act(f,appointed,'broker','proposeDraft',data);
  assert.equal(project(f,s,'owner',now).phase,'reviewProposal');
  assert.equal(project(f,s,'renter',now).templates,undefined);
  assert.equal(project({...f,templates:[{...template,key:'v2'}]},s,'owner',now).turn,'broker');
  const changed=act(f,s,'owner','replace',{...terms,broker:randomUUID()});
  assert.equal(changed.proposal,undefined);
  assert.equal(project(f,act(f,s,'owner','takeOver'),'owner',now).turn,'owner');
});

test('First rent wording follows the template language and leaves earlier drafts alone',()=>{
  const template='<body><p>{{monthlyRent}}</p></body>';
  assert.equal(draftContent(template,undefined,'Sinhala'),template);
  for (const [language,checked,later] of [
    ['English','must be received','agreed rent due date'],
    ['Sinhala','ලැබිය යුතුය','එකඟ වූ දිනයට'],
    ['Tamil','பெறப்பட வேண்டும்','ஒப்புக்கொண்ட தேதியில்']
  ]) {
    for (const value of [true,false]) {
      const draft=draftContent(template,value,language);
      assert.ok(draft.includes(value?checked:later));
      assert.ok(draft.endsWith('</p></body>'));
    }
  }
});

test('Only the broker can resubmit a flagged or incomplete proposal, then the owner reviews',()=>{
  const template={id:randomUUID(),key:'lease',content:'sample',name:'Sample',version:1};
  const initial={...offer,name:'Saman',offer:'accepted',templates:[template]};
  for (const checklist of ['ready','correction']) {
    const s=act(initial,appointed,'broker','proposeDraft',{templateId:template.id,checklist});
    const f={...initial,draftMissing:checklist==='ready'};
    for (const role of ['owner','renter','broker']) {
      const v=project(f,s,role,now);
      assert.equal(v.phase,'correctDraft');
      assert.equal(v.turn,'broker');
      const prompt=guidance(v);
      assert.equal(v.actions.includes('proposeDraft'),role==='broker');
      if (role==='broker') {
        assert.equal(prompt.primary,'proposeDraft');
        assert.match(prompt.detail,/correct|template/i);
        assert.match(prompt.detail.split('|')[1],/[අ-ෆ]/);
      } else {
        assert.match(prompt.detail,/Saman/);
        assert.equal(v.draftMissing,undefined);
        assert.throws(()=>act(f,s,role,'proposeDraft',{templateId:template.id,checklist:'ready'}));
      }
    }
    const fixed=act(f,s,'broker','proposeDraft',{templateId:template.id,checklist:'ready'});
    assert.equal(project(initial,fixed,'owner',now).phase,'reviewProposal');
    assert.equal(project(initial,fixed,'broker',now).turn,'owner');
  }
});

test('Offer review rejects required questions and unfilled dates without requiring optional fields',async()=>{
  const e={listing_title:'Home',seeker_name:'Sample tenant',seeker_email:'sample@example.invalid'};
  const o={start_date:'2027-01-01',end_date:'2027-12-31',rent:48000,deposit:50000,fees:0,currency:'LKR',terms:'<No substitution>',firstRentBeforeKeys:true};
  const render=content=>reviewOfferTemplate(e,o,{content,language:'English'});
  for(const prompt of ['{{input:Landlord name}}','{{paymentDueOrdinal}}','{{input:හිමිකරුගේ නම}}','[start date]','{{unknown}}']){
    assert.equal((await render(prompt)).missing,true,prompt);
  }
  const ready=await render('{{premises}} {{unitNumber}} {{renteeName}} {{monthlyRent}} {{additionalTerms}}');
  assert.equal(ready.missing,false);
  assert.match(ready.preview,/Home.*Sample tenant.*48,000.*&lt;No substitution&gt;/);
});
