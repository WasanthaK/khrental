// Real offer/history React components with an isolated synthetic API. No external
// account, signature, mail, billing or production rental decision is performed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import {createServer as createViteServer,transformWithEsbuild} from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer';
import {project,change} from '../src/api/enquiries/coordination.js';
import {reviewOfferTemplate} from '../src/api/enquiries/offerTerms.js';
import {parseOfferAction} from '../src/api/enquiries/offerContract.js';
const id='22222222-2222-4222-8222-222222222222',templateId='33333333-3333-4333-8333-333333333333',agreementId='44444444-4444-4444-8444-444444444444';
const enquiry={id,title:'Synthetic rental',country:'LK',status:'responded',message:'Synthetic enquiry',response:'Synthetic reply'};
let cancelled=false,brokerState=null,preparation=null;
const incompleteId='55555555-5555-4555-8555-555555555555';
const now=Date.now();
const facts=()=>({authorised:true,name:'Sample broker',enquiry:'responded',offer:offer.status,offerVersion:offer.version,
  hold:now+86400000,rent:100,deposit:200,fees:0,dates:[offer.startDate,offer.endDate],firstRentBeforeKeys:offer.firstRentBeforeKeys,
  draftMissing:preparation?.missing===true,
  templates:[{id:templateId,key:'synthetic-key',name:'Home lease',version:1,content:'sample'},
    {id:incompleteId,key:'missing',name:'Additional questions',version:1,content:'missing'}]});
let offer=null,open=true,failNext=false,pendingRead=null,releaseRead=null,readStarted=null;
const requests=new Map();
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';
 import {Coordination} from '/src/components/broker/Coordination.jsx';
 import PropertyOffer from '/src/components/properties/PropertyOffer.jsx';import RentalJourney from '/src/pages/RentalJourney.jsx';import '/src/index.css';
 const enquiry=${JSON.stringify(enquiry)};
 const call=async({path,method='GET',body})=>{const r=await fetch('/api/owner-enquiries'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const p=await r.json();if(!r.ok)throw Object.assign(new Error(p.error),{code:p.code});return p.data;};
 createRoot(document.getElementById('root')).render(<BrowserRouter>{location.pathname==='/broker'?<Coordination call={call} id={enquiry.id}/>:location.pathname==='/owner'?<div className="max-w-3xl m-auto p-5"><PropertyOffer enquiry={enquiry} owner call={call}/></div>:<RentalJourney/>}</BrowserRouter>);`;
const plugin={name:'rental-offer-fixture',enforce:'pre',resolveId(source,importer){
 if(source.startsWith('\0rental-')){return source;}
 if(source==='virtual:rental-proof'){return '\0rental-proof.jsx';}
 if(!importer?.includes('/src/')){return;}
 if(source.endsWith('/hooks/useAuth')){return '\0rental-auth';}
 if(source.endsWith('/services/platformClient')){return '\0rental-platform';}
},async load(id){
 if(id==='\0rental-proof.jsx'){return transformWithEsbuild(entry,'rental-proof.jsx',{loader:'jsx',jsx:'automatic'});}
 if(id==='\0rental-auth'){return `export const useAuth=()=>({user:{id:'synthetic-verified-identity'},isAuthenticated:true,loading:false});`;}
 if(id==='\0rental-platform'){return `export const getPlatformClient=()=>({auth:{getSession:async()=>({data:{session:{access_token:'synthetic-only'}}})}});`;}
}};
let vite,server,browser,page;
const snapshot=()=>({offer,preparation,actionsEnabled:open,applicationAccepted:true,applicationVersion:1,units:[],templates:[{id:templateId,name:'Synthetic template',version:1}],canReplaceAgreement:cancelled,agreement:offer?.agreementId?{id:agreementId,status:cancelled?'cancelled':'draft',signatureStatus:null}:null});
try{
 vite=await createViteServer({configFile:false,optimizeDeps:{entries:['src/components/properties/PropertyOffer.jsx','src/pages/RentalJourney.jsx','src/components/broker/Coordination.jsx']},plugins:[plugin,react()],server:{middlewareMode:true},appType:'custom'});
 const app=express();app.use(express.json());
 app.all('/api/owner-enquiries/:id/coordination',async(req,res)=>{
   if(req.method==='POST'){
     brokerState=change(facts(),brokerState,'broker',req.body,now).state;
     const template=facts().templates.find(t=>t.id===req.body.data.templateId);
     const content=template.id===incompleteId?'<p>{{input:Landlord name}} · {{paymentDueOrdinal}}</p>':
       '<h2>Home lease</h2><p>Rent &amp; deposit</p><img src=x onerror="window.badPreview=true">';
     const review=await reviewOfferTemplate({listing_title:enquiry.title},{...offer,start_date:offer.startDate,end_date:offer.endDate},{content});
     preparation={...review,ready:brokerState.checklist==='ready'&&!review.missing,broker:'Sample broker',
       templateId:template.id,templateName:template.name,proposal:'a'.repeat(64)};
   }
   res.json({data:{view:project(facts(),brokerState,'broker',now)}});
 });
 app.get('/api/property-enquiries/:id/coordination',(req,res)=>{
   res.json({data:{view:brokerState&&offer?project(facts(),brokerState,'renter',now):null}});
 });
 app.get('/api/property-enquiries/journey',(req,res)=>res.json({data:{items:[enquiry],hasMore:false}}));
 app.get(['/api/owner-enquiries/:id/offer','/api/property-enquiries/:id/offer'],async(req,res)=>{
  const data=structuredClone(snapshot());
  if(req.path.startsWith('/api/property-enquiries/')) {delete data.preparation;}
  if(pendingRead){const notify=readStarted;readStarted=null;pendingRead=false;notify?.();await new Promise(resolve=>{releaseRead=resolve;});}
  res.json({data});
 });
 app.post(['/api/owner-enquiries/:id/offer','/api/property-enquiries/:id/offer'],(req,res)=>{
  const owner=req.path.startsWith('/api/owner');
  try{
   const input=parseOfferAction(req.body,owner);
   if(!open&&input.action!=='withdraw'){return res.status(409).json({error:'New offers are temporarily closed.'});}
   if(failNext){failNext=false;return res.status(503).json({error:'Synthetic retryable failure'});}
   if(requests.has(input.requestId)){assert.equal(requests.get(input.requestId),input.payloadHash);return res.json({data:snapshot()});}
   assert.equal(input.version,offer?.version??0);
   if(input.action==='issue'){offer={...input,status:'offered',currency:'LKR',unitLabel:null,applicationVersion:1,version:(offer?.version??0)+1};}
   else if(input.action==='accept'){assert.equal(input.consent,true);offer={...offer,status:'accepted',version:offer.version+1,acceptedAt:new Date().toISOString()};}
   else if(input.action==='agreement'){
     if(preparation){assert.equal(input.proposal,preparation.proposal);assert.equal(input.templateId,templateId);preparation=null;}
     cancelled=false;offer={...offer,status:'agreement',agreementId,version:offer.version+1};}
   else{offer={...offer,status:input.action==='decline'?'declined':'withdrawn',version:offer.version+1};}
   requests.set(input.requestId,input.payloadHash);res.json({data:snapshot()});
  }catch(error){res.status(409).json({error:error.message});}
 });
 app.use(vite.middlewares);app.use(async(req,res,next)=>{
  if(req.method!=='GET'){return next();}res.type('html').send(await vite.transformIndexHtml(req.originalUrl,'<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@vite/client"></script><script type="module">import "virtual:rental-proof";</script></body></html>'));
 });
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await puppeteer.launch({headless:true,protocolTimeout:20000,args:['--no-sandbox','--disable-dev-shm-usage']});
 page=await browser.newPage();page.setDefaultNavigationTimeout(60000);page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(origin)||r.url().startsWith('data:')?r.continue():r.abort());
 const click=async text=>{await page.evaluate(text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===text);if(!b){throw new Error('Missing button '+text);}b.click();},text);};
 const fill=async(selector,value)=>page.$eval(selector,(e,value)=>{if(['date','datetime-local'].includes(e.type)){e.value=value;}else{Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,value);}e.dispatchEvent(new Event('input',{bubbles:true}));},value);
 await page.setViewport({width:1280,height:1000});await page.goto(origin+'/owner',{waitUntil:'networkidle0'});
 await page.waitForSelector('[id$="-rent"]');
 for(const [key,value] of Object.entries({rent:'100.00',deposit:'200.00',fees:'0',startDate:'2027-01-01',endDate:'2028-01-01',offerUntil:'2026-11-01T12:00',holdUntil:'2026-11-02T12:00',terms:'Exact rental terms. The reservation ends at the stated deadline.'})){await fill('[id$="-'+key+'"]',value);}
 for(const [key,value] of Object.entries({startDate:'2027-01-01',endDate:'2028-01-01',offerUntil:'2026-11-01T12:00',holdUntil:'2026-11-02T12:00'})){assert.equal(await page.$eval('[id$="-'+key+'"]',e=>e.value),value);}
 failNext=true;await click('Issue rental offer');await page.waitForSelector('[role="alert"]');await click('Issue rental offer');
 await page.waitForFunction(()=>document.body.innerText.includes('Offer version 1'));
 assert.match(await page.evaluate(()=>document.body.innerText),/Accept before/);
 assert.equal(offer.offerUntil,'2026-11-01T06:30:00.000Z','Property-local deadline is independent of browser timezone');
 await page.goto(origin+'/rental-journey',{waitUntil:'networkidle0'});await page.waitForSelector('input[type="checkbox"]');
 assert.equal(await page.$$eval('button',bs=>bs.find(b=>b.textContent==='Accept offer and reserve').disabled),true);
 await page.click('input[type="checkbox"]');await click('Accept offer and reserve');await page.waitForFunction(()=>document.body.innerText.includes('Offer version 2'));
 const acceptedCopy=async()=>{
  const body=await page.evaluate(()=>document.body.innerText);
  assert.match(body,/Offer accepted/);
  assert.match(body,/Reservation ends/);
  assert.doesNotMatch(body,/Accept before|If accepted,/);
 };
 await acceptedCopy();
 assert.equal(offer.status,'accepted');assert.equal(offer.agreementId,undefined,'Acceptance is not an agreement or signature');
 await page.goto(origin+'/owner',{waitUntil:'networkidle0'});await page.waitForSelector('[id$="-template"]');await page.select('[id$="-template"]',templateId);
 await click('Prepare agreement for existing account');await page.waitForSelector('a[href$="/onboarding"]');assert.equal(offer.status,'agreement');
 cancelled=true;await page.reload({waitUntil:'networkidle0'});await page.waitForSelector('[id$="-template"]');
 await page.select('[id$="-template"]',templateId);await click('Prepare replacement agreement');
 await page.waitForFunction(()=>document.body.innerText.includes('Offer version 4'));
 await acceptedCopy();
 assert.equal(cancelled,false);assert.equal(await page.$('[id$="-template"]'),null);
 await page.goto(origin+'/rental-journey',{waitUntil:'networkidle0'});await page.waitForSelector('a[href="/rentee/agreements"]');
 await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await fs.mkdir('enquiry-browser-proof',{recursive:true});await page.screenshot({path:'enquiry-browser-proof/rental-offer-to-agreement.png',fullPage:true});
 // A stale response cannot paint a pre-withdrawal offer over the new version.
 pendingRead=true;const started=new Promise(resolve=>{readStarted=resolve;});await click('Refresh rental offer');await started;
 await click('Withdraw offer or reservation');await page.waitForFunction(()=>document.body.innerText.includes('Offer version 5'));
 releaseRead();await new Promise(resolve=>setTimeout(resolve,200));assert.equal(await page.evaluate(()=>document.body.innerText.includes('withdrawn')),true);
 open=false;await page.reload({waitUntil:'networkidle0'});assert.equal(await page.$('input[type="checkbox"]'),null);
 // With new offers disabled, either participant must still be able to
 // release an existing hold. Exercise the real button with keyboard input.
 const buttonLabels=()=>page.$$eval('button',bs=>bs.map(b=>b.textContent.trim()));
 const noNewActions=async()=>{
  const labels=await buttonLabels();
  for(const label of ['Accept offer and reserve','Decline rental offer','Issue rental offer','Prepare agreement for existing account','Prepare replacement agreement']){
   assert.equal(labels.includes(label),false,'Unavailable action: '+label);
  }
 };
 for(const route of ['/owner','/rental-journey']){
  cancelled=false;offer={...offer,status:'accepted',agreementId:null,version:offer.version+1};
  await page.goto(origin+route,{waitUntil:'networkidle0'});
  await page.waitForFunction(()=>document.body.innerText.includes('accepted'));
  await noNewActions();
  const labels=await buttonLabels(),index=labels.indexOf('Withdraw offer or reservation');
  assert.notEqual(index,-1,'Withdrawal remains available while new offers are closed');
  const buttons=await page.$$('button');await buttons[index].focus();
  const beforeCount=requests.size,beforeVersion=offer.version;
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.body.innerText.includes('withdrawn'));
  assert.equal(offer.version,beforeVersion+1);assert.equal(requests.size,beforeCount+1);
  await page.reload({waitUntil:'networkidle0'});
  await page.waitForFunction(()=>document.body.innerText.includes('withdrawn'));
  assert.equal((await buttonLabels()).includes('Withdraw offer or reservation'),false);
  await noNewActions();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }
 console.log('RENTAL_WITHDRAWAL_BROWSER=PASS owner_and_seeker keyboard flags_closed reload terminal_controls');
 // Server-provided expiry must remove acceptance and agreement preparation,
 // including when a retained unsigned agreement remains linked.
 open=true;
 for(const status of ['expired','withdrawn','invalidated']){
  offer={...offer,status,agreementId,version:offer.version+1};
  for(const route of ['/owner','/rental-journey']){
   await page.goto(origin+route,{waitUntil:'networkidle0'});
   await page.waitForFunction(status=>document.body.innerText.includes(status),{},status);
   await noNewActions();
   assert.equal((await buttonLabels()).includes('Withdraw offer or reservation'),false);
   assert.equal(await page.$('input[type="checkbox"]'),null);
   assert.ok(await page.$(route==='/owner'?'a[href$="/onboarding"]':'a[href="/rentee/agreements"]'),'Retained agreement remains reachable');
  }
 }
 await page.screenshot({path:'enquiry-browser-proof/rental-terminal-mobile.png',fullPage:true});
 console.log('RENTAL_TERMINAL_BROWSER=PASS expired_withdrawn_invalidated no_acceptance no_preparation retained_links');
 // Replay the retained naturally elapsed hold through the actual renter screen.
 const retained=JSON.parse(await fs.readFile(new URL('../docs/evidence/r5-reservation-natural-expiry-20261114.json',import.meta.url),'utf8'));
 assert.equal(retained.result.scenario,'natural_expiry');
 assert.equal(retained.result.checks.includes('authorized_read_records_expiry'),true);
 assert.equal(retained.result.checks.includes('unsigned_draft_preserved_without_signing'),true);
 assert.ok(Date.parse(retained.timing.initialSqlTime)<Date.parse(retained.timing.holdUntil));
 assert.ok(Date.parse(retained.timing.holdUntil)<=Date.parse(retained.timing.expiredSqlTime));
 offer={status:'expired',version:2,currency:'LKR',rent:100,deposit:0,fees:0,
  startDate:'2026-11-14',endDate:'2026-12-14',terms:'Seeded synthetic hold; no participant acceptance, tenancy or payment',
  offerUntil:new Date(Date.parse(retained.timing.holdUntil)-60000).toISOString(),holdUntil:retained.timing.holdUntil,agreementId};
 cancelled=false;
 for(const width of [390,1440]){
  await page.setViewport({width,height:900});
  await page.goto(origin+'/rental-journey',{waitUntil:'networkidle0'});
  await page.waitForFunction(()=>document.querySelector('section[aria-label^="Rental offer"] strong')?.innerText==='expired');
  const visible=await page.$eval('section[aria-label^="Rental offer"]',el=>el.innerText);
  // The public-facing screen displays the hold deadline to the local minute.
  assert.doesNotMatch(visible,/Accept before|If accepted,/);
  assert.match(visible,/Reservation ended 14 Nov 2026, 21:20 \(Asia\/Colombo\)/);
  assert.match(visible,/Agreement: draft/);
  await noNewActions();
  assert.equal(await page.$('input[type=checkbox]'),null);
  assert.equal((await buttonLabels()).includes('Withdraw offer or reservation'),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:'enquiry-browser-proof/rental-natural-expiry-'+width+'.png',fullPage:true});
 }
 console.log('R5_24_RENTER_BROWSER=PASS retained_run='+retained.run+' deadline='+retained.timing.holdUntil+' unsigned_draft no_acceptance 390px 1440px');
 open=true;
 await page.evaluateOnNewDocument(()=>{window._env_={VITE_LK_BROKER_COORDINATION:'true'};});
 for(const required of [false,true]){
   offer=null;preparation=null;cancelled=false;
   brokerState={status:'accepted',start:now-5000,end:now+86400000,revision:1,fee:100};
   await page.setViewport({width:required?1280:360,height:960});
   await page.goto(origin+'/owner',{waitUntil:'networkidle0'});
   const choice='input[name=firstRentBeforeKeys]';
   await page.waitForSelector(choice);
   assert.equal(await page.$eval(choice,e=>e.checked),false);
   if(required){await page.focus(choice);await page.keyboard.press('Space');}
   for(const [key,value] of Object.entries({rent:'100.00',deposit:'200.00',fees:'0',startDate:'2027-01-01',endDate:'2028-01-01',
     offerUntil:'2026-11-01T12:00',holdUntil:'2026-11-02T12:00',terms:'Sample terms'})){
     await fill('[id$="-'+key+'"]',value);
   }
   await click('Issue rental offer');
   await page.waitForSelector('[data-rent-rule]');
   assert.equal(offer.firstRentBeforeKeys,required);
   await page.reload({waitUntil:'networkidle0'});
   assert.equal(await page.$eval(choice,e=>e.checked),required);
   await page.goto(origin+'/rental-journey',{waitUntil:'networkidle0'});
   assert.equal(await page.$(choice),null);
   assert.match(await page.$eval('[aria-label^="Rental offer for"] [data-rent-rule]',e=>e.innerText),required?/before key handover/:/agreed date/);
   const consent='input[type=checkbox]';
   for(const version of [2,3]){
     await page.click(consent);
     offer={...offer,firstRentBeforeKeys:!offer.firstRentBeforeKeys,version};
     await click('Refresh rental offer');
     await page.waitForFunction(v=>document.body.innerText.includes('Offer version '+v),{},version);
     assert.equal(await page.$eval(consent,el=>el.checked),false);
     assert.equal(await page.$$eval('button',bs=>bs.find(b=>b.textContent==='Accept offer and reserve').disabled),true);
     assert.match(await page.$eval('[aria-label^="Rental offer for"] [data-rent-rule]',e=>e.innerText),offer.firstRentBeforeKeys?/before key handover/:/agreed date/);
     assert.match(await page.evaluate(()=>document.body.innerText),/offer has changed/i);
   }
   await page.screenshot({path:'enquiry-browser-proof/renew-consent-'+required+'.png',fullPage:true});
   await page.click(consent);await click('Accept offer and reserve');
   await page.waitForFunction(()=>document.body.innerText.includes('Offer version 4'));
   await page.goto(origin+'/broker',{waitUntil:'networkidle0'});
   await page.waitForSelector('[data-task=proposeDraft]');
   assert.equal(await page.$(choice),null);
   const review='section[aria-label="Broker draft"]';
   await page.click('[data-task=proposeDraft]');
   await page.select('select[name=checklist]',required?'correction':'ready');
   await page.select('select[name=templateId]',required?templateId:incompleteId);
   await page.click('form button[type=submit]');
   await page.waitForSelector('[data-stage=correctDraft]');
   assert.match(await page.$eval('[role=status]',el=>el.innerText),/Your turn/);
   assert.match(await page.$eval('[data-task=proposeDraft]',el=>el.innerText),/Correct and resend/);
   await page.screenshot({path:'enquiry-browser-proof/correct-broker-'+required+'.png',fullPage:true});
   await page.evaluate(()=>{document.documentElement.lang='si';document.querySelector('[data-refresh]').click();});
   await page.waitForFunction(()=>document.body.innerText.includes('ඔබේ වාරයයි')&&document.body.innerText.includes('නැවත යවන්න'));
   await page.goto(origin+'/owner',{waitUntil:'networkidle0'});
   await page.waitForSelector(review);
   assert.match(await page.$eval(review,el=>el.innerText),/Sample broker needs to correct and resend/);
   assert.match(await page.$eval(review,el=>el.innerText),required?/checking the amounts/:/Enter Landlord name/);
   assert.equal(await page.$(review+' button'),null);
   assert.equal(await page.$('[id$="-template"]'),null);
   assert.equal(offer.agreementId,undefined);
   await page.screenshot({path:'enquiry-browser-proof/correct-owner-'+required+'.png',fullPage:true});
   await page.evaluate(()=>{document.documentElement.lang='si';});
   await click('Refresh rental offer');
   await page.waitForFunction(()=>document.body.innerText.includes('නිවැරදි කළ කෙටුම්පත නැවත එවිය යුතුයි'));
   assert.equal(await page.$(review+' button'),null);
   await page.goto(origin+'/rental-journey',{waitUntil:'networkidle0'});
   await page.waitForSelector('[data-stage=correctDraft]');
   assert.match(await page.$eval('[data-stage=correctDraft]',el=>el.innerText),/Sample broker needs to correct/);
   assert.equal(await page.$(review),null);
   assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/Landlord name|Enter payment due day|Unable to check access/);
   await page.goto(origin+'/broker',{waitUntil:'networkidle0'});
   await page.waitForSelector('[data-stage=correctDraft]');
   await page.click('[data-task=proposeDraft]');
   await page.select('select[name=checklist]','ready');
   await page.select('select[name=templateId]',templateId);
   await page.screenshot({path:'enquiry-browser-proof/owner-rule-'+required+'-broker.png',fullPage:true});
   await page.click('form button[type=submit]');
   await page.waitForSelector('[data-stage=reviewProposal]');
   assert.equal(offer.agreementId,undefined);
   await page.goto(origin+'/owner',{waitUntil:'networkidle0'});
   await page.waitForSelector(review);
   console.log('OFFER_CORRECTION_BROWSER=PASS consent_reset broker_resubmit owner_blocked English Sinhala',required?'flagged':'missing');
   assert.match(await page.$eval(review,e=>e.innerText),required?/before key handover/:/agreed rent due date/);
   assert.match(await page.$eval(review,e=>e.innerText),/Home lease\s+Rent & deposit/);
   assert.equal(await page.$(review+' img'),null);
   assert.equal(await page.evaluate(()=>!!window.badPreview),false);
   assert.equal(await page.$('[id$="-template"]'),null);
   await page.screenshot({path:'enquiry-browser-proof/owner-rule-'+required+'-review.png',fullPage:true});
   await click('Approve draft and link renter account');
   await page.waitForSelector('a[href$="/onboarding"]');
   assert.equal(offer.agreementId,agreementId);
   console.log('OWNER_RENT_BROWSER=PASS required='+required+' reload renter_accept broker_prepares owner_approves');
 }
 assert.deepEqual(errors,[]);
 console.log('RENTAL_OFFERS_BROWSER=PASS exact_terms market_deadlines consent retry acceptance_no_signature existing_account_agreement onboarding_links mobile withdrawal delayed_refresh rollback_readonly');
}catch(error){if(page){await fs.mkdir('enquiry-browser-proof',{recursive:true});await page.screenshot({path:'enquiry-browser-proof/rental-offer-failure.png',fullPage:true}).catch(()=>{});}throw error;}
finally{releaseRead?.();await browser?.close();await vite?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
