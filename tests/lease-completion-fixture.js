import { practiceDesk } from '../src/api/leaseCompletion/service.js';
import { packageFromDraft } from '../src/api/leaseCompletion/cases.js';
import { initialLeaseAnswers } from '../src/utils/leaseDraft.js';

export const until='2027-12-20T00:00:00.000Z';
export const now='2027-02-01T00:00:00.000Z';
export function workspace(id='sample') {
  const people=['owner','renter','other','operations','lawyer','second','notary','reviewer','checker','finance','admin','payer','witnessA','witnessB'];
  return {id,practiceOnly:true,starts:true,handler:'operations',servicesCleared:true,audit:[],cases:[],
    people:people.map(name=>({id:name,screenName:'Sample '+name,active:true,expires:until,roles:[name.startsWith('witness')?'witness':name],strong:true,
      homes:name==='owner'?['palm']:[]})),
    homes:[{id:'palm',country:'LK',district:'Example',title:'ordinary',premises:'home',owner:'owner',renter:'renter',membership:true,reservationUntil:until,start:now,
      end:'2028-01-31T00:00:00.000Z',deposit:'75000',depositReference:'Example deposit',keys:true,checklist:true}],
    rule:{witnesses:2,filingSource:'Example instruction',calendar:'Example calendar',id:'example-1',source:'fictional review rule',approved:true,from:now,until,
      duty:{from:now,until,source:'Synthetic basis only',example:true,unit:100000,rate:2000,
        issuer:'Example authority',exemption:'Synthetic exemption'}},
    credentials:[],incidents:[],occupancy:[],effects:[]};
}
export function home(input={},saved={}) {
  const source={property:{country_code:'LK',name:'Palm House',address:'12 Example Road'},accounts:[],
    rentee:{name:'Sample tenant',permanent_address:'3 Example Lane'},
    terms:{currency:'LKR',monthlyRent:75000,depositAmount:75000,feesAmount:0,paymentDueDay:31,
      startDate:'2027-02-01',endDate:'2028-01-31',paymentMethods:'Cash',utilities:'Tenant pays water.',
      noticePeriod:'One month in writing.'},
    saved:{landlord:'Sample owner', landlordAddress:'1 Test Lane', capacity:'owner',inventory:'Two chairs',...saved}};
  return {home:'palm',renter:'renter',title:'ordinary',premises:'home',country:'LK',district:'Example',
    localSigners:true,inDistrict:true,package:packageFromDraft(source,initialLeaseAnswers(source)),...input};
}
export function fixture(options={}) {
  let data=workspace();
  let time=now;
  const store={async transaction(id,change) {
    if (id!==data.id) {throw Object.assign(new Error('Unavailable'),{status:404});}
    const {state,...result}=change(structuredClone(data));
    data=state;
    return result;
  }};
  const act=practiceDesk({store,clock:()=>time,authenticate:async token=>token?{workspace:'sample',id:token}:null,...options});
  const start=async input=>(await act('owner',null,'start',home(input))).id;
  const link=async (id,who='owner')=>{
    const {digest,version}=await act(who,id,'view');
    return {digest,version,token:await act(who,id,'link',{expires:until})};
  };
  const approve=async id=>{
    for(const person of ['owner','renter']) {
      const proof=await link(id,person);
      await act(person,id,'approve',{...proof,confirm:true});
    }
  };
  return {store,act,start,link,approve,inspect:()=>structuredClone(data),setTime:t=>{time=t;},seed:f=>f(data)};
}

export const office={role:'lawyer',language:'en',district:'Example',source:'Registry sample',
  goodStanding:true,officeChecked:true,accessChecked:true,until};
export const fee={items:[{label:'Review',minor:120000}],scope:'review',expires:until,target:'2027-03-10T00:00:00.000Z',
  revisions:1,cancellation:'Confirm directly with the office.',complaint:'Example practice desk'};
export async function admit(f,id,person='lawyer',options={}) {
  const key=await f.act('reviewer',id,'credential',{...office,person,...options});
  return f.act('checker',id,'countersign',{...key,confirm:true});
}
export async function requestAdvice(f,id,options={}) {
  await admit(f,id);
  await f.act('renter',id,'advice',{choice:'requested'});
  const e=await f.act('renter',id,'engage',{version:1,person:'lawyer',consent:true,until,...options});
  return e;
}
export async function fullAdvice(f,id) {
  const e=await requestAdvice(f,id);
  await f.act('lawyer',id,'screen',{...e,decision:'clear'});
  const q=await f.act('lawyer',id,'quote',{...fee,...e});
  for(const who of ['lawyer','renter']) {await f.act(who,id,'acceptQuote',{...e,...q,confirm:true});}
  const doc=await f.act('renter',id,'private-file',{kind:'identity',content:'Private sample'});
  const grant=await f.act('renter',id,'release',{...e,confirm:true,version:1,until,files:[doc.id]});
  return {e,doc:{...doc,version:1},grant};
}
export const assessment={version:1,basis:90000000,instrumentDate:now,payer:'renter',fixed:true,
  securityReviewed:true,copiesReviewed:true};
export async function assessor(f,id) {
  await admit(f,id,'notary',{role:'notary',warrant:'Example warrant'});
  f.seed(db=>{db.cases.find(c=>c.id===id).tasks.notary.owner='notary';});
}
export async function assessed(f,id) {
  const duty=await f.act('finance',id,'assess',assessment);
  await f.act('notary',id,'confirm',{instrument:duty.instrument,confirm:true,amount:duty.amount});
  return {caseId:id,version:1,instrument:duty.instrument,amount:duty.amount,kind:'official-duty',payer:'renter',
    currency:'LKR',issuer:duty.issuer,reference:'External receipt',evidence:'Synthetic proof'};
}

export const attendees=['owner','renter','notary','witnessA','witnessB'];
export const meeting={time:now,mode:'in-person',version:1,witnesses:attendees.slice(3),originals:true};
export async function prepare(f,id) {
  await admit(f,id,'notary',{role:'notary',warrant:'Fictional warrant'});
  for (const person of ['owner','renter']) {
    await f.act(person,id,'consentNotary',{version:1,person:'notary',confirm:true});
  }
  await f.act('operations',id,'assign',{person:'notary'});
  await f.act('notary',id,'authority',{confirm:true,title:'ordinary',home:'palm',owner:'owner',evidence:'Sample authority'});
  await f.approve(id);
  for(const person of ['owner','renter']) {await f.act(person,id,'advice',{choice:'declined'});}
  const receipt=await assessed(f,id);
  const proof=await f.act('finance',id,'proof',{...receipt,evidence:'Sample '+id,reference:'Example '+id});
  await f.act('notary',id,'stamp',{...proof,confirm:true});
  await f.act('notary',id,'appointment',meeting);
}
export async function sign(f,id) {
  await f.act('notary',id,'attendance',{here:attendees,originals:true,evidence:'Sample attendance'});
  const v=await f.act('owner',id,'view');
  for (const person of ['owner','renter']) {
    await f.act('notary',id,'signature',{person,mode:'paper',evidence:'Sample paper '+person,digest:v.digest});
  }
  return {document:v.package,addition:'attestation',copy:'Fictional complete copy',original:'Fictional original'};
}
export async function fileCase(f,id) {
  const result=await sign(f,id);
  await f.act('notary',id,'attest',result);
  const {digest}=await f.act('owner',id,'view');
  const input={digest,source:'Example instruction',due:'2027-02-03T00:00:00.000Z',calendar:'Example calendar'};
  await f.act('notary',id,'filing',{...input,outcome:'clock'});
  await f.act('notary',id,'filing',{digest,outcome:'submitted',receipt:'First submission',registry:'Example registry'});
  return input;
}
export async function complete(f,id) {
  await prepare(f,id);
  const {digest}=await fileCase(f,id);
  await f.act('notary',id,'filing',{digest,outcome:'registered',receipt:'Outcome',registry:'Example registry'});
}
