// Existing DocumentService + real browser DOM, with disposable data/storage only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import { createServer, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer';
import { PDFDocument, decodePDFRawStream } from 'pdf-lib';
const output='r5-browser-proof';
const model={agreement:{id:'fixture',status:'signed',signature_status:'completed',propertyid:'property'},rentee:{name:'Demo renter'},property:{name:'Demo home'},readiness:{requiredDeposit:125000,securityDepositReceived:125000,checks:{tenantAssigned:true,propertyAssigned:true,accountAccepted:true,membershipActive:true,agreementSigned:true,securityDepositSatisfied:true,moveInChecklistComplete:false},canActivate:false,blockingReasons:['Move-in checklist is not complete.']},checklist:{id:'empty',status:'completed',items:[]},deposit:{confirmationAdvance:0,transactions:[{id:'test',transaction_type:'security_deposit',amount:125000,status:'received',payment_method:'SIMULATED TEST',payment_reference:'SIMULATED-R5-01',received_at:'2026-11-05',notes:'Demo test only; no funds received.'}]}};
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route} from 'react-router-dom';import {PDFPage} from 'pdf-lib';import {generateAndAttachAgreementDocument} from '/src/services/agreementWorkflowService.js';import Onboarding from '/src/pages/TenancyOnboarding.jsx';import Exit from '/src/pages/TenancyExit.jsx';import AgreementDocument from '/src/components/agreements/AgreementDocument.jsx';import {recoverEviaAuditTrail} from '/src/services/eviaSignService.js';import '/src/index.css';
window._env_={...window._env_,VITE_API_ENDPOINT:window.location.origin};
window.draws=[];const original=PDFPage.prototype.drawText;PDFPage.prototype.drawText=function(text,options){window.draws.push({page:this.ref.toString(),text,x:options.x,y:options.y});return original.call(this,text,options);};
const placement=new URLSearchParams(location.search).has('placement');
const terms=Array.from({length:placement ? 78 : 65},(_,i)=>'<p>Clause '+(i+1)+': This representative demo agreement reserves the home for the stated term. The parties retain their contract and deposit records. No signature or payment is represented by this fixture.</p>').join('');
const signatureSection=placement ? '<p>For Landlord:</p><p>For Tenant:</p>' : new URLSearchParams(location.search).has('customSignatureLabels')
  ? '<p><strong>signature on behalf of Landloard:</strong></p><p>signature on behalf of <b>Rentee:</b></p>'
  : '<h2>TENANT SIGNATURE</h2><p>For Tenant: ____________________________</p><h2>LANDLORD SIGNATURE</h2><p>For Landlord: ____________________________</p><p>Closing text: each party keeps a copy of this agreement.</p>';
window.fixtureTemplate='<h1>Representative rental agreement</h1><p>Monthly rent: ₹25,000</p><table><tr><td>Deposit (&#x20b9;)</td></tr></table>'+terms+signatureSection;
const agreement={id:'00000000-0000-4000-8000-000000000001',templateid:'sample'};
if(new URLSearchParams(location.search).has('details')){
  agreement.terms={currency:'BND',monthlyRent:'20000',depositAmount:'40123.01',startDate:'2026-12-16',endDate:'2027-12-16'};
  const longText=Array.from({length:140},(_,i)=>'<p>Clause '+(i+1)+' remains in the same table cell with all its text.</p>').join('');
  window.fixtureTemplate='<h2>Agreed particulars</h2><table><tr><th>Item</th><th>Agreed details</th></tr>'+
    '<tr><td>Rental period</td><td>{{rentalPeriod}}, inclusive</td></tr>'+
    '<tr><td>Monthly rent</td><td>{{monthlyRent}}, in words {{monthlyRentInWords}}</td></tr>'+
    '<tr><td>Refundable security deposit</td><td>{{depositAmount}}, in words {{depositAmountInWords}}</td></tr>'+
    '<tr><td>Reference</td><td>'+('Z'.repeat(300))+'</td></tr>'+
    '<tr><td>Terms</td><td>'+longText+'</td></tr></table><p>For Landlord:</p><p>For Tenant:</p>';
}
const documentText=[];
window.proof=generateAndAttachAgreementDocument({agreement,finalStatus:'review',onDocumentText:text=>documentText.push(text)}).then(saved=>({draws:window.draws,pdf:window.fixturePdf,html:saved.processedcontent,documentText,template:window.fixtureTemplate}));
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/dashboard/agreements/:id/onboarding" element={<Onboarding/>}/><Route path="/dashboard/agreements/:id/exit" element={<Exit/>}/><Route path="/audit-recovery" element={<AgreementDocument title="Signing audit" documentUrl="/storage/documents/tenants/11111111-1111-4111-8111-111111111111/agreements/22222222-2222-4222-8222-222222222222/signed/audit_trail.pdf" onRecover={()=>recoverEviaAuditTrail("22222222-2222-4222-8222-222222222222")} onClose={()=>{window.auditClosed=true;}}/>}/></Routes></BrowserRouter>);`;
const modules={
  agreementService:`
    let record;
    export const getTemplate=async()=>({content:window.fixtureTemplate});
    export const updateAgreementData=async(id,changes)=>(record={id,...changes});
    export const fetchAgreement=async()=>record;
    export const fetchProperty=async()=>null, fetchPropertyUnit=async()=>null, saveAgreement=async()=>null;`,
  appUserService:`export const fetchAppUser=async()=>null;`,
  mssqlApiClient:`export const isMssqlApiEnabled=()=>false;export const requestMssqlApi=()=>{throw Error('Unexpected SQL request')};`,
  eviaSignServiceLegacy:`export {};`,
  requestContext:`export const buildRequestContextHeaders=(headers={})=>({...headers,Authorization:'Bearer fixture-quixo-session','x-tenant-id':'fixture-tenant'});`,
  platformClient:`const model=${JSON.stringify(model)};let schedule={};
    const timing=new URLSearchParams(location.search).get('timing');
    if (timing) {
      model.firstRentBeforeKeys=timing==='before';
      model.agreement.rentamount=125000;
      model.canConfirmFirstRent=model.firstRentBeforeKeys;
      if (model.canConfirmFirstRent) {model.readiness.checks.firstRentSatisfied=false;}
    }
    if(timing==='split'){
      document.documentElement.lang=new URLSearchParams(location.search).get('lang')||'en';
      model.agreement.rentamount=48000;
      model.firstRentBeforeKeys=true;
      model.readiness.checks.firstRentSatisfied=true;
      model.firstRentReview={period:'2027-01',first:24774.19,next:'2027-02',balance:23225.81,
        version:'current-decision',canSplit:true,approved:false};
    }
    export const approveFirstRentSplit=async(id,version)=>{
      if(id!=='fixture'||version!==model.firstRentReview.version){throw Error('Wrong allocation');}
      window.allocations=(window.allocations||0)+1;
      model.firstRentReview={...model.firstRentReview,approved:true};
    };
    export const confirmFirstRent=async(id,confirmation)=>{
      if (!model.canConfirmFirstRent || id!=='fixture') {throw Error('Unexpected confirmation');}
      window.confirmation=confirmation;
      model.readiness.checks.firstRentSatisfied=true;
    };
    export const updateOwnerBillingSchedule=async(id,billingDay,paymentDueDay)=>{schedule={billingDay,paymentDueDay};return {data:schedule}};export const platform={from:()=>({select:()=>({eq:()=>({single:async()=>({data:{property:{name:'Demo home'},rentee:{name:'Demo renter'},terms:{monthlyRent:125000,depositAmount:125000}}})})})})};export const getTenancyOnboarding=async()=>{const currency=new URLSearchParams(location.search).get('currency')||'LKR';const owner=new URLSearchParams(location.search).has('owner');return {data:{...model,canSetBillingSchedule:owner,billingSchedule:schedule,agreement:{...model.agreement,status:owner?'active':model.agreement.status,terms:currency==='missing'?{}:currency==='malformed'?'{broken':JSON.stringify({currency})}}};};export const initializeMoveInChecklist=async()=>({error:{message:'Add required items to the property checklist.'}});export const activateTenancy=async()=>{throw Error('Must stay blocked')};export const recordManualAgreementSignature=async()=>{throw Error('No signatures')};export const recordTenancyDeposit=async()=>{throw Error('No funds')};export const updateMoveInChecklistItem=async()=>{throw Error('No inspection')};`,
  fileService:`export const STORAGE_BUCKETS={FILES:'files'};export const BUCKET_FOLDERS={files:{AGREEMENTS:'agreements'}};`,
  storageApiService:`export const uploadTenantFile=async({file,path})=>{window.fixturePdf=btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));return {path,url:'fixture.pdf'};};export const buildStorageUrl=()=>'';export const downloadTenantFile=()=>{};export const listTenantFiles=()=>{};`,
  tenancyExitService:`const noWrite=async()=>{throw Error('Read-only fixture')};export const addTenancySettlementItem=noWrite,approveTenancySettlement=noWrite,closeTenancy=noWrite,completeMoveOutInspection=noWrite,createRenewalDraft=noWrite,createTenancyNotice=noWrite,initializeMoveOutInspection=noWrite,reviewTenancySettlementItem=noWrite,settleTenancy=noWrite,updateMoveOutInspectionItem=noWrite;export const getTenancyExit=async()=>{const currency=new URLSearchParams(location.search).get('currency')||'LKR';return {data:{agreement:{id:'fixture',status:'closed',terms:currency==='missing'?{}:currency==='malformed'?'{broken':{currency}},notices:[],inspection:{status:'completed',items:[]},settlement:{status:'settled',deposit_received:125000,approved_deductions:1000,outstanding_invoices:2500,refund_amount:121500,amount_due:0,items:[{id:'deduction',description:'Synthetic deduction',item_type:'damage',amount:1000,status:'approved'}]}}};};`,
  invitationService:`export const resendInvitation=async()=>{throw Error('No invitations')};`
};
const plugin={name:'r5-fixtures',enforce:'pre',resolveId(source,importer){if(source==='virtual:r5'){return '\0r5.jsx';}if(source.startsWith('\0')){return source;}if(!importer?.includes('/src/')){return;}const key=source.split('/').at(-1).replace(/\.js$/,'');if(['agreementService','appUserService','mssqlApiClient'].includes(key)&&!importer.endsWith('/agreementWorkflowService.js')){return;}if(modules[key]){return '\0r5-'+key;}},async load(id){if(id==='\0r5.jsx'){return transformWithEsbuild(entry,'r5.jsx',{loader:'jsx',jsx:'automatic'});}if(id.startsWith('\0r5-')){return modules[id.slice(4)];}}};
let vite,server,browser;
try {
  await fs.mkdir(output,{recursive:true});
  vite=await createServer({configFile:false,plugins:[plugin,react()],server:{middlewareMode:true},appType:'custom'});
  const app=express();app.use(vite.middlewares);app.use(async(req,res)=>res.type('html').send(await vite.transformIndexHtml(req.originalUrl,'<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module">import "virtual:r5";</script></body></html>')));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const origin=`http://127.0.0.1:${server.address().port}`;
  browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});const page=await browser.newPage();
  let auditRecovered=false,auditAttempts=0,auditPdf;
  const auditRequests=[];
  await page.setRequestInterception(true);
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.origin===origin && url.pathname==='/api/evia/agreements/22222222-2222-4222-8222-222222222222/audit-trail') {
      const body=JSON.parse(r.postData());
      auditRequests.push({body,headers:r.headers()});
      assert.equal(r.headers().authorization,'Bearer fixture-quixo-session');
      assert.equal(r.headers()['x-tenant-id'],'fixture-tenant');
      if(body.localOnly===true) {return r.respond({status:404,headers:{'Cache-Control':'no-store'},contentType:'application/json',body:JSON.stringify({code:'EVIA_AUDIT_LOCAL_MISSING'})});}
      assert.deepEqual(body,{},'customer requests cannot supply provider credentials');
      if(auditAttempts++===0) {return r.respond({status:503,contentType:'application/json',body:JSON.stringify({code:'EVIA_API_KEY_EXCHANGE_FAILED',error:'fixture provider unavailable'})});}
      auditRecovered=true;
      return r.respond({status:200,contentType:'application/json',body:JSON.stringify({auditTrailUrl:'/storage/documents/tenants/11111111-1111-4111-8111-111111111111/agreements/22222222-2222-4222-8222-222222222222/signed/audit_trail.pdf'})});
    }
    if(url.origin===origin && url.pathname==='/storage/documents/tenants/11111111-1111-4111-8111-111111111111/agreements/22222222-2222-4222-8222-222222222222/signed/audit_trail.pdf') {
      assert.equal(r.headers().authorization,'Bearer fixture-quixo-session');
      return r.respond(auditRecovered?{status:200,headers:{'Cache-Control':'no-store'},contentType:'application/pdf',body:auditPdf}:{status:404,headers:{'Cache-Control':'no-store'},contentType:'application/json',body:'{}'});
    }
    return r.url().startsWith(origin)||r.url().startsWith('data:')||r.url().startsWith('blob:')?r.continue():r.abort();
  });
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${origin}/dashboard/agreements/fixture/onboarding`,{waitUntil:'networkidle0'});
  const ownerPage = await browser.newPage();
  await ownerPage.goto(`${origin}/dashboard/agreements/fixture/onboarding?owner`);
  const invoiceDay = 'input[name="billingDay"]';
  const dueDay = 'input[name="paymentDueDay"]';
  await ownerPage.waitForSelector(invoiceDay);
  for (const field of [invoiceDay, dueDay]) {
    assert.equal(await ownerPage.$eval(field, input => input.value), '');
  }
  await ownerPage.type(invoiceDay, '9');
  assert.equal(await ownerPage.$eval(dueDay, input => input.form.checkValidity()), false);
  await ownerPage.type(dueDay, '22');
  await ownerPage.$eval(dueDay, input => input.form.requestSubmit());
  await ownerPage.waitForFunction(() => document.body.innerText.includes('Changes apply to future invoice drafts.'));
  assert.equal(await ownerPage.$eval(dueDay, input => input.value), '22');
  await ownerPage.close();
  for(const [width,lang] of [[390,'si'],[1440,'en']]){
    const check=await browser.newPage();
    check.on('pageerror',e=>errors.push(e.message));
    await check.setViewport({width,height:900});
    await check.goto(origin+'/dashboard/agreements/fixture/onboarding?owner&timing=split&lang='+lang);
    const panel='[data-rent-allocation]';
    await check.waitForSelector(panel,{visible:true});
    const copy=await check.$eval(panel,e=>e.innerText);
    assert.match(copy,lang==='si'?/ජනවාරි/:/January/);
    assert.match(copy,lang==='si'?/පෙබරවාරි/:/February/);
    assert.match(copy,/24,774\.19/);
    assert.match(copy,/23,225\.81/);
    assert.equal(await check.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await check.click(panel+' button');
    assert.equal(await check.evaluate(()=>window.allocations),undefined);
    await check.click(panel+' input');
    await check.click(panel+' button');
    await check.waitForSelector(panel+' [role=status]');
    assert.equal(await check.evaluate(()=>window.allocations),1);
    assert.equal(await check.$(panel+' button'),null);
    await check.close();
    console.log('FIRST_RENT_ALLOCATION_BROWSER=PASS',lang,width);
  }
  for (const [timing,width] of [['later',390],['before',390],['before',1440],['later',1440]]) {
    const check=await browser.newPage();
    check.on('pageerror',e=>errors.push(e.message));
    await check.setViewport({width,height:850});
    await check.goto(origin+'/dashboard/agreements/fixture/onboarding?timing='+timing);
    await check.waitForSelector('[data-rent-rule]');
    const ref='input[name="reference"]';
    assert.equal(await check.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(timing==='before') {
      assert.match(await check.$eval('[data-rent-rule]',el=>el.textContent),/must be received/);
      await check.type('input[name="amount"]','125000');
      const reference=width===390?'SIMULATED-R5-01':'TEST-123';
      await check.type(ref,reference);
      assert.equal(await check.$eval(ref,input=>input.form.checkValidity()),false);
      await check.click('input[name="received"]');
      if (width===390) {
        assert.equal(await check.$eval(ref,input=>input.form.checkValidity()),false);
        await check.type('input[name="combinedTotal"]','250000');
      } else {assert.equal(await check.$('input[name="combinedTotal"]'),null);}
      await check.$eval(ref,input=>input.form.requestSubmit());
      await check.waitForFunction(()=>window.confirmation && document.querySelector('[data-rent-rule]') && !document.querySelector('input[name="reference"]'));
      assert.deepEqual(await check.evaluate(()=>window.confirmation),{amount:'125000',reference,received:true,
        ...(width===390?{combinedTotal:'250000'}:{})});
    } else {
      assert.match(await check.$eval('[data-rent-rule]',el=>el.textContent),/due on the agreed date/);
      assert.equal(await check.$(ref),null);
      assert.equal(await check.evaluate(()=>document.body.innerText.includes('First rent received')),false);
    }
    console.log('FIRST_RENT_ONBOARDING_BROWSER=PASS',timing,width);
    await check.close();
  }
  const assertAgreementLayout = (result) => {
    const pages=[...new Set(result.draws.map(d=>d.page))];assert.ok(pages.length>=4,'representative multipage contract');
    for(const [i,p] of pages.entries()) {
      const footers=result.draws.filter(d=>d.page===p&&d.y===30);
      assert.deepEqual(footers.map(d=>d.text),[`Page ${i+1} of ${pages.length}`],'exactly one correctly numbered footer on every page');
    }
    const lines=new Map();for(const draw of result.draws){const key=`${draw.page}|${draw.y}`;lines.set(key,(lines.get(key)||'')+draw.text);}
    assert.ok([...lines.values()].some(text => text.includes('Monthly rent: INR 25,000')), 'PDF preserves rupee currency and rent amount');
    assert.ok([...lines.values()].some(text => text.includes('Deposit (INR)')), 'PDF handles an encoded currency sign in a table');
    for(const marker of ['For Tenant:','For Landlord:']) {
      assert.equal(result.html.split(marker).length-1,1,'owner workflow persists each signing marker once');
      const matches=[...lines].filter(([,text])=>text.includes(marker));assert.equal(matches.length,1);
      const [p,yValue]=matches[0][0].split('|'),y=Number(yValue);
      assert.ok(y>=150,'signature region kept above footer');
      const below=result.draws.filter(d=>d.page===p&&d.y<y&&d.y>30);
      assert.ok(below.every(d=>y-d.y>=100),'signature has clear space before following heading or closing text');
    }
  };
  const result=await page.evaluate(()=>window.proof);
  assert.ok(result?.pdf,'actual renderer produced PDF');
  assertAgreementLayout(result);
  // Joining fragments at the same y coordinate can conceal an unsearchable
  // label. Check the actual PDF operators for the two stand-alone labels.
  const placementPage = await browser.newPage();
  await placementPage.goto(origin + '/dashboard/agreements/fixture/onboarding?placement');
  const placement = await placementPage.evaluate(() => window.proof);
  await placementPage.close();
  const doc = await PDFDocument.load(Buffer.from(placement.pdf, 'base64'));
  assert.equal(doc.getPageCount(), 8);
  const operands = doc.getPages().map(p => p.node.Contents().asArray().flatMap(ref => {
    const stream = Buffer.from(decodePDFRawStream(doc.context.lookup(ref)).decode()).toString('latin1');
    return [...stream.matchAll(/<([0-9a-f]+)> Tj/gi)].map(m => Buffer.from(m[1], 'hex').toString('latin1'));
  }));
  for (const label of ['For Landlord:', 'For Tenant:']) {
    assert.deepEqual(operands.flat().filter(text => text.includes(label)), [label]);
    assert.ok(operands[7].includes(label), 'complete label on the last page');
    assert.equal(placement.documentText.filter(text => text.includes(label)).length, 1);
  }
  const customPage=await browser.newPage();
  await customPage.goto(`${origin}/dashboard/agreements/fixture/onboarding?customSignatureLabels`);
  const custom=await customPage.evaluate(()=>window.proof);
  assert.ok(custom?.pdf,'custom template produced PDF');
  assert.equal(custom.html, custom.template, 'the prepared agreement keeps the authored section unchanged');
  const renderedLines = new Map();
  for (const draw of custom.draws) {
    const key = `${draw.page}|${draw.y}`;
    renderedLines.set(key, (renderedLines.get(key) || '') + draw.text);
  }
  for (const label of ['signature on behalf of Landloard:', 'signature on behalf of Rentee:']) {
    assert.ok(custom.documentText.includes(label), 'review can check the exact custom text across formatting');
    assert.equal([...renderedLines.values()].filter(line => line.includes(label)).length, 1);
  }
  for (const label of ['For Landlord:', 'For Tenant:']) {
    assert.ok(!custom.documentText.some(text => text.includes(label)));
    assert.ok(![...renderedLines.values()].some(line => line.includes(label)), 'no automatic signature line in the PDF');
  }
  await customPage.close();
  const detailsPage = await browser.newPage();
  await detailsPage.goto(origin + '/dashboard/agreements/fixture/onboarding?details');
  const details = await detailsPage.evaluate(() => window.proof);
  await detailsPage.close();
  const text = details.documentText.join(' ');
  assert.match(text, /12 months, from December 16, 2026 through December 16, 2027, inclusive/);
  assert.match(text, /BND 20,000.00, in words Twenty thousand Brunei dollars/);
  assert.match(text, /BND 40,123.01, in words Forty thousand one hundred twenty-three Brunei dollars and one cent/);
  assert.equal(text.match(/Z/g)?.length, 300);
  assert.equal(text.match(/remains in the same table cell with all its text[.]/g)?.length, 140);
  assert.ok(details.documentText.filter(line => line === 'Agreed details').length >= 3);
  assert.ok(details.draws.every(draw => draw.y >= 50 || draw.y === 30));
  assert.ok(!text.includes('...'));
  await fs.writeFile(output + '/contract-table.pdf',Buffer.from(details.pdf,'base64'));
  console.log('AGREEMENT_TABLE_PDF=PASS amount_words calendar_dates multipage_cell complete_text');
  await fs.writeFile(`${output}/representative-contract.pdf`,Buffer.from(result.pdf,'base64'));
  await fs.writeFile(`${output}/layout-geometry.json`,JSON.stringify(result.draws,null,2));
  for(const width of [1440,390]) {
    await page.setViewport({width,height:1000});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const body=await page.evaluate(()=>document.body.innerText);
    assert.match(body,/empty checklist cannot complete move-in/);assert.match(body,/SIMULATED-R5-01/);assert.doesNotMatch(body,/empty checklist is complete/);
    const activate=await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Activate tenancy'))?.disabled);assert.equal(activate,true);
    await page.screenshot({path:`${output}/onboarding-${width}.png`,fullPage:true});
  }
  for(const currency of ['LKR','BND','missing','malformed']) {
    for(const route of ['onboarding','exit']) {
      for(const width of [1440,390]) {
        await page.setViewport({width,height:1000});
        await page.goto(`${origin}/dashboard/agreements/fixture/${route}?currency=${currency}`,{waitUntil:'networkidle0'});
        await page.waitForSelector('h1');
        const body=await page.evaluate(()=>document.body.innerText);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${route} ${currency} ${width} has no overflow`);
        if(['missing','malformed'].includes(currency)) {
          assert.match(body,/Currency is not recorded in this agreement/);
          assert.doesNotMatch(body,/LKR|BND|Rs\./);
        } else {
          assert.match(body,new RegExp(`Agreement currency: ${currency}`));
          assert.match(body,new RegExp(`${currency}\\s125,000\\.00`));
          assert.doesNotMatch(body,new RegExp(currency==='BND'?'LKR|Rs\\.':'BND'));
          if(route==='exit'){assert.match(body,new RegExp(`${currency}\\s121,500\\.00`));}
        }
        await page.reload({waitUntil:'networkidle0'});
        assert.match(await page.evaluate(()=>document.body.innerText),currency==='missing'||currency==='malformed'?/Currency is not recorded/:new RegExp(`Agreement currency: ${currency}`),'currency survives refresh');
        if(currency==='BND'||currency==='missing'){await page.screenshot({path:`${output}/${route}-${currency}-${width}.png`,fullPage:true});}
      }
    }
  }
  auditPdf=Buffer.from(result.pdf,'base64');
  for(const width of [1440,390]) {
    auditRecovered=false;auditAttempts=0;auditRequests.length=0;
    await page.setViewport({width,height:1000});
    await page.goto(`${origin}/audit-recovery`,{waitUntil:'domcontentloaded'});
    await page.screenshot({path:`${output}/audit-service-initial-${width}.png`,fullPage:true});
    await page.waitForFunction(()=>document.body.innerText.includes('Signing audit PDF not found'));
    const clickRecover=async()=>{
      const buttons=await page.$$('button');
      for(const button of buttons) {
        if((await button.evaluate(el=>el.textContent)).includes('Recover existing audit')) {await button.click();return;}
      }
      throw Error('Audit recovery action missing');
    };
    await clickRecover();
    await page.waitForFunction(()=>document.body.innerText.includes('try again later or contact support'));
    const body=await page.evaluate(()=>document.body.innerText);
    assert.doesNotMatch(body,/Connect to Evia|Sign in to Evia|Authenticate with Evia/);
    assert.equal(await page.evaluate(()=>Boolean(localStorage.getItem('eviaSignAuth'))),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.equal(auditRequests.length,2,'local-only lookup followed by one service-owned request');
    await page.screenshot({path:`${output}/audit-service-error-${width}.png`,fullPage:true});
    await clickRecover();
    await page.waitForSelector('iframe[src^="blob:"]');
    await page.waitForFunction(()=>!document.body.innerText.includes('Loading document...'));
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('a')].some(el=>el.textContent.includes('Download'))),true);
    assert.equal(auditRequests.length,4,'retry remains scoped to the same audit without provider login');
    await page.screenshot({path:`${output}/audit-service-recovered-${width}.png`,fullPage:true});
  }
  console.log('R5_SERVICE_AUDIT_BROWSER=PASS customer-session-only error retry recovery desktop mobile no-provider-login');
  console.log('R5_CURRENCY_BROWSER=PASS stored_terms LK BN missing malformed onboarding settlement desktop mobile refresh');
  assert.deepEqual(errors,[]);console.log('R5_LAYOUT_BROWSER=PASS real_renderer signature_clearance every_page_number desktop mobile empty_denial ledger_readback');
} finally {await browser?.close();await vite?.close();await new Promise(r=>server?server.close(r):r());}
