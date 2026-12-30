import test from 'node:test';
import assert from 'node:assert/strict';
import {practiceView,emptyPractice,advancePractice} from '../src/api/enquiries/privateJourney.js';
import {decision} from '../src/api/enquiries/brokerReview.js';

for (const route of ['simple','notary']) {
  test('Private '+route+' shows the requested rent separately until the owner issues the new offer',()=>{
    const p=emptyPractice();
    let version=1;
    const view=role=>practiceView(p,role)[route].group;
    const act=(role,extra={})=>{
      advancePractice(p,{action:'privateTest',route,mode:'act',version,...extra},role,version);
      version++;
    };
    for (const role of ['owner','broker','broker','broker','renter','broker','broker','renter','broker']) {act(role);}
    assert.equal(view('owner').next.action,'issue');
    assert.equal(view('owner').rent,50000);
    assert.equal(view('owner').requestedRent,null);
    act('owner');act('renter');
    assert.equal(view('broker').requestedRent,48000);
    act('broker');
    for (const role of ['owner','broker','renter']) {
      const current=view(role);
      assert.equal(current.next.actor,'owner');
      assert.equal(current.rent,50000);
      assert.equal(current.requestedRent,48000);
    }
    assert.throws(()=>act('broker'));
    assert.throws(()=>act('owner',{rent:51000}));
    assert.throws(()=>act('owner',{version:version-1}));
    act('owner');
    const issued=view('renter');
    assert.equal(issued.next.action,'acceptOffer');
    assert.equal(issued.rent,48000);
    assert.equal(issued.requestedRent,null);
    assert.deepEqual(issued.history.filter(step=>step.action==='issue').map(step=>step.rent),[50000,48000]);
    assert.equal(practiceView(p,'owner')[route].example.history.length,0);
    assert.equal(p[route==='simple'?'notary':'simple'],0);
  });

  test('Private '+route+' practice keeps the example separate and checks each handover condition',()=>{
    const p=emptyPractice();
    const command={action:'privateTest',route,mode:'act',version:1};
    const act=(who,extra={})=>advancePractice(p,{...command,...extra},who,1);
    assert.throws(()=>act('renter'));
    assert.throws(()=>act('owner',{role:'owner'}));
    assert.throws(()=>act('owner',{version:2}));
    assert.throws(()=>act('broker',{route:'__proto__'}));
    assert.throws(()=>act('owner',{data:{signed:true}}));
    assert.throws(()=>act('owner',{mode:'sign'}));
    act('broker',{mode:'finish'});
    const read=()=>practiceView(p)[route];
    assert.equal(read().example.next,null);
    assert.equal(read().group.history.length,0);
    assert.ok(read().example.history.every(step=>step.automated));
    let count=0,signingAt;
    while (read().group.next) {
      const view=read().group;
      const final=view.next.actor==='owner'&&view.next.action==='confirmKeys';
      for (const who of ['owner','renter','broker']) {
        const group=practiceView(p,who)[route].group;
        assert.equal(group.closingFee,final&&who==='owner'?50000:undefined);
        assert.equal(group.commissions,undefined);
        if (view.next.action==='scheduleSigning') {
          assert.ok(Number.isSafeInteger(group.signingAt));
          signingAt??=group.signingAt;
          assert.equal(group.signingAt,signingAt);
        } else if (view.next.action==='sign') {
          assert.equal(group.signingAt,signingAt);
          assert.equal(group.history.find(e=>e.action==='scheduleSigning').signingAt,signingAt);
        } else {assert.equal(group.signingAt,undefined);}
      }
      if (view.next.action==='giveKeys') {
        assert.deepEqual(view.signed,['owner','renter']);
        assert.equal(view.copyAccepted,route==='notary');
        assert.equal(view.proof,true);
        assert.equal(view.rent,48000);assert.equal(view.deposit,100000);
        assert.deepEqual(view.receipts,['checkDeposit','checkRent']);
      }
      assert.ok(++count<=30);
      if(['shareDraft','approveDraft'].includes(view.next.action)) {
        act(view.next.actor,{mode:'review',choice:'approve',read:true,draftId:view.draft.id});
      } else {act(view.next.actor);}
    }
    assert.deepEqual(read().group.confirmed,['renter','owner']);
    assert.equal(read().group.commissionDue,true);
    assert.equal(read().group.history.filter(step=>step.automated).length,route==='notary'?2:0);
    assert.throws(()=>act('owner'));
  });
}
test('the practice profile cannot be approved as a real broker',()=>{
  assert.throws(()=>decision({name:'Saman Quixo Test',district:'Colombo',status:'pending'},'admin',{}),
    {code:'COORDINATION_UNAVAILABLE'});
});

test('A private advert needs the assigned renter to enquire and closes on acceptance',()=>{
  const p=emptyPractice();
  const state=()=>practiceView(p).simple.group;
  const act=who=>advancePractice(p,{action:'privateTest',route:'simple',mode:'act',version:1},who,1);
  assert.equal(state().advertOpen,false);
  for (const actor of ['owner','broker','broker','broker']) {act(actor);}
  assert.equal(state().advertOpen,true);
  assert.deepEqual(state().next,{actor:'renter',action:'enquire'});
  assert.throws(()=>act('broker'));
  assert.throws(()=>act('owner'));
  act('renter');
  assert.equal(state().next.action,'bookVisit');
  for (const actor of ['broker','broker','renter','broker','owner','renter','broker','owner']) {act(actor);}
  assert.equal(state().next.action,'acceptOffer');
  assert.equal(state().advertOpen,true);
  act('renter');
  assert.equal(state().advertOpen,false);
});

test('Existing group turns and previous examples remain intact when testing the advert link',()=>{
  const p={simple:4,notary:0,examples:{simple:26,notary:30}};
  for (const route of ['simple','notary']) {
    const play=mode=>advancePractice(p,{action:'privateTest',mode,version:1,route},'broker',1);
    const read=()=>practiceView(p)[route].example;
    assert.ok(read().legacy&&!read().next);
    play('withLink');
    assert.throws(()=>play('withLink'));
    for(let i=0;i<4;i++) {play('step');}
    assert.equal(read().next.action,'enquire');
    play('finish');
    assert.equal(read().advertOpen,false);
    assert.deepEqual(read().confirmed,['renter','owner']);
    assert.deepEqual(p.examples,{simple:26,notary:30});
    assert.equal(practiceView(p).simple.group.next.action,'bookVisit');
    assert.equal(practiceView(p).notary.group.next.action,'invite');
  }
});
