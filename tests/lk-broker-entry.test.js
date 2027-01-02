import {selectionKey,readSelection,resumeSelection,saveSelection} from '../src/utils/brokerSelection.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {brokerEntry,brokerDestination,filterBrokers} from '../src/utils/brokerEntry.js';
import {consumeSeekerVerificationContext} from '../src/utils/seekerVerificationFragment.js';
import {normalizePublicSignupDetails} from '../src/api/auth/publicSignupChallengeService.js';
import {createPublicSignupRouter} from '../src/api/auth/publicSignupRegistrationRouter.js';
import {createPublicSignupSendGridAdapters} from '../src/api/auth/publicSignupSendGrid.js';

const identity={name:'Example',email:'example@example.test'};
const owner={user:{tenantContextVerified:true},membership:{role:'admin',tenant_id:'example',status:'active'}};
const token='b'.repeat(43);
const mail=createPublicSignupSendGridAdapters({apiKey:'fixture',senderEmail:'example@quixo.homes',baseUrl:'https://app.quixo.homes',production:true});

test('Only an active administrator continues to the owner directory, with no caller-selected workspace',()=>{
  assert.equal(brokerDestination('?broker=find',owner),'/dashboard/enquiries?broker=find');
  for(const state of [{},{...owner,user:{tenantContextVerified:false}},
    {...owner,membership:{...owner.membership,status:'inactive'}},
    {...owner,membership:{...owner.membership,role:'staff'}}]){
    assert.equal(brokerDestination('?broker=find&tenant=other',state),'/owner-start?country=LK&broker=find');
  }
  assert.equal(brokerDestination('?broker=join-si&next=https://example.test',owner),'/rental-journey?broker=join-si');
  for(const search of ['?broker=find&broker=join','?broker=join&listingId=1','?broker=find&country=BN','?broker=join&ownerCountry=LK','?broker=admin']){
    assert.equal(brokerEntry(search),null);
  }
});

test('Owner search combines partial district and name, handles Unicode and returns no substitute',()=>{
  const profiles=[{name:'Sample Agent',district:'Colombo'},{name:'කුමාර',district:'ගාල්ල'}];
  assert.deepEqual(filterBrokers(profiles,'  CoL  sam '),[profiles[0]]);
  assert.deepEqual(filterBrokers(profiles,'ගාල්ල'),[profiles[1]]);
  assert.deepEqual(filterBrokers(profiles,'Matara'),[]);
  assert.deepEqual(filterBrokers(profiles,''),profiles);
});

test('Registration email carries only the selected task across browsers and clears the fragment',async t=>{
  const app=express(),sent=[];
  const unused=()=>assert.fail('No redemption, login or role change expected');
  app.use(express.json());
  app.use(createPublicSignupRouter({enabled:true,limiter:{durable:true,consume:async()=>true},
    clientAddress:()=> '127.0.0.1',throttleSecret:'x'.repeat(40),
    beginChallenge:async details=>({token,email:details.email,challengeId:'fixture'}),
    finishDelivery:async result=>assert.equal(result.providerAccepted,true),
    makeEmail:mail.makeEmail,sendEmail:async message=>{sent.push(message);return {success:true};},
    redeem:unused,findAuth:unused,createSession:unused}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const post=async data=>{
    const reply=await fetch('http://127.0.0.1:'+server.address().port+'/challenge',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...identity,...data})});
    assert.equal(reply.status,200);
    assert.equal((await reply.json()).data.accepted,true);
  };
  for(const broker of ['find','join','find-si','join-si']){
    await post({broker});
    assert.equal(sent.length,1);
    const url=new URL(sent.pop().text.split('\n').find(line=>line.startsWith('https://')));
    assert.equal(url.search,'');
    assert.equal(url.hash,'#token='+token+'&broker='+broker);
    let clean;
    const result=consumeSeekerVerificationContext({location:url,history:{replaceState:(_s,_t,path)=>{clean=path;}}});
    assert.equal(clean,'/verify-email');
    assert.deepEqual(result,{token,enquirySearch:'?broker='+broker});
  }
  for (const input of [{broker:'find',ownerCountry:'LK'},{broker:'join&role=admin'},{broker:['join']},
    {broker:'https://example.test'},{ownerCountry:'BN'},{enquiry:{listingId:'11111111-1111-4111-8111-111111111111',country:'BN'}}]){
    assert.equal(normalizePublicSignupDetails({...identity,...input}),null);
    await post(input);
    assert.equal(sent.length,0);
  }
  for (const extra of ['&role=admin','&ownerCountry=LK','&broker=find']){
    const result=consumeSeekerVerificationContext({location:{pathname:'/verify-email',hash:'#token='+token+'&broker=join'+extra},
      history:{replaceState(){}}});
    assert.equal(result.token,null);
  }
});

test('English and Sinhala district searches work in both directions, including partial and combined queries',()=>{
  const profiles=[{name:'East',district:'Colombo'},{name:'Hill',district:'මහනුවර'},
    {name:'Tea',district:'Nuwara Eliya'},{name:'Port',district:'ත්‍රිකුණාමලය'}];
  for(const [term,index] of [['කොළඹ',0],['EAST කොළ',0],['Kandy',1],['tea නුවරඑළිය',2],['Trincomalee',3]]){
    assert.deepEqual(filterBrokers(profiles,term),[profiles[index]]);
  }
  assert.deepEqual(filterBrokers(profiles,'කොළඹ Hill'),[]);
});

test('restore choices only for the same account, workspace and currently eligible records, never payment consent',t=>{
  const values=new Map();
  const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)
  }});
  t.after(()=>{if(original){Object.defineProperty(globalThis,'sessionStorage',original);}else{delete globalThis.sessionStorage;}});
  const key=selectionKey('owner','workspace');
  const homes=[{id:'one'},{id:'two'}],brokers=[{id:'chosen'}];
  saveSelection(key,{property:'two',broker:'chosen',agree:true,fee:100,days:7});
  assert.deepEqual(Object.keys(JSON.parse(values.get(key))).sort(),['broker','expires','property']);
  assert.deepEqual(resumeSelection(key,homes,brokers),{property:'two',broker:'chosen'});
  assert.deepEqual(resumeSelection(key,[homes[0]],brokers),{property:'',broker:''});
  assert.deepEqual(resumeSelection(key,homes,[]),{property:'two',broker:''});
  for(const other of [selectionKey('other','workspace'),selectionKey('owner','other'),null]){
    assert.deepEqual(readSelection(other),{});
  }
  values.set(key,JSON.stringify({property:'two',broker:'chosen',expires:Date.now()-1}));
  assert.deepEqual(readSelection(key),{});assert.equal(values.has(key),false);
  values.set(key,'corrupt');assert.deepEqual(readSelection(key),{});
  saveSelection(key,{});assert.equal(values.size,0);
});
