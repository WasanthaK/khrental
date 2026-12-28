import test from 'node:test';
import assert from 'node:assert/strict';
import {advancePractice,emptyPractice,practiceView} from '../src/api/enquiries/privateJourney.js';
import {matchesCredit} from '../src/api/enquiries/privateCommission.js';

const closed=()=>({simple:27,notary:31,adverts:{simple:true,notary:true},examples:{simple:26,notary:30},
  linkExamples:{simple:27,notary:31,adverts:{simple:true,notary:true}}});
const command=(route,kind,task,stars=null)=>({action:'privateTest',mode:'fee',version:23,route,kind,task,stars});
const act=(p,role,task,stars=null)=>advancePractice(p,command('simple','group',task,stars),role,23);
const group=(p,role='owner')=>practiceView(p,role).simple.group.commissions?.group;

test('An uploaded slip needs matching posted credit and receipt on the agreed fee',()=>{
  const slip={amount:50000,recipient:'Saman',ref:'TX-S-3',date:'2027-01-04',method:'transfer'};
  const credit={...slip,posted:true},receipt={...slip,number:'RC-1'};
  assert.equal(matchesCredit(50000,slip,credit,receipt),true);
  for (const key of Object.keys(slip)) {
    assert.equal(matchesCredit(50000,slip,{...credit,[key]:null},receipt),false);
    assert.equal(matchesCredit(50000,slip,credit,{...receipt,[key]:null}),false);
  }
  assert.equal(matchesCredit(48000,slip,credit,receipt),false);
  assert.equal(matchesCredit(50000,slip,{...credit,posted:false},receipt),false);
  assert.equal(matchesCredit(50000,slip,credit,null),false);
});

test('Practice cannot charge before handover, accept client evidence or let another role settle',()=>{
  const p=closed(),early=emptyPractice();
  assert.throws(()=>act(early,'owner','transfer'),{status:409});
  assert.throws(()=>advancePractice(early,command('notary','paid','play'),'broker',23),{status:409});
  assert.throws(()=>act(p,'renter','transfer'),{status:404});
  assert.throws(()=>act(p,'broker','claim'));
  assert.throws(()=>act(p,'owner','rateBroker',5));
  assert.throws(()=>act(p,'broker','deposit'));
  const body=command('simple','group','transfer');
  for (const extra of [{proof:'file'},{role:'broker'},{kind:'__proto__'},{version:22},{route:'other'},{stars:5}]) {
    assert.throws(()=>advancePractice(p,{...body,...extra},'owner',23));
  }
  assert.deepEqual(p,closed());
  act(p,'owner','transfer');
  assert.equal(group(p).stage,'checking');
  assert.equal(group(p).receipt,undefined);
  assert.throws(()=>act(p,'owner','credit'));
  assert.throws(()=>act(p,'broker','rateOwner',4));
  act(p,'broker','missing');
  assert.equal(group(p).dispute,'tracing');
  assert.throws(()=>act(p,'owner','transfer'));
  act(p,'broker','credit');
  assert.equal(group(p).dispute,'resolved');
  assert.equal(practiceView(p,'owner').simple.group.commissionDue,false);
  assert.throws(()=>act(p,'broker','claim'));
  assert.equal(group(p,'renter'),undefined);
});

test('Confirmed unpaid after appeal pauses only the example until settlement. Ratings stay blind',()=>{
  const p=closed();
  act(p,'owner','late');act(p,'broker','claim');
  assert.equal(group(p).paused,false);
  assert.throws(()=>act(p,'broker','decision'));
  act(p,'owner','challenge');
  assert.equal(group(p).challenge.amount,48000);
  assert.equal(group(p).stage,'finding');
  assert.equal(group(p).paused,false);
  act(p,'owner','appeal');
  assert.equal(group(p).paused,true);
  act(p,'owner','deposit');
  assert.equal(group(p).paused,true);
  act(p,'broker','credit');
  assert.equal(group(p).paused,false);
  assert.equal(group(p).dispute,'resolved');
  for(const value of [0,6,null,2.5,'4']) {assert.throws(()=>act(p,'owner','rateBroker',value));}
  act(p,'broker','rateOwner',2);
  assert.equal(group(p).scores,null);
  assert.ok(group(p).history.every(e=>!('stars' in e)));
  assert.throws(()=>act(p,'broker','rateOwner',4));
  assert.throws(()=>act(p,'renter','rateBroker',5));
  act(p,'owner','rateBroker',5);
  assert.deepEqual(group(p).scores,{broker:5,owner:2});
  assert.throws(()=>act(p,'owner','rateBroker',5));
  assert.equal(group(p).stage,'complete');
  assert.equal(practiceView(p,'owner').notary.group.commissions.group.stage,'due');
  assert.equal(practiceView(p,'broker').simple.example.commissions.unpaid.stage,'due');
});

for (const route of ['simple','notary']) {
  test(route+' saved examples resume both fee cases without affecting participant records',()=>{
    const p=closed();
    for(const kind of ['paid','unpaid']) {
      const body=command(route,kind,'play');
      const step=role=>advancePractice(p,body,role,23);
      const read=()=>practiceView(JSON.parse(JSON.stringify(p)),'broker')[route].example.commissions[kind];
      assert.throws(()=>step('renter'));
      assert.throws(()=>advancePractice(p,{...body,task:'credit'},'broker',23));
      for(let n=0;n<(kind==='paid'?4:10);n++) {step('broker');}
      assert.equal(read().stage,'complete');
      assert.ok(read().receipt);
      assert.ok(read().scores);
      assert.equal(read().dispute,kind==='paid'?null:'resolved');
      assert.throws(()=>step('owner'));
      assert.equal(practiceView(p,'renter')[route].example.commissions,undefined);
    }
    assert.equal(p.fees,undefined);
    assert.deepEqual(p.examples,closed().examples);
  });
}
