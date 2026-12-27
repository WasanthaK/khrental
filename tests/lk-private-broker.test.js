import test from 'node:test';
import assert from 'node:assert/strict';
import {practiceView,emptyPractice,advancePractice} from '../src/api/enquiries/privateJourney.js';
import {decision} from '../src/api/enquiries/brokerReview.js';

for (const route of ['simple','notary']) {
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
    let count=0;
    while (read().group.next) {
      const view=read().group;
      if (view.next.action==='giveKeys') {
        assert.deepEqual(view.signed,['owner','renter']);
        assert.equal(view.copyAccepted,route==='notary');
        assert.equal(view.proof,true);
        assert.equal(view.rent,48000);assert.equal(view.deposit,100000);
        assert.deepEqual(view.receipts,['checkDeposit','checkRent']);
      }
      assert.ok(++count<=30);
      act(view.next.actor);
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
