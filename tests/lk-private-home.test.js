import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advancePractice,emptyPractice,practiceView} from '../src/api/enquiries/privateJourney.js';

const forms={invite:'appoint',acceptWork:'acceptHome',approveAdvert:'publishHome',enquire:'consent'};
function fixture() {
  let data=emptyPractice(),version=1,now=Date.UTC(2027,0,1,4);
  const read=(route,run,role='owner')=>practiceView(data,role,now)[route][run];
  function send(role,command){
    advancePractice(data,{action:'privateTest',version,...command},role,version,now);
    version++;
    data=JSON.parse(JSON.stringify(data));
  }
  function reject(role,command){
    const prior=structuredClone(data);
    assert.throws(()=>send(role,command));
    assert.deepEqual(data,prior);
  }
  function finish(route,run,required){
    const home=run.startsWith('home');
    const base={route,mode:'act',...(run==='group'?{}:{run})};
    let offers=0;
    for(let i=0;i<45;i++){
      const {next,advertOpen,history}=read(route,run);
      if(!next){return;}
      const {actor,action}=next;
      const command={...base};
      if(home){
        const seen=step=>history.some(event=>event.action===step);
        assert.equal(advertOpen,seen('publish')&&!seen('acceptOffer'),action);
        assert.equal(read(route,run,'renter').account,undefined);
        reject('owner',{...base,mode:'replacement',step:'replace'});
        if(forms[action]){
          reject(actor,base);
          Object.assign(command,{mode:'home',step:forms[action],confirmed:true});
          reject(actor,{...command,confirmed:false});
          reject(actor,{...command,recipient:'external'});
          reject(actor,{...command,version:0});
          reject(actor==='owner'?'broker':'owner',command);
        }
      }
      if(action==='issue'){
        if(home){reject(actor,command);}
        command.firstRentBeforeKeys=offers++===0?!required:required;
      }
      if(['shareDraft','approveDraft'].includes(action)){
        assert.equal(read(route,run,'broker').draft,undefined);
        if(actor==='owner'){assert.equal(read(route,run,'renter').draft,undefined);}
        Object.assign(command,{mode:'review',choice:'approve',read:true,draftId:read(route,run,actor).draft.id});
      }
      send(actor,command);
      if(action==='acceptWork'&&home){assert.deepEqual(read(route,run).next,{actor:'owner',action:'approveAdvert'});}
      if(action==='issue'){assert.equal(read(route,run).firstRentBeforeKeys,command.firstRentBeforeKeys);}
    }
    assert.fail('Unfinished practice');
  }
  const snapshot=role=>({role,version,serverNow:now,routes:practiceView(data,role,now)});
  return {read,finish,send,reject,snapshot,advance:ms=>{now+=ms;}};
}

test('Home exercises are locked until the primary group finishes the selected route',()=>{
  const {read,reject}=fixture();
  for(const route of ['simple','notary']){
    assert.equal(read(route,'home1'),undefined);
    reject('owner',{route,run:'home1',mode:'home',step:'appoint',confirmed:true});
  }
});

test('Both contracts preserve all six histories, isolate two new homes and enforce account and broker decisions',()=>{
  const {read,reject,send,finish}=fixture();
  const original=[];
  const ids=new Set();
  const claims=new Set();
  for(const route of ['simple','notary']){
    for(const run of ['group','run2','run3']){
      finish(route,run,run!=='run2');
      original.push({route,run,expected:read(route,run)});
    }
  }
  for(const route of ['simple','notary']){
    for(const run of ['home1','home2']){
      const paid=run==='home1';
      const check=role=>read(route,run,role);
      assert.equal(check().history.length,0);
      finish(route,run,paid);
      const {account,history,advertOpen,receipts}=check();
      assert.equal(advertOpen,false);
      assert.equal(check().copyAccepted,route==='notary');
      assert.equal(check('broker').account,undefined);
      assert.equal(check('broker').replacement,undefined);
      assert.equal(check('renter').commissions,undefined);
      assert.deepEqual(history.filter(e=>e.action==='issue').map(e=>e.firstRentBeforeKeys),[!paid,paid]);
      assert.deepEqual(receipts,paid?['checkDeposit','checkRent']:['checkDeposit']);
      assert.equal(account.total,48000);
      assert.equal(account.period,'2027-02');
      assert.equal(account.outstanding,paid?0:48000);
      assert.equal(account.credited,paid?48000:0);
      assert.equal(account.receipts.length,Number(paid));
      if(paid){
        assert.equal(account.receipts[0].amount,48000);
        ids.add(account.receipts[0].receipt_number);
      }
      const propose={route,run,mode:'replacement',step:'replace'};
      const decision={...propose,step:paid?'keepOwner':'allowBroker'};
      reject('renter',decision);
      reject('broker',propose);
      send('owner',propose);
      assert.deepEqual(check('renter').replacement.choices,['allowBroker','keepOwner']);
      reject('owner',decision);
      reject('broker',decision);
      reject('renter',{...decision,broker:'other'});
      send('renter',decision);
      reject('renter',decision);
      assert.equal(check().replacement.decision,decision.step);
      assert.deepEqual(check('renter').account,account);
      assert.deepEqual(check().history,history);
      const fee={route,run,mode:'fee',kind:'group',task:'transfer',stars:null};
      reject('renter',fee);
      if(paid){
        send('owner',fee);
        send('broker',{...fee,task:'missing'});
      } else {
        send('owner',{...fee,task:'late'});
        send('broker',{...fee,task:'claim'});
      }
      const ref=check().commissions.group.claim.invoice;
      assert.equal(check('broker').commissions.group.claim.invoice,ref);
      claims.add(ref);
      assert.equal(check('renter').commissions,undefined);
      assert.deepEqual(check().account,account);
    }
  }
  assert.equal(ids.size,2);
  assert.equal(claims.size,4);
  for(const {route,run,expected} of original){assert.deepEqual(read(route,run),expected);}
});

for(const route of ['simple','notary']){
  test(route+' private trial requires both keys, owner consent and a current date for this home',()=>{
    const day=86400000;
    const {read,finish,send,reject,advance}=fixture();
    const offer=(run='home3')=>read(route,run).management;
    const command=(run='home3')=>{
      const {trial,revision}=offer(run);
      return {run,route,mode:'trial',decision:'startTrial',revision,data:{endDate:trial.endDate}};
    };
    finish(route,'group',true);
    const old=read(route,'group');
    assert.equal(offer(),undefined);
    reject('owner',{run:'home3',route,mode:'trial',decision:'startTrial',revision:'early',data:{}});
    finish(route,'home3',true);
    finish(route,'home4',false);
    const first=command();
    assert.equal(offer().trial.until,Date.UTC(2027,0,8,4));
    const before=read(route,'home3','renter');
    assert.equal(before.management,undefined);
    assert.equal(read(route,'home3','broker').management,undefined);
    for(const role of ['renter','broker']){reject(role,first);}
    for(const run of ['home1','home2','home4','run2','__proto__']){reject('owner',{...first,run});}
    reject('owner',{...first,decision:'sendSlip'});
    reject('owner',{...first,data:{...first.data,started:1}});
    reject('owner',{...first,role:'owner'});
    advance(6*day);
    reject('owner',first);
    const yes=command();
    send('owner',yes);
    const {start,end,status}=offer().trial;
    assert.equal(status,'active');
    assert.equal(start,Date.UTC(2027,0,7,4));
    assert.equal(end-start,45*day);
    reject('owner',yes);
    reject('owner',{...yes,decision:'declineTrial',data:{}});
    assert.deepEqual(read(route,'home3','renter'),before);
    assert.deepEqual(read(route,'group'),old);
    const last=command('home4');
    advance(day);
    reject('owner',last);
    assert.equal(offer('home4').trial.status,'missed');
    advance(44*day);
    assert.equal(offer().trial.status,'ended');
    assert.deepEqual(read(route,'home3','renter'),before);
  });
}

test('Declining a private trial leaves the fee and deposit independent',()=>{
  const {read,send,finish,reject}=fixture();
  const route='simple',run='home4';
  finish(route,'group',true);
  finish(route,run,false);
  const {management,account,commissions}=read(route,run);
  const decision={route,run,mode:'trial',decision:'declineTrial',revision:management.revision,data:{}};
  send('owner',decision);
  reject('owner',decision);
  const result=read(route,run);
  assert.equal(result.management.trial.status,'declined');
  assert.deepEqual(result.account,account);
  assert.deepEqual(result.commissions,commissions);
});

for(const route of ['simple','notary']){
  test(route+' overlapping credit and trial decisions stay independent and reject old tasks',()=>{
    const {read,finish,send,reject,snapshot}=fixture();
    finish(route,'group',true);
    for(const run of ['home3','home4']){
      finish(route,run,run==='home3');
      const renter=read(route,run,'renter');
      const fee={route,run,mode:'fee',kind:'group',task:'transfer',stars:null};
      const transfer={...fee,revision:read(route,run).commissions.group.revision};
      reject('owner',fee);
      send('owner',transfer);
      const {version}=snapshot('broker');
      const {revision,trial}=read(route,run).management;
      const start=run==='home3';
      const decide={route,run,version,mode:'trial',revision,decision:start?'startTrial':'declineTrial',
        data:start?{endDate:trial.endDate}:{}};
      const credit={...fee,version,task:'credit',revision:read(route,run,'broker').commissions.group.revision};
      reject('broker',{...credit,revision:read(route,run).commissions.group.revision});
      reject('broker',{...credit,version:0});
      reject('owner',{...decide,version:version+1});
      const first=start?['owner',decide]:['broker',credit];
      const second=start?['broker',credit]:['owner',decide];
      send(...first);
      reject(...first);
      send(...second);
      reject(...second);
      reject('broker',{...credit,version:version+2});
      reject('owner',transfer);
      const result=read(route,run);
      assert.deepEqual(result.commissions.group.history.map(event=>event.task),['transfer','credit']);
      assert.ok(result.commissions.group.receipt);
      assert.equal(result.management.trial.status,start?'active':'declined');
      assert.deepEqual(read(route,run,'renter'),renter);
    }
  });
}

test('Private trial recovery keeps the chosen language and follows the server clock in English and Sinhala',async()=>{
  const {verifyTrialRecovery}=await import('../scripts/test-private-trial-recovery.mjs');
  await verifyTrialRecovery(fixture);
});
