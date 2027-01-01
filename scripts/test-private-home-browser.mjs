// Render the application components offline. Every command goes through the
// same private state engine in Node, with a separate browser context per role.
import assert from 'node:assert/strict';
import {build} from 'vite';
import puppeteer from 'puppeteer';
import {advancePractice,emptyPractice,practiceView} from '../src/api/enquiries/privateJourney.js';

const entry=process.cwd()+'/private-home-test.jsx';
const source=`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import Private from './src/components/broker/PrivateBrokerTest.jsx';
  import './src/index.css';
  import './src/components/broker/letting.css';
  import './src/components/broker/media.css';
  const root=createRoot(document.getElementById("root"));
  function Screen({test}) {
    const [si,setSi]=useState(document.documentElement.lang==='si');
    return <div data-version={test.version}>
      <Private test={test} si={si} setSi={setSi} busy={false} load={d=>{if(d) window.command=d}}/>
    </div>;
  }
  window.showTest=test=>root.render(<Screen test={test}/>);
`;
const bundle=await build({configFile:false,publicDir:false,envFile:false,logLevel:'error',
  esbuild:{jsx:'automatic'},plugins:[{name:'private-home',resolveId:id=>id===entry?id:null,load:id=>id===entry?source:null}],
  build:{write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true,format:'iife'}}}});
const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const issues=[];
// Keep the simulated group and its decisions on one clock on every run.
// Colombo has crossed into March while UTC is still on leap day.
const now=Date.UTC(2028,1,29,18,35);
const expiresAt=new Date(now+2*86400000).toISOString();
async function verify(route,required,lang,trial=false) {
 const si=lang==='si'
 const names={owner:si?'මායා':'Maya',broker:si?'සමන්':'Saman',renter:si?'රවි':'Ravi'}
 const p=emptyPractice()
 const run=trial?(required?'home3':'home4'):(required?'home1':'home2')
 for(let i=1;i<40;i++) {
   const next=practiceView(p,'owner',now)[route].group.next
   if(!next) {break}
   const b={action:'privateTest',mode:'act',version:i,route}
   if(['shareDraft','approveDraft'].includes(next.action)){Object.assign(b,{mode:'review',choice:'approve',read:true,draftId:practiceView(p,next.actor,now)[route].group.draft.id})}
   if(next.action==='issue'){b.firstRentBeforeKeys=true}
   advancePractice(p,b,next.actor,i,now)
 }
 const before=practiceView(p,'owner',now)[route].group
 assert.equal(before.next,null)
 const people=['owner','broker','renter']
 const contexts=await Promise.all(people.map(()=>browser.createBrowserContext()))
 const pages=await Promise.all(contexts.map(c=>c.newPage()))
 const byRole=Object.fromEntries(people.map((k,i)=>[k,pages[i]]))
 let page=byRole.owner
 for(const page of pages){
   page.setDefaultTimeout(5500);
   await page.setViewport({width:si?360:1180,height:844});
   page.on('pageerror',e=>issues.push(e.message));
   await page.setRequestInterception(true);
   page.on('request',req=>{
     if(req.isNavigationRequest()&&req.url().startsWith('http://127.0.0.1/')){
       return req.respond({contentType:'text/html',body:'<!doctype html><html lang="'+lang+'"><body><main id="root"></main></body></html>'});
     }
     if(['xhr','fetch','document'].includes(req.resourceType())){issues.push('Unexpected network request');}
     return req.abort();
   });
   await page.goto('http://127.0.0.1/#practice-'+run+'-'+route+'-journey');
   for(const f of bundle.output){
     if(f.fileName.endsWith('.css')){await page.addStyleTag({content:f.source});}
     if(f.type==='chunk'){await page.addScriptTag({content:f.code});}
   }
 }
 // Independently format the known Colombo wall time. Preserve the browser's
 // month names, separators and day period, including the numeric fallback.
 const expected=await page.evaluate(si=>{
   if(si&&!Intl.DateTimeFormat.supportedLocalesOf('si-LK').length){
     return {date:'2028-03-01',midnight:'2028-03-01 00:05',noon:'2028-03-01 12:05'};
   }
   const locale=si?'si-LK':'en-GB';
   const opts={timeZone:'UTC',dateStyle:'medium'};
   const format=new Intl.DateTimeFormat(locale,{...opts,timeStyle:'short'});
   const stamp=hour=>format.format(Date.UTC(2028,2,1,hour,5)).replace(/\s+/gu,' ');
   return {date:new Intl.DateTimeFormat(locale,opts).format(Date.UTC(2028,2,1)),midnight:stamp(0),noon:stamp(12)};
 },si);
 const label=route+' '+lang+' '+(required?'require':'defer')
 const root='[data-private-practice] '
 const checkbox='input[name="firstRentBeforeKeys"]'
 const text=sel=>page.$eval(root+sel,e=>e.innerText)
 const steps=[]
 let requests=0
 try {
 for(let version=1;version<45;version++){
   const next=practiceView(p,'owner',now)[route][run].next
   const role=next?.actor||'owner'
   page=byRole[role]
   await Promise.all(people.filter(who=>who!==role).map(async who=>{
     const other=byRole[who]
     const routes=practiceView(p,who,now)
     await other.evaluate(v=>{window.command=null;window.showTest(v)},{role:who,version,expiresAt,serverNow:now,routes})
     await other.waitForSelector('[data-version="'+version+'"] '+root.trim())
     if(next) {
       const status=await other.$eval(root+'[role="status"]',el=>el.innerText)
       assert.ok(status.includes(names[role])&&status.includes(si?'ඊළඟ වාරය':'Waiting for'),status)
       assert.doesNotMatch(status, /undefined|\{(broker|owner|renter|actor)\}/)
       assert.equal(await other.$(root+'button.lk-primary'),null)
       assert.equal(await other.$(root+checkbox),null)
     }
     if(who==='renter'){assert.equal(await other.$('[data-fee-stage]'),null)}
     if(who==='broker'||(who==='renter'&&next?.action==='shareDraft')){assert.equal(await other.$('article.lk-contract'),null)}
   }))
   const routes=practiceView(p,role,now)
   const flow=routes[route][run]
   const action=next?.action
   await page.evaluate(v=>{window.command=null;window.showTest(v)},{role,version,expiresAt,serverNow:now,routes})
   await page.waitForSelector('[data-version="'+version+'"] '+root.trim())
   const status=await text('[role="status"]')
   assert.doesNotMatch(status,/\{(actor|renter|broker|owner)\}|undefined/)
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),action+' overflow');
   if(!next) {
     assert.equal(await byRole.broker.$('[data-private-account]'),null);
     for(const who of ['owner','renter']){
       assert.equal(await byRole[who].$(root+'[data-rent-rule]'),null);
       const account=await byRole[who].$eval('[data-private-account]',el=>el.innerText);
       assert.ok(account.includes('48,000')&&account.includes('2028-04'),account);
       assert.equal(await byRole[who].$eval('[data-private-credit] strong',el=>el.innerText.replace(/[^0-9]/g,'')),required?'48000':'0');
       assert.equal(account.includes('TEST-'+run.toUpperCase()+'-'+route.toUpperCase()),required);
       assert.equal(account.includes(expected.date),required,account);
       const summary=await byRole[who].$eval('[data-rent-summary]',el=>el.innerText);
       assert.ok(summary.includes(names.renter),summary);
       assert.ok(summary.includes(si?(required?'2028 අප්‍රේල් මාසයේ':'2028 අප්‍රේල් 1 වැනිදා'):
         (required?'April 2028 rent in full':'by 1 April 2028')),summary);
     }
     assert.deepEqual(flow.receipts,required?['checkDeposit','checkRent']:['checkDeposit'])
     assert.equal(flow.copyAccepted,route==='notary')
     assert.deepEqual(flow.signed,['owner','renter'])
     assert.deepEqual(flow.confirmed,['renter','owner'])
     assert.equal(flow.commissionDue,true)
     assert.equal(steps.filter(x=>x==='checkRent').length,Number(required))
     assert.equal(steps.at(-3),'giveKeys')
     assert.equal(steps.at(-4),required?'checkRent':'checkDeposit')
     assert.equal(requests,2);assert.deepEqual(practiceView(p,'owner',now)[route].group,before)
     assert.ok(status.includes(si?'දෙදෙනාම යතුරු භාරදීම තහවුරු කළා':'Both confirmed key handover'))
     assert.equal(status.includes('48,000'),required)
     let tick=version
     for (const who of ['broker','renter']) {
       assert.equal(await byRole[who].$('[data-private-trial]'),null)
     }
     if (trial) {
       const offer=await text('[data-private-trial=offered]')
       assert.match(offer,si?/මායා/:/Maya/)
       assert.ok(offer.includes('45'))
       const shown=await page.$eval('[data-private-trial] time',el=>Date.parse(el.dateTime))
       assert.equal(shown,Math.min(flow.management.trial.until,Date.parse(expiresAt)))
       assert.equal(await page.$('[data-private-trial] a,[data-make-draft]'),null)
       const choice=required?'start':'decline'
       await page.bringToFront()
       await page.focus('[data-trial-'+choice+']')
       await page.keyboard.press('Enter')
       const command=await page.evaluate(()=>window.command)
       assert.equal(command.mode,'trial')
       assert.equal(command.run,run)
       assert.equal(command.decision,required?'startTrial':'declineTrial')
       advancePractice(p,command,role,version,now)
       await page.evaluate(v=>window.showTest(v),{role,version:++tick,expiresAt,serverNow:now,routes:practiceView(p,role,now)})
       await page.waitForSelector('[data-private-trial='+(required?'active':'declined')+']')
       await page.waitForFunction(()=>document.activeElement.matches('[data-trial-result]'))
       await page.keyboard.press('Tab')
       assert.ok(await page.evaluate(()=>document.activeElement.matches('[data-fee-stage] button.lk-primary')))
       assert.equal(await page.$('[data-trial-start],[data-make-draft],[data-private-trial] a'),null)
       assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
       console.log('PRIVATE_TRIAL_BROWSER=PASS',lang,route,choice)
     } else {assert.equal(await page.$('[data-private-trial]'),null)}
     for(const [who,task] of [['owner','transfer'],['broker','credit'],['broker','rateOwner'],['owner','rateBroker']]){
       page=byRole[who]
       await page.evaluate(v=>{window.command=null;window.showTest(v)},{role:who,version:++tick,expiresAt,serverNow:now,routes:practiceView(p,who,now)})
       await page.waitForSelector('[data-version="'+tick+'"] [data-fee-stage]')
       if(task.startsWith('rate')){await page.select('[data-fee-stage] select','5')}
       await page.click('[data-fee-stage] button.lk-primary')
       const command=await page.evaluate(()=>window.command)
       assert.equal(command.run,run)
       assert.equal(command.task,task)
       advancePractice(p,command,who,tick,now)
       assert.equal(practiceView(p,'renter',now)[route][run].commissions,undefined)
     }
     assert.deepEqual(practiceView(p,'owner',now)[route][run].commissions.group.scores,{broker:5,owner:5})
     assert.deepEqual(practiceView(p,'owner',now)[route].group,before)
     for(const who of ['owner','renter']){
       page=byRole[who];
       await page.evaluate(v=>{window.command=null;window.showTest(v)},{role:who,version:++tick,expiresAt,serverNow:now,routes:practiceView(p,who,now)});
       await page.waitForSelector('[data-version="'+tick+'"] [data-private-replacement]');
       const panel='[data-private-replacement] ';
       if(who==='owner'){await page.click(panel+'summary');}
       else{
         assert.ok(await page.$eval(panel.trim(),el=>el.open),'Ravi must see the pending decision without looking for it');
         const heading=await text(panel+'summary');
         assert.ok(heading.includes(names.renter)&&heading.includes(si?'ඔබේ වාරය':'Your turn'),heading);
       }
       const step=who==='owner'?'replace':required?'keepOwner':'allowBroker';
       if(who==='renter'){
         assert.ok((await text(panel+'[data-broker-choice]')).includes(si?'අනු':'Anu'));
         await page.click(panel+'[data-task="'+step+'"]');
         assert.equal(await page.evaluate(()=>window.command),null);
       }
       await page.waitForSelector(panel+'.lk-primary');
       await page.click(panel+'.lk-primary');
       const command=await page.evaluate(()=>window.command);
       assert.equal(command.step,step);
       advancePractice(p,command,who,tick,now);
       assert.deepEqual(practiceView(p,who,now)[route][run].account,flow.account);
       await page.evaluate(v=>window.showTest(v),{role:who,version:++tick,expiresAt,serverNow:now,routes:practiceView(p,who,now)});
       await page.waitForSelector('[data-version="'+tick+'"] [data-private-replacement]');
       const result=await text(panel.trim());
       assert.ok(result.includes(names.renter),result);
       if(who==='renter'){
         assert.ok(result.includes(si?'අනු':'Anu'),result);
         assert.equal(await page.$(panel+'button'),null);
       }
     }
     if(trial){
       const mismatch=structuredClone(p);
       mismatch.runs[run].reviews[route].renter='unknown';
       page=byRole.owner;
       await page.evaluate(v=>window.showTest(v),{role:'owner',version:++tick,expiresAt,serverNow:now,
         routes:practiceView(mismatch,'owner',now)});
       await page.waitForSelector('[data-approval-mismatch]');
       assert.match(await text('[data-approval-mismatch]'),si?/සංවිධානය/:/test organiser/);
       assert.equal(await page.$('[data-private-account],[data-private-trial],[data-fee-stage],.lk-contract,[data-handover-receipts]'),null);
       assert.ok(await page.$(root+'ol'));
     }
     console.log('WAITING ROLES, DRAFT VISIBILITY, RECEIPTS, FEES, RATINGS PASS',label,steps.length,'actions',flow.receipts.join('+'),'summary',status.includes('48,000')===required?'OK':'MISMATCH')
     return
   }
   assert.ok(status.includes(names[role]),status)
   assert.ok(status.includes(si?'ඔබේ වාරය':'Your turn'),status)
   if(action==='invite'){
     assert.equal(await page.$('[data-appoint] + a'),null);
     assert.equal(await page.$eval('[data-appoint]',e=>e.checkValidity()),false);
     await page.select('[name=agent]','sample-broker');
     await page.click('[name=agree]');
     for(const language of [si?'en':'si',lang]){
       await page.click('.lk-language');
       await page.waitForSelector('[data-private-practice][lang="'+language+'"]');
       assert.equal(await page.$eval('[name=agent]',el=>el.value),'sample-broker');
       assert.equal(await page.$eval('[name=agree]',el=>el.checked),true);
     }
   }
   if(action==='acceptWork'){
     await page.waitForSelector('[data-accept-home]');
     const title=await page.$eval('[name=headline]',el=>el.value);
     await page.click('.lk-language');
     await page.waitForSelector('[data-private-practice][lang="'+(si?'en':'si')+'"]');
     assert.notEqual(await page.$eval('[name=headline]',el=>el.value),title);
   }
   if(action==='approveAdvert'){await page.waitForSelector('[data-publish-home]');}
   if(action==='enquire'){
     assert.equal(await page.$(root+'.lk-primary'),null);
     await page.click(root+'a.lk-draft')
     await page.waitForSelector(root+'article.lk-form')
     assert.ok((await text('.enquiry-consent')).includes(names.broker));
     assert.equal(await page.$eval('[data-private-enquiry] button',e=>e.disabled),true);
     await page.click('.enquiry-consent input');
   }
   if(action==='removeAdverts'){
     assert.equal(await byRole.renter.$(root+'article.lk-form'),null);
     const closed=await byRole.renter.$eval(root.trim(),e=>e.innerText);
     assert.ok(closed.includes(si?'මෙම පෞද්ගලික දැන්වීම වසා ඇත':'This private advert is closed.'));
   }
   if(action==='acceptOffer'){
     const screen=await page.$eval(root.trim(),el=>el.innerText);
     assert.ok(screen.includes('48,000')&&screen.includes('100,000')&&!screen.includes('50,000'),screen);
     assert.ok((await text('[data-revised-offer]')).includes(names.owner));
   }
   if(action==='issue'){
     const wanted=requests++===0?!required:required
     const old=await page.$eval(checkbox,e=>e.checked)
     assert.equal(old,requests===1?false:!required)
     assert.match(await page.$eval(checkbox,e=>e.closest('label').innerText),si?/පළමු මාසයේ කුලිය/:/first month’s rent/)
     if(old!==wanted){await page.click(checkbox)}
     // A refresh after another home changes must retain Maya's unsent choice.
     const otherRun=required?'home2':'home1';
     if(requests===1){
       advancePractice(p,{action:'privateTest',mode:'home',step:'appoint',confirmed:true,
         route,run:otherRun,version},'owner',version,now);
       version++;
       await page.evaluate(v=>window.showTest(v),{role,version,expiresAt,serverNow:now,routes:practiceView(p,role,now)});
       await page.waitForSelector('[data-version="'+version+'"] '+checkbox);
       assert.equal(await page.$eval(checkbox,el=>el.checked),wanted);
     }
   }else {assert.equal(await page.$(checkbox),null)}
   if(requests===2&&action!=='issue') {
     assert.equal(flow.firstRentBeforeKeys,required)
     const rule=await text('[data-rent-rule]')
     assert.ok(rule.includes(si?(required?'ලැබිය යුතුයි':'එකඟ වූ දිනයට'):(required?'must be received':'agreed date')),rule)
   }
   if(['shareDraft','approveDraft'].includes(action)){
     assert.equal(steps.at(-1),action==='shareDraft'?'prepareDraft':'shareDraft')
     assert.equal(role,action==='shareDraft'?'owner':'renter')
     const clauses=await text('.lk-contract')
     assert.ok(clauses.includes('100,000')&&clauses.includes('48,000'))
     assert.ok(clauses.includes(si?'2028 අප්‍රේල් 1 සිට 2029 මාර්තු 31':'1 April 2028 to 31 March 2029'))
     assert.ok(clauses.includes(si?(required?'වෙන වෙනම':'තැන්පතුව ලැබුණු'):(required?'separately confirms':'she confirms the deposit')),clauses.slice(-225))
     assert.equal(await page.$eval(root+'button.lk-primary',e=>e.disabled),true)
     await page.click(root+'input[type="checkbox"]')
   }
   if(action==='scheduleSigning'||action==='sign'){
     const plan=await text('[data-signing-plan]');
     if(action==='scheduleSigning'){
       assert.match(plan,si?/සමන් තහවුරු කළ විට ඇරඹේ/:/Starts when Saman confirms/);
     } else {
       const shown=plan.split(' · ')[1].replace(/\s+/gu,' ');
       assert.equal(shown,expected.midnight,plan);
       assert.notEqual(shown,expected.noon,plan);
     }
   }
   if(action==='provideSlips'){
     const label=await text('button.lk-primary')
     assert.ok(label.includes(si?(required?'දෙකම':'තැන්පතු'):(required?'both':'deposit')),label)
   }
   await page.waitForSelector(root+'button.lk-primary:not([disabled])')
   await page.click(root+'button.lk-primary')
   const body=await page.evaluate(()=>window.command)
   assert.ok(body,action)
   assert.equal(body.route,route);assert.equal(body.run,run)
   assert.equal(body.version,version);
   if(action==='acceptWork'){
     assert.equal(body.step,'acceptHome');
     await page.click('.lk-language');
     await page.waitForSelector('[data-private-practice][lang="'+lang+'"]');
   }
   if(action==='issue'){assert.equal(body.firstRentBeforeKeys,requests===1?!required:required)}
   advancePractice(p,body,role,version,now)
   steps.push(action)
 }
 throw Error('Did not finish')
 }catch(e){console.log('FAILED',label,steps.at(-1),(await text('[role="status"]')).slice(0,168),e.stack.slice(0,460));throw e}
 finally{await Promise.all(contexts.map(c=>c.close()))}
}
try{for(const lang of ['en','si']){for(const route of ['simple','notary']){for(const required of [false,true]){await verify(route,required,lang,true);await verify(route,required,lang)}}}}
finally{await browser.close()}
console.log('Summary issues:',issues.length,issues.slice(0,1))
if(issues.length){process.exitCode=1}
