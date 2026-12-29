import test from 'node:test';
import assert from 'node:assert/strict';
import {advancePractice,emptyPractice,practiceView} from '../src/api/enquiries/privateJourney.js';

function fixture(route,count=16) {
  const p={...emptyPractice(),[route]:count,adverts:{[route]:true}};
  const view=role=>practiceView(p,role)[route].group;
  let version=7;
  const act=(role,extra={})=>{
    advancePractice(p,{action:'privateTest',route,mode:'act',version,...extra},role,version);
    version++;
  };
  const review=(role,choice='approve',extra={})=>act(role,{mode:'review',draftId:view(role).draft?.id,choice,read:choice==='approve',...extra});
  return {view,act,review,p};
}

for(const route of ['simple','notary']) {
  test(route+' requires a current, acknowledged draft from the assigned reader',()=>{
    const {view,act,review,p}=fixture(route);
    const v1=view('owner').draft;
    assert.equal(v1.version,1);
    assert.equal(v1.clauses.length,9);
    assert.ok(v1.clauses.every(c=>c.every(s=>s.split('|').length===2&&/[අ-ෆ]/.test(s.split('|')[1]))));
    for(const amount of ['48,000','100,000','2,500']) {assert.ok(JSON.stringify(v1.clauses).includes(amount));}
    assert.equal(view('renter').draft,undefined);
    assert.equal(view('broker').draft,undefined);
    assert.throws(()=>act('owner'));
    assert.throws(()=>review('broker','approve',{draftId:v1.id}));
    assert.throws(()=>review('owner','approve',{read:false}));
    assert.throws(()=>review('owner','approve',{draftId:'outdated'}));
    assert.throws(()=>review('owner','approve',{version:6}));
    assert.throws(()=>review('owner','approve',{rent:100}));
    assert.throws(()=>review('owner','custom text'));
    const other=fixture(route==='simple'?'notary':'simple').view('owner').draft;
    assert.throws(()=>review('owner','approve',{draftId:other.id}));
    review('owner');
    assert.deepEqual(view('renter').draft,v1);
    assert.throws(()=>act('renter'));
    assert.throws(()=>review('owner'));
    review('renter');
    assert.equal(view('broker').next.action,'scheduleSigning');
    assert.deepEqual(view('owner').history.slice(-2).map(s=>s.draftVersion),[1,1]);
    assert.equal(p.examples[route],0);
  });

  test(route+' both parties can return a draft and must review the replacement before signing',()=>{
    const {act,review,view,p}=fixture(route);
    for(const [i,role,choice,value] of [[1,'owner','due','5th'],[2,'renter','repairs','3,500'],[3,'renter','notice','two months']]) {
      if(role==='renter') {review('owner');}
      const old=view(role).draft;
      review(role,choice);
      assert.equal(view('broker').next.action,'prepareDraft');
      assert.equal(view('broker').change.by,role);
      assert.equal(view('broker').change.choice,choice);
      assert.equal(view('renter').draft,undefined);
      if(role==='owner') {assert.equal(view('renter').change,undefined);}
      assert.throws(()=>act('owner'));
      act('broker');
      const updated=view('owner').draft;
      assert.equal(updated.version,i+1);
      assert.notEqual(updated.id,old.id);
      assert.ok(JSON.stringify(updated.clauses).includes(value));
      assert.equal(view('renter').draft,undefined);
      assert.throws(()=>review('owner','approve',{draftId:old.id}));
      assert.throws(()=>review('renter'));
    }
    review('owner');review('renter');
    for(let i=0;view('owner').next&&i<18;i++) {act(view('owner').next.actor);}
    const done=view('owner');
    assert.equal(done.next,null);
    assert.equal(done.history.length,done.total);
    assert.deepEqual(done.signed,['owner','renter']);
    assert.deepEqual(done.confirmed,['renter','owner']);
    assert.equal(done.copyAccepted,route==='notary');
    assert.equal(p[route==='simple'?'notary':'simple'],0);
  });

  test(route+' an earlier share cannot stand in for reviewing the visible agreement',()=>{
    const {act,review,view,p}=fixture(route,17);
    const before=JSON.stringify(p);
    assert.equal(view('owner').next.action,'shareDraft');
    assert.equal(view('owner').history.at(-1).action,'earlierShare');
    assert.equal(view('renter').draft.id,view('owner').draft.id);
    assert.throws(()=>act('renter'));
    assert.throws(()=>review('renter'));
    assert.equal(JSON.stringify(p),before);
    review('owner');
    assert.equal(view('renter').next.action,'approveDraft');
    review('renter');
    assert.equal(view('broker').next.action,'scheduleSigning');
    assert.equal(view('owner').history.filter(e=>e.action==='earlierShare').length,1);
  });
}
