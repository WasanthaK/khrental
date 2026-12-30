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

for(const route of ['simple','notary']) {
  for(const required of [false,true]) {
    test('First rent before keys '+route+' required='+required+' follows latest offer through signing',()=>{
      let state=emptyPractice(),issued=0;
      for(let version=1;version<45;version++){
        const view=role=>practiceView(state,role)[route].group;
        const {next}=view('owner');
        if (!next) {break;}
        const {actor,action}=next;
        const body={action:'privateTest',mode:'act',route,version};
        if(action==='issue'){
          body.firstRentBeforeKeys=issued++===0?!required:required;
          assert.throws(()=>advancePractice(state,body,'broker',version));
        } else {assert.throws(()=>advancePractice(state,{...body,firstRentBeforeKeys:!required},actor,version));}
        if(action==='shareDraft'||action==='approveDraft'){
          const draft=view(actor).draft;
          assert.equal(JSON.stringify(draft.clauses).includes('due before keys'),required);
          Object.assign(body,{mode:'review',choice:'approve',read:true,draftId:draft.id});
        }
        if(action==='checkRent'){assert.ok(required);}
        advancePractice(state,body,actor,version);
        state=JSON.parse(JSON.stringify(state));
      }
      const result=practiceView(state,'owner')[route].group;
      assert.equal(result.next,null);
      assert.equal(result.firstRentBeforeKeys,required);
      assert.deepEqual(result.receipts,required?['checkDeposit','checkRent']:['checkDeposit']);
      assert.deepEqual(result.confirmed,['renter','owner']);
      assert.equal(result.commissionDue,true);
    });
  }
}

for (const route of ['simple','notary']) {
  test('Repeat '+route+' runs keep the original and one another separate',()=>{
    const state=emptyPractice();
    const active=run=>practiceView(state,'owner')[route][run];
    let version=1;
    const send=(run,actor,extra={})=>advancePractice(state,{
      action:'privateTest',mode:'act',route,version,...(run==='group'?{}:{run}),...extra
    },actor,version);
    assert.equal(active('run2'),undefined);
    assert.throws(()=>send('run2','owner'));
    const finish=(run,required)=>{
      for(let i=0;i<40&&active(run).next;i++){
        const {actor,action}=active(run).next;
        const extra={};
        if(action==='issue') {extra.firstRentBeforeKeys=required;}
        if(['shareDraft','approveDraft'].includes(action)){
          const {draft}=practiceView(state,actor)[route][run];
          assert.equal(practiceView(state,'broker')[route][run].draft,undefined);
          Object.assign(extra,{mode:'review',choice:'approve',read:true,draftId:draft.id});
        }
        send(run,actor,extra);
        version++;
      }
      assert.equal(active(run).next,null);
      assert.deepEqual(active(run).receipts,required?['checkDeposit','checkRent']:['checkDeposit']);
    };
    finish('group',true);
    const original=structuredClone(state);
    for (const run of ['group2','example','__proto__',{},null,2]) {assert.throws(()=>send(run,'owner'));}
    for (const mode of ['step','finish','withLink','fee']) {assert.throws(()=>send('run2','owner',{mode}));}
    assert.throws(()=>send('run2','broker'));
    assert.throws(()=>send('run2','owner',{version:version-1}));
    assert.deepEqual(state,original);
    finish('run2',false);
    assert.equal(active('run3').history.length,0);
    const fee={mode:'fee',kind:'group',task:'transfer',stars:null};
    assert.throws(()=>send('run2','owner',{...fee,kind:'paid'}));
    send('run2','owner',fee);
    version++;
    const second=structuredClone(active('run2'));
    assert.equal(second.commissions.group.stage,'checking');
    finish('run3',true);
    assert.equal(active('run3').commissions.group.stage,'due');
    assert.equal(practiceView(state,'renter')[route].run3.commissions,undefined);
    assert.deepEqual(active('run2'),second);
    const {runs,...untouched}=state;
    assert.deepEqual(Object.keys(runs),['run2','run3']);
    assert.deepEqual(untouched,original);
  });
}
