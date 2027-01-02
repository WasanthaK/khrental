import {build} from 'vite';
import {ownerPlanRates,previewTerms} from '../src/api/enquiries/ownerPlanPreview.js';
import puppeteer from 'puppeteer';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import {handoverView,advanceHandover} from '../src/api/enquiries/homeHandover.js';
import test from 'node:test';

// Real components and transitions, in-memory service boundary and fictional bank images.
const entry=process.cwd()+'/review-ux.js';
const source=`import {createRoot} from 'react-dom/client';
import React from 'react';import './src/index.css';import './src/components/broker/letting.css';
import {BrowserRouter,MemoryRouter,Routes,Route} from 'react-router-dom';
import Owner from './src/pages/OwnerEnquiries.jsx';
import Tenant from './src/pages/TenancyOnboarding.jsx';
import {Coordination} from './src/components/broker/Coordination.jsx';
import IntroductionCases from './src/components/broker/IntroductionCases.jsx';
const h=React.createElement, root=createRoot(document.querySelector('main'));
const call=async ({body})=>{
 if (body?.action==='addEvidence'&&window.rejectReply) throw Object.assign(new Error('retry'),{status:409});
 if (body?.action==='sendSlip'&&window.rejectSlip) throw Object.assign(new Error('retry'),{status:409});
 if (body) window.current=await window.command(body);
 return {view:window.current};
};
window.intro=()=>{
 const call=async ({path,body})=>{
   if(body){window.report={path,body};}
   return {items:[{title:'Lake house',at:'2026-12-31T00:00:00Z',id:'sample',messages:[],
     ...(window.report?{revision:1,caseId:'reported',actions:['reply']}:{revision:0,actions:['report']})}]};
 };
 root.render(h(IntroductionCases,{call}));
};
window.home=(enquiry,view,account)=>{
 history.replaceState({},'', '/dashboard/enquiries?handover='+enquiry);
 window.account=account;window.selected=view;window.paths=[];
 window.dispatchEvent(new PopStateEvent('popstate'));
 root.render(h(BrowserRouter,{},h(Owner)));
};
window.flow=(view)=>{window.current=view;root.render(h(Coordination,{key:view.role,call,id:'sample'}))};
window.tenant=(data)=>{window.fixture=data;root.render(h(MemoryRouter,{key:data.agreement.status,initialEntries:['/move/lease1']},h(Routes,{},h(Route,{path:'/move/:id',element:h(Tenant)}))))};`;
const mock=`export const useAuth=()=>({activeTenantId:'tenant',user:{id:window.account}}),
 requestMssqlApi=async path=>{window.paths.push(path);return {view:window.selected}},
 getTenancyOnboarding=async()=>({data:window.fixture}),activateTenancy=()=>{},confirmFirstRent=()=>{},approveFirstRentSplit=()=>{},updateOwnerBillingSchedule=()=>{},initializeMoveInChecklist=()=>{},recordManualAgreementSignature=()=>{},recordTenancyDeposit=()=>{},updateMoveInChecklistItem=()=>{},resendInvitation=()=>{};`;
test('English and Sinhala handover links, upload recovery and redactions across account and trial changes',async()=>{
const bundle=await build({configFile:false,publicDir:false,logLevel:'error',envFile:false,esbuild:{jsx:'automatic'},
plugins:[{name:'read',enforce:'pre',resolveId(s,from){
 if(s===entry){return s;}
 if(from?.endsWith('OwnerEnquiries.jsx')){
   if(s.includes('useAuth')||s.includes('mssqlApiClient')){return 'virtual:api';}
   if(!s.includes('Coordination')&&s.includes('components/')){return 'virtual:practice';}
 }
 if(from?.endsWith('TenancyOnboarding.jsx')){
 if(s.includes('LeaseDraftReview')){return 'virtual:practice';}
 if(s.includes('services/platformClient')||s.includes('invitationService')){return 'virtual:api';}
 }
 return null;},load(s){if(s===entry){return source;}if(s==='virtual:api'){return mock;}if(s==='virtual:practice'){return 'export const kitsEnabled=false; export default function Fake(){}';}}}],
build:{write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true,format:'iife'}}}});
const b=await puppeteer.launch({headless:true,args:['--no-sandbox']});
const img=await sharp({create:{width:460,height:300,channels:3,background:'#ffffff'}}).jpeg().toBuffer();
const errors=[];
try{
for(const lang of ['si','en']){for(const width of [360,1180]){
 const page=await b.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.setViewport({width,height:800});await page.setRequestInterception(true);page.on('request',req=>req.respond({status:200,contentType:'text/html',body:'<!doctype html>'}));await page.goto('http://localhost/');
 await page.setContent('<!doctype html><html lang="'+lang+'"><meta charset="utf-8"><main></main></html>');
 await page.evaluate(()=>window._env_={VITE_LK_BROKER_COORDINATION:'true'});
 for(const file of bundle.output){if(file.fileName.endsWith('.css')){await page.addStyleTag({content:file.source});}}
 await page.addStyleTag({content:'@font-face{font-family:"Noto Sans Sinhala";src:url(data:font/ttf;base64,'+(await import('node:fs')).readFileSync('public/fonts/NotoSansSinhala-Regular.ttf','base64')+')}body{padding:8px;background:#f4f7fa}'});
 await page.addScriptTag({content:bundle.output.find(file=>file.isEntry).code});
 const summary={};
 const now=Date.parse('2026-12-31T12:00:00Z');
 const f={agreement:'lease1',title:'Lake house',ready:true,required:true,deposit:100000,rent:48000,fee:48000,authorised:true,name:'Example Broker'};
 let state={},role='renter',rentRows=[];
 const view=()=>{let v=handoverView(f,state,role,now);if(v.trial?.status==='active'){v.statement=rentRows;v.today='2027-01-04';v.firstPeriod='2027-01';}return v};
 await page.exposeFunction('command',async body=>{state=advanceHandover(f,state,role,body,now);return view()});
 const upload=async()=>{
 await page.evaluate(data=>{
   const file=document.querySelector('input[type=file]');const dt=new DataTransfer();
   dt.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'test.jpg',{type:'image/jpeg'}));
   file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}));
 },img.toString('base64'));
 await page.waitForSelector('[data-send-slip]:enabled');
 const rect=await page.$eval('canvas',el=>{el.scrollIntoView({block:'center'});return el.getBoundingClientRect().toJSON()});
 await page.mouse.move(rect.x+10,rect.y+10);await page.mouse.down();await page.mouse.move(rect.x+60,rect.y+50);await page.mouse.up();
 };
 // One transaction with a split or just the deposit while first rent is deferred.
 f.required=width===360;
 f.credits=[f.required?{kind:'combined',amount:148000,deposit:100000,rent:48000,key:'txn1'}:
   {kind:'deposit',amount:100000,key:'txn1'}];
 await page.evaluate(v=>window.flow(v),view());
 await page.waitForSelector('[data-move-payment] input[name=reference]');
 assert.equal(await page.$('[data-key=give]'),null);
 await page.type('input[name=reference]','CREDIT123');
 await upload();
 await page.focus('[data-send-slip]');await page.keyboard.press('Enter');
 await page.waitForSelector('[data-send-slip]',{hidden:true});
 assert.equal(state.move.reference,'CREDIT123');
 role='owner';await page.evaluate(v=>window.flow(v),view());
 await page.waitForSelector('[data-confirm-move]');
 assert.equal(await page.$('[data-view-move],[data-move-payment] img'),null);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.click('[data-confirm-move]');
 await page.waitForSelector('[data-key=give]');
 assert.deepEqual(state.matched,['txn1']);
 await page.evaluate(()=>window.flow({...window.current,role:'renter'}));
 await page.waitForSelector('[data-role=renter]');
 state={version:3,fee:f.fee,handed:now};
 await page.evaluate(v=>window.flow(v),view());await page.waitForSelector('[data-slip-form] summary');
 await page.click('[data-slip-form] summary');await page.type('input[name=reference]','DEPOSIT1234');
 await page.$eval('[data-slip-form] input[name=amount]',el=>{el.value='20000';});
 await upload();
 const inputs=()=>page.evaluate(()=>({amount:document.querySelector('[data-slip-form] input[name=amount]').valueAsNumber,
   fileCount:document.querySelector('input[type=file]').files.length,reference:document.querySelector('input[name=reference]').value,redacted:document.querySelector('canvas').getContext('2d').getImageData(40,40,1,1).data[3]===255&&document.querySelector('canvas').getContext('2d').getImageData(40,40,1,1).data[0]<5}));
 const before=await inputs();assert.deepEqual(before,{amount:20000,fileCount:1,reference:'DEPOSIT1234',redacted:true});
 await page.click(width===360?'[data-trial-start]':'[data-trial-decline]');
 await page.waitForSelector(width===360?'[data-trial=active]':'[data-trial=declined]');
 assert.deepEqual(await inputs(),before);
 await page.evaluate(()=>{window.rejectSlip=true;});
 await page.click('[data-send-slip]');await page.waitForSelector('[role=alert]');
 assert.deepEqual(await inputs(),before);
 await page.evaluate(()=>{window.current={...window.current,revision:'updated',fee:{...window.current.fee,unpaid:true}};});
 await page.click('[data-refresh]');await page.waitForSelector('[data-fee] [role=status]');
 summary.afterTrial=await inputs();assert.deepEqual(summary.afterTrial,before);
 await page.click('[data-slip-form] button[type=reset]');
 assert.deepEqual(await inputs(),{amount:f.fee,fileCount:0,reference:'',redacted:false});
 await page.evaluate(v=>{window.current=v;window.rejectReply=true;},view());
 await page.click('[data-refresh]');
 await page.waitForSelector('select[name=reason]:enabled');
 await page.$eval('select[name=reason]',el=>{el.closest('details').open=true;el.form.requestSubmit();});
 const button='[data-case-send=addEvidence]';
 await page.waitForSelector(button+':enabled');
 await page.$eval(button,el=>{el.closest('details').open=true;el.form.elements.note.focus();});
 const reply='First line\nSecond line';
 await page.keyboard.type(reply);
 await page.click(button);await page.waitForSelector('[role=alert]');
 await page.waitForSelector(button+':enabled');
 assert.equal(await page.$eval(button,el=>el.form.elements.note.value),reply);
 await page.evaluate(()=>{window.rejectReply=false;});
 await page.click(button);
 await page.waitForFunction(()=>window.current.fee.dispute?.history.at(-1).kind==='evidence');
 assert.equal(state.dispute.history.at(-1).text,reply);
 const tenant=status=>({handoverEnquiry:'abcf1234-abcd-abcd-abcd-000000000051',agreement:{id:'lease1',propertyid:'lake',rentamount:48000,terms:{currency:'LKR'},status,signature_status:'completed'},property:{name:'Lake house'},rentee:{name:'Example Renter',auth_id:'yes'},canSetBillingSchedule:true,canConfirmFirstRent:true,firstRentBeforeKeys:true,readiness:{checks:{firstRentSatisfied:status==='active',agreementSigned:true,moveInChecklistComplete:true},requiredDeposit:100000,canActivate:false},checklist:{items:[{id:'1',status:'completed',label:'Entry'}]}});
 await page.evaluate(x=>window.tenant(x),tenant('signed'));await page.waitForSelector('[name=received]');
 summary.deposit=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,activation:document.querySelector('aside button').innerText,rent:document.querySelector('[name=received]').closest('form').querySelector('button').innerText,rule:document.querySelector('[data-rent-rule]').innerText}));
 await page.evaluate(x=>window.tenant(x),tenant('active'));await page.waitForSelector('[data-continue-keys]');
 summary.back=await page.$eval('[data-continue-keys]',e=>[e.innerText,e.getAttribute('href'),Math.round(e.getBoundingClientRect().top)]);
 assert.ok(summary.back[2]<400);assert.equal(summary.back[1],'/dashboard/enquiries?handover=abcf1234-abcd-abcd-abcd-000000000051');
 assert.equal(summary.deposit.scrollWidth,width);
 if(lang==='si'){ assert.doesNotMatch(summary.deposit.activation+summary.deposit.rent+summary.back[0],/[a-z]/i);
 }else{assert.equal(summary.deposit.activation,'Activate tenancy');assert.equal(summary.deposit.rent,'Confirm first rent received');}
 const target=summary.back[1].split('=')[1];
 const selected={...view(),title:'Lake house 51',renterName:'Example Renter'};
 await page.evaluate(({target,selected})=>window.home(target,selected,'owner-1'),{target,selected});
 await page.waitForSelector('[data-keys=done]');
 assert.match(await page.$eval('[data-keys] h2',el=>el.innerText),/Lake house 51.*Example Renter/);
 assert.deepEqual(await page.evaluate(()=>window.paths),['/api/owner-enquiries/'+target+'/coordination']);
 await page.click('[data-slip-form] summary');await page.type('input[name=reference]','PRIVATE');
 await page.evaluate(({target,selected})=>window.home(target,selected,'owner-2'),{target,selected});
 await page.waitForFunction(()=>document.querySelector('[name=reference]')?.value==='');
 await page.evaluate(({target,selected})=>window.home(target.slice(0,-1)+'2',{...selected,title:'Lake house 52'},'owner-2'),{target,selected});
 await page.waitForFunction(()=>document.querySelector('[data-keys] h2')?.innerText.includes('Lake house 52'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.evaluate(()=>window.intro());
 await page.waitForSelector('[data-introductions]');
 await page.click('[data-introductions]');
 await page.waitForSelector('[data-intro-action=report]');
 await page.click('details summary');
 await page.type('textarea','Introduction on 31 December');
 await page.click('[data-intro-action=report]');
 await page.waitForSelector('[data-intro-action=reply]');
 assert.deepEqual(await page.evaluate(()=>window.report),{path:'/introductions',
   body:{action:'report',id:'sample',revision:0,data:{text:'Introduction on 31 December'}}});
 assert.equal(await page.$('[data-fee],[data-key],[data-service-rating]'),null);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 // Check each rent option at both widths in both languages. A matched deposit
 // never reduces rent. A later payment belongs to the invoice, not this snapshot.
 for(const paid of [0,48000]){
   const first={...view(),fee:null,actions:[],trial:{status:'active',end:now+45*86400000},
     opening:{deposit:100000,firstRent:paid},firstRentBeforeKeys:paid>0,firstPeriod:'2027-01',
     statement:[{period:'2027-01',total:48000,paid,receipts:0,due:'2027-01-05T00:00:00.000Z',status:'draft'}]};
   await page.evaluate(v=>window.flow(v),first);
   await page.waitForFunction(n=>document.querySelector('[data-opening-statement] dd:last-child')?.innerText===n,{},paid?'Rs. 48,000':'Rs. 0');
   const opening=await page.$eval('[data-opening-statement]',el=>el.innerText);
   assert.match(opening,/100,000/);
   assert.ok(opening.includes(lang==='si'?(paid?'නැවත අය':'එකඟ වූ දිනයේ'):(paid?'Do not collect':'agreed date')));
   const row=await page.$eval('[data-rent-period]',el=>el.innerText);
   assert.ok(row.includes((lang==='si'?'ශේෂය':'Balance')+(paid?' Rs. 0':' Rs. 48,000')));
   assert.equal(row.includes('2027-01-05'),!paid);
   if(!paid){assert.ok(row.includes(lang==='si'?'කෙටුම්පතේ ගෙවිය යුතු දිනය':'Draft due date'));}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.evaluate(()=>window.intro());
   await page.waitForSelector('[data-introductions]');
 }
 // Resume after a partial payment and change a non-binding preference by keyboard.
 state={version:6,handed:now,started:now};
 const rates=ownerPlanRates({NODE_ENV:'test',LK_OWNER_PLAN_REVIEW_ENABLED:'true'});
 f.planPreview=previewTerms(rates,width===360?0:1,now+45*86400000);
 rentRows=[{id:'bill-1',period:'2027-01',total:48000,paid:18000,receipts:1,due:'2027-01-05T00:00:00.000Z',status:'pending'}];
 const activeView={...view(),opening:{deposit:100000,firstRent:0},firstRentBeforeKeys:false};
 await page.evaluate(v=>window.flow(v),activeView);
 await page.waitForSelector('[data-interest]');
 assert.match(await page.$eval('[data-statement]',el=>el.innerText),/30,000/);
 assert.equal(await page.$eval('[data-rent-period] a',el=>el.getAttribute('href')),'/dashboard/invoices/bill-1');
 assert.ok((await page.$eval('[data-rent-period]',el=>el.innerText)).includes(lang==='si'?'කුලී නිවැසියා':'renter pays'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await page.$eval('input[name=period]',el=>el.value),'2027-02');
 const screen=process.env.OWNER_TRIAL_SCREEN_DIR;
 if(screen){await page.screenshot({path:screen+'/'+lang+'-'+width+'.png',fullPage:true});}
 await page.focus('[data-interest]');await page.keyboard.press('Enter');
 await page.waitForSelector('[data-trial-choice=interest]');
 assert.equal(state.trialChoice.value,'interest');
 const preview='[data-owner-preview=review]';
 await page.waitForSelector(preview);
 const copy=await page.$eval(preview,el=>el.innerText);
 assert.ok(copy.includes('Lake house')&&copy.includes(lang==='si'?'මුදල් අය වන්නේ නැහැ':'won’t start a subscription'));
 assert.ok(copy.includes(lang==='si'?'අවලංගු':'Cancel before'));
 assert.deepEqual(await page.$$eval(preview+' dd',els=>els.map(e=>e.innerText)),width===360?['1','Rs. 0','Rs. 750']:['2','Rs. 0','Rs. 900']);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(screen){await (await page.$('[data-trial-choice]')).screenshot({path:screen+'/plan-'+lang+'-'+width+'.png'});}
 assert.ok(await page.$('[data-confirm-preview]:disabled'));
 await page.focus(preview+' input');await page.keyboard.press('Space');
 await page.waitForSelector('[data-confirm-preview]:enabled');
 await page.focus('[data-confirm-preview]');await page.keyboard.press('Enter');
 await page.waitForSelector('[data-owner-preview=saved]');
 assert.equal(state.trialChoice.selection.monthly,f.planPreview.monthly);
 assert.ok((await page.$eval('[data-owner-preview=saved]',el=>el.innerText)).includes(lang==='si'?'ගෙවීම වෙනම':'confirm payment separately'));
 assert.equal(await page.$('[data-confirm-preview]'),null);
 await page.focus('[data-records-only]');await page.keyboard.press('Enter');
 await page.waitForSelector('[data-trial-choice=records]');
 assert.equal(state.trialChoice.value,'records');
 assert.equal(state.trialChoice.selection,undefined);
 assert.equal(await page.$('[data-owner-preview]'),null);
 assert.equal(state.started,now);
 await page.evaluate(()=>window.intro());await page.waitForSelector('[data-introductions]');
 await page.evaluate(v=>window.flow(v),{...activeView,trial:{status:'ended'},records:rentRows,statement:undefined,actions:[]});
 await page.waitForSelector('[data-statement=history]');
 assert.ok(await page.$('[data-statement-csv]'));
 assert.equal(await page.$('[data-make-draft],[data-interest],[data-records-only]'),null);
 await page.close();
}}
}finally{await b.close();}
assert.deepEqual(errors,[]);
});
