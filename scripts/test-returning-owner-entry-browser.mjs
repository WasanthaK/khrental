// Actual AuthProvider, Login, route guards and owner entry. Destination pages
// and API responses are synthetic; no external account, email or tenant write.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import {createServer,transformWithEsbuild} from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer';
import {selectionKey} from '../src/utils/brokerSelection.js';
import {normalizePropertyRentalValues} from '../src/utils/listingCategories.js';

const tenantId='11111111-1111-4111-8111-111111111111';
const cases=[
  {email:'owner-a@example.test',role:'admin',member:'admin',path:'/dashboard/properties'},
  {email:'owner-b@example.test',role:'authenticated',member:'admin',path:'/dashboard/properties'},
  {email:'staff@example.test',role:'authenticated',member:'staff',path:'/dashboard/properties'},
  {email:'tenant@example.test',role:'authenticated',member:'rentee',path:'/rentee'},
  {email:'new-owner@example.test',role:'authenticated',member:null,path:'/owner-start?country=BN'},
  {email:'seeker@example.test',role:'authenticated',member:null,path:'/seeker'}
].map((x,i)=>({...x,id:`22222222-2222-4222-8222-${String(i+1).padStart(12,'0')}`,profileId:`33333333-3333-4333-8333-${String(i+1).padStart(12,'0')}`}));
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';
  import {AuthProvider} from '/src/hooks/useAuth.jsx';import AppRouter from '/src/routes.jsx';import '/src/index.css';
  createRoot(document.getElementById('root')).render(<React.StrictMode><AuthProvider><AppRouter/></AuthProvider></React.StrictMode>);`;
const plugin={name:'returning-owner-proof',enforce:'pre',resolveId(source,importer){
  if(source.startsWith('\0returning-')){return source;}
  if(!importer?.includes('/src/')){return;}
  if(/\/(?:hooks\/useAuth\.jsx|pages\/Login\.jsx|pages\/OwnerSetup\.jsx|components\/auth\/VerifiedSeekerBoundary\.jsx)$/.test(importer)&&/\/services\/platformClient(?:\.js)?$/.test(source)){return new URL('../src/services/platformClientCore.js',import.meta.url).pathname;}
  if(importer.endsWith('/routes.jsx')&&/\/components\/layouts\//.test(source)){return '\0returning-layout.jsx';}
  if(importer.endsWith('/routes.jsx')&&/\/pages\/(?:PropertyList|Dashboard|ManagementSubscription|rentee\/RenteePortal)$/.test(source)){return '\0returning-destination.jsx';}
},async load(id){
  if(id==='\0returning-entry.jsx'){return transformWithEsbuild(entry,'returning-entry.jsx',{loader:'jsx',jsx:'automatic'});}
  if(id==='\0returning-layout.jsx'){return `import React from 'react';import {Outlet} from 'react-router-dom';export default ()=>React.createElement(Outlet);`;}
  if(id==='\0returning-destination.jsx'){return `import React from 'react';export default ()=>React.createElement('h1',null,'Synthetic destination '+location.pathname);`;}
}};
let vite,server,browser,seekerChecks=0,ownerWrites=0;
const propertyWrites=[];
let preparationRequired=false;
const prepared=new Map(),preparationRequests=[];
let contextUnavailable=false,progressSaves=0;
const byToken=req=>cases.find(x=>'fixture-'+x.id===String(req.get('authorization')||'').replace(/^Bearer /,''));
const progressById=new Map(cases.filter(x=>x.email==='new-owner@example.test').map(x=>[x.id,{name:'',country:'BN',requestId:'44444444-4444-4444-8444-444444444444'}]));
const context=x=>{
  const membership=x?.member?{tenant_id:tenantId,role:x.member,status:'active',permission_bundle:'read_only',tenant:{id:tenantId,name:'Example Rentals'}}:null;
  return {ownerOnboarding:progressById.has(x?.id)?{...progressById.get(x.id),step:'workspace'}:null,tenantId:membership?tenantId:null,membership,memberships:membership?[membership]:[],tenant:membership?.tenant||null,resolution:membership?'single-membership':'none'};
};
try{
  vite=await createServer({configFile:false,plugins:[plugin,react()],server:{middlewareMode:true},appType:'custom'});
  const app=express();app.use(express.json());
  app.get('/api/mssql/health',(_req,res)=>res.json({ok:true,connection:'ready'}));
  app.post('/api/platform/auth/sign-in',async(req,res)=>{
    // Let React commit the pending state before returning an actual HTTP error.
    await new Promise(resolve=>setTimeout(resolve,150));
    if(req.body.password==='RejectedFixturePassword8!'){return res.status(401).json({error:'Invalid login credentials'});}
    if(req.body.password==='UnavailableFixturePassword8!'){return res.status(503).json({error:'Sign-in is temporarily unavailable. Please try again.'});}
    const x=cases.find(x=>x.email===req.body.email);assert.ok(x);assert.equal(req.body.password,'SyntheticPassword8!');
    const user={id:x.id,email:x.email,role:x.role,user_metadata:{user_type:'seeker'}};
    res.json({data:{user,session:{access_token:'fixture-'+x.id,user}}});
  });
  app.get('/api/platform/auth/context',(req,res)=>contextUnavailable?res.status(503).json({error:'Controlled workspace lookup unavailable'}):res.json({data:context(byToken(req))}));
  app.get('/api/mssql/me',(req,res)=>{
    const x=cases.find(x=>x.id===req.get('x-auth-id'));assert.ok(x);
    res.json({data:{id:x.profileId,role:x.role,user_type:'seeker',name:'Example customer'}});
  });
  app.get('/api/platform/auth/seeker-context',(req,res)=>{
    const x=byToken(req);
    if(req.query.purpose==='rental'){return res.json({data:{verified:true,eligible:true,userType:'rental',tenantId:null}});}
    seekerChecks++;
    if(x?.member){return res.status(403).json({error:'Fixture denies business accounts in seeker API'});}
    res.json({data:{verified:true,eligible:true,userType:'seeker',tenantId:null}});
  });
  app.post('/api/management-billing/stock/prepare',(req,res)=>{
    assert.ok(byToken(req));assert.equal(req.get('x-tenant-id'),tenantId);
    const record=req.body.records[0];preparationRequests.push(record);
    if(!prepared.has(record.payload.id)){
      prepared.set(record.payload.id,record);
      return res.status(503).json({error:'Preparation response was lost. Retry to confirm.',code:'FIXTURE_RESPONSE_LOST'});
    }
    assert.deepEqual(record,prepared.get(record.payload.id),'Retry must retain exact identity and metadata');
    res.json({data:{prepared:[record.payload.id],status:'pending'}});
  });
  app.post('/api/platform/query',(req,res)=>{
    if(req.body.action==='select'){return res.json({data:req.body.table==='properties'?[{...propertyWrites.at(-1),id:'55555555-5555-4555-8555-555555555555'}]:[]});}
    if(preparationRequired&&['properties','property_units'].includes(req.body.table)&&req.body.action==='insert'){return res.status(409).json({error:'Review subscription before management.',code:'BILLING_STOCK_PREPARATION_REQUIRED'});}
    if(req.body.table!=='properties'||!['insert','update'].includes(req.body.action)){return res.sendStatus(400);}
    const payload=req.body.payload;
    assert.ok(['residential','retail','office'].includes(payload.rentalvalues.listingCategory));
    assert.equal(Object.hasOwn(payload.rentalvalues,'listingcategory'),false,'Shared client preserves JSON key case');
    const rentalvalues=normalizePropertyRentalValues(payload.rentalvalues,{requireCategory:true});
    propertyWrites.push({...payload,rentalvalues});
    res.json({data:[{...payload,id:'55555555-5555-4555-8555-555555555555',rentalvalues}]});
  });
  app.get('/api/properties/:id/fixed-utilities',(_req,res)=>res.json({data:{configs:[]}}));
  app.put('/api/properties/:id/fixed-utilities',(_req,res)=>res.json({data:{configs:[]}}));
  app.post('/api/platform/owner-setup/progress',(req,res)=>{progressSaves++;const x=byToken(req);assert.ok(x);progressById.set(x.id,req.body);res.json({data:req.body});});
  app.post('/api/platform/owner-setup',(_req,res)=>{ownerWrites++;res.sendStatus(500);});
  app.get('/api/public-listings/:id',(req,res)=>res.json({data:{id:req.params.id,country:'LK',title:'Example public rental',currency:'LKR',monthlyRent:100000,images:[]}}));
  app.get('/api/owner-enquiries',(_req,res)=>res.json({data:{items:[],hasMore:false}}));
  app.get('/api/owner-enquiries/media-kit',(_req,res)=>res.json({data:{kits:[],homes:[],brokers:[],placements:{items:[],homes:[]}}}));
  app.get('/api/property-enquiries',(req,res)=>{
    assert.ok(byToken(req));assert.equal(req.get('x-tenant-id'),undefined);
    res.json({data:{items:[],hasMore:false}});
  });

  app.use('/api',(_req,res)=>res.sendStatus(404));app.use(vite.middlewares);
  app.use(async(req,res)=>res.type('html').send(await vite.transformIndexHtml(req.originalUrl,
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window._env_={...(location.pathname==="/dashboard/properties/new"&&location.search.includes("country=LK")?{VITE_LK_BROKER_COORDINATION:"true",VITE_LK_BROKER_MEDIA:"true"}:{}),VITE_PUBLIC_SIGNUP_UI_ENABLED:"true",VITE_PROPERTY_ENQUIRIES_UI_ENABLED:"true",VITE_PUBLIC_SEEKER_LANDING_ENABLED:"true",VITE_USE_MSSQL_API:"true"};</script><script type="module" src="/@id/__x00__returning-entry.jsx"></script></body></html>')));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  await fs.mkdir('enquiry-browser-proof',{recursive:true});
  // Use the production auth client/storage/listeners, AuthProvider and Login.
  // An unsuccessful request must leave its form mounted with a usable retry.
  for(const failure of [
    {password:'RejectedFixturePassword8!',message:'Invalid login credentials'},
    {password:'UnavailableFixturePassword8!',message:'Sign-in is temporarily unavailable. Please try again.'}
  ]){
    const isolated=await browser.createBrowserContext();const page=await isolated.newPage();
    await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(origin)||r.url().startsWith('data:')?r.continue():r.abort());
    await page.goto(origin+'/login?ownerCountry=BN',{waitUntil:'networkidle0'});
    await page.waitForSelector('#email-address');
    await page.type('#email-address','new-owner@example.test');await page.type('#password',failure.password);
    await page.click('button[type="submit"]');
    await page.waitForSelector('[role="alert"]');
    assert.equal(await page.$eval('[role="alert"]',e=>e.innerText),failure.message);
    assert.equal(await page.$eval('#email-address',e=>e.value),'new-owner@example.test');
    assert.equal(await page.$eval('button[type="submit"]',e=>e.disabled),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('khrental.local.session')),null);
    await page.setViewport({width:1365,height:900});await page.screenshot({path:'enquiry-browser-proof/login-failure-desktop.png',fullPage:true});
    await page.setViewport({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:'enquiry-browser-proof/login-failure-mobile.png',fullPage:true});
    await page.$eval('#password',e=>e.select());await page.type('#password','SyntheticPassword8!');
    await page.click('button[type="submit"]');
    await page.waitForFunction(()=>location.pathname==='/owner-start');
    // A fresh document must restore the successful session through production storage.
    await page.reload({waitUntil:'networkidle0'});await page.waitForSelector('#owner-workspace');
    await isolated.close();
  }
  for(const x of cases){
    const browserContext=await browser.createBrowserContext();const page=await browserContext.newPage();page.setDefaultTimeout(20000);
    await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(origin)||r.url().startsWith('data:')?r.continue():r.abort());
    page.on('pageerror',e=>console.error('RETURNING_OWNER_FIXTURE_ERROR='+e.message));
    const before=seekerChecks;
    const query=['tenant@example.test','seeker@example.test','new-owner@example.test'].includes(x.email)?'':'?ownerCountry=BN';
    await page.goto(origin+'/login'+query,{waitUntil:'networkidle0'});
    await page.type('#email-address',x.email);await page.type('#password','SyntheticPassword8!');
    await page.click('button[type="submit"]');
    await page.waitForFunction(path=>location.pathname+location.search===path,{},x.path);
    if(x.member){assert.equal(seekerChecks,before,'Business sign-in never depends on seeker certification');}
    assert.equal(ownerWrites,0,'Returning users never create a duplicate workspace');
    if(x.email==='owner-b@example.test'){
      // Failures in workspace context must not create or autosave new setup.
      contextUnavailable=true;const savesBefore=progressSaves;
      await page.goto(origin+'/login?ownerCountry=LK',{waitUntil:'networkidle0'});
      await page.waitForSelector('[aria-label="Workspace lookup unavailable"]');
      assert.equal(await page.$('#owner-workspace'),null);
      assert.equal(progressSaves,savesBefore);assert.equal(ownerWrites,0);
      await page.setViewport({width:1365,height:900});await page.screenshot({path:'enquiry-browser-proof/owner-context-retry-desktop.png',fullPage:true});
      await page.setViewport({width:390,height:844});await page.screenshot({path:'enquiry-browser-proof/owner-context-retry-mobile.png',fullPage:true});
      contextUnavailable=false;
      await page.evaluate(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Try again').click());
      await page.waitForFunction(()=>document.body.innerText.includes('Continue in Example Rentals'));
      assert.equal(await page.$('#owner-workspace'),null);assert.equal(progressSaves,savesBefore);
      // Explicit personal search is distinct from the default management entry.
      await page.goto(origin+'/seeker?purpose=rental',{waitUntil:'networkidle0'});
      await page.waitForSelector('#seeker-home-heading');
      assert.equal(await page.evaluate(()=>localStorage.getItem('khrental.activeTenantId')),tenantId);
      await page.goto(origin+'/enquire?listingId=66666666-6666-4666-8666-666666666666&country=LK',{waitUntil:'networkidle0'});
      await page.waitForSelector('#enquiry-message');
      assert.equal(await page.$eval('.enquiry-send',button=>button.disabled),true,'Explicit consent and a message remain required');
      await page.setViewport({width:1365,height:900});await page.screenshot({path:'enquiry-browser-proof/owner-personal-enquiry-desktop.png',fullPage:true});
      await page.setViewport({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:'enquiry-browser-proof/owner-personal-enquiry-mobile.png',fullPage:true});
      await page.click('a[href="/owner-start"]');
      await page.waitForFunction(()=>document.body.innerText.includes('Continue in Example Rentals'));
      await page.click('a[href="/dashboard/properties"]');
      await page.waitForFunction(()=>location.pathname==='/dashboard/properties');
      assert.equal(await page.evaluate(()=>localStorage.getItem('khrental.activeTenantId')),tenantId);
      // Render the actual PropertyForm and use the production save client.
      for(const category of ['residential','retail','office']){
        await page.goto(origin+'/dashboard/properties/new?country=BN',{waitUntil:'networkidle0'});
        await page.waitForSelector('#name');
        for(const [selector,value]of [['#name','Example first property'],['#address','Example address'],['#bank_name','Example bank'],['#bank_branch','Example branch'],['#bank_account_number','0000000000'],['#rent','125000'],['#deposit','125000']]){
          await page.type(selector,value);
        }
        await page.select('#listingCategory',category);
        await page.select('#propertytype','house');
        assert.deepEqual(await page.$$eval(':invalid',nodes=>nodes.map(node=>node.id)),[], 'Fixture completes every required property field');
        await page.click('button[type="submit"]');
        await page.waitForFunction(()=>location.pathname==='/dashboard/properties');
        assert.equal(propertyWrites.at(-1).rentalvalues.listingCategory,category);
        assert.equal(propertyWrites.at(-1).rentalvalues.rent,125000);
        // Existing records may contain the earlier lowercase spelling.
        propertyWrites.at(-1).rentalvalues={rent:125000,deposit:125000,listingcategory:category};
        await page.goto(origin+'/dashboard/properties/55555555-5555-4555-8555-555555555555/edit',{waitUntil:'networkidle0'});
        await page.waitForFunction(code=>document.querySelector('#listingCategory')?.value===code,{},category);
        await page.click('button[type="submit"]');
        await page.waitForFunction(()=>location.pathname==='/dashboard/properties');
        assert.equal(propertyWrites.at(-1).rentalvalues.listingCategory,category);
      }
      const createHome=origin+'/dashboard/properties/new?country=LK';
      await page.goto(createHome+'&private=1',{waitUntil:'networkidle0'});
      await page.waitForSelector('#name');
      for(const [selector,value]of [['#name','Private home'],['#address','Example address'],['#bank_name','Example bank'],['#bank_branch','Example branch'],['#bank_account_number','0000000000'],['#rent','48000'],['#deposit','96000']]){
        await page.type(selector,value);
      }
      await page.select('#listingCategory','residential');
      await page.select('#propertytype','house');
      await page.waitForSelector('[data-private-home]:checked');
      await page.click('[data-private-home]');
      assert.equal(await page.$eval('#propertyStatus',el=>el.value),'active');
      await page.click('[data-private-home]');
      await page.waitForSelector('#propertyStatus option[value=inactive]:checked');
      await page.goto(createHome,{waitUntil:'networkidle0'});
      await page.waitForSelector('[data-private-home]:checked');
      await page.click('button[type="submit"]');
      await page.waitForFunction(()=>location.pathname==='/dashboard/enquiries');
      assert.equal(propertyWrites.at(-1).status,'inactive');
      assert.equal(propertyWrites.at(-1).country_code,'LK');
      console.log('PRIVATE_HOME_FORM_BROWSER=PASS saved_draft stays_private owner_enquiries');
      const key=selectionKey(x.id,tenantId);
      for(const task of ['find','find-si']){
        await page.evaluate(k=>sessionStorage.setItem(k,JSON.stringify({broker:'agent1',expires:Date.now()+60000})),key);
        await page.goto(createHome+'&private=1&broker='+task,{waitUntil:'networkidle0'});
        await page.waitForSelector('#name');
        for(const [selector,value]of [['#name','New home'],['#address','Example address'],['#bank_name','Example bank'],['#bank_branch','Example branch'],['#bank_account_number','0000000000'],['#rent','48000'],['#deposit','96000']]){
          await page.type(selector,value);
        }
        await page.select('#listingCategory','residential');
        await page.select('#propertytype','house');
        await page.waitForSelector('[data-private-home]:checked');
        await page.click('button[type="submit"]');
        await page.waitForFunction(t=>location.pathname+location.search==='/dashboard/enquiries?broker='+t,{},task);
        assert.equal(propertyWrites.at(-1).status,'inactive');
        const saved=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),key);
        assert.equal(saved.property,'55555555-5555-4555-8555-555555555555');
        assert.equal(saved.broker,'agent1');
        assert.deepEqual(Object.keys(saved).sort(),['broker','expires','property']);
        console.log('BROKER_ADD_HOME_BROWSER=PASS '+task);
      }
    }
    if(x.email==='owner-a@example.test'){
      preparationRequired=true;
      await page.goto(origin+'/dashboard/properties/new?country=BN',{waitUntil:'networkidle0'});
      for(const [selector,value]of [['#name','Prepared complete property'],['#address','Retained fixture address'],['#bank_name','Fixture bank'],['#bank_branch','Fixture branch'],['#bank_account_number','000123'],['#rent','80000'],['#deposit','160000']]){await page.type(selector,value);}
      await page.select('#listingCategory','residential');await page.select('#propertytype','house');
      await page.type('#lat','0');await page.type('#lng','79.8612');
      assert.equal(await page.evaluate(()=>document.body.innerText.includes('Get Coordinates from Address')),false,'No simulated geocoding action is offered');
      await page.reload({waitUntil:'networkidle0'});
      assert.equal(await page.$eval('#name',e=>e.value),'Prepared complete property','Unsubmitted details survive reload');
      await page.click('button[type="submit"]');await page.waitForFunction(()=>document.body.innerText.includes('Preparation response was lost'));
      const submitted=preparationRequests.at(-1);
      assert.equal(submitted.payload.latitude,0);assert.equal(submitted.payload.longitude,79.8612);
      assert.equal(submitted.payload.bank_account_number,'000123');assert.equal(submitted.payload.rentalvalues.rent,80000);
      assert.equal(submitted.payload.availability,'active');assert.equal(Object.hasOwn(submitted.payload,'status'),false);
      await page.reload({waitUntil:'networkidle0'});
      assert.equal(await page.$eval('#name',e=>e.value),'Prepared complete property');
      assert.equal(await page.$eval('#name',e=>e.matches(':disabled')),true,'Uncertain submitted data cannot be changed under the same identity');
      for(const width of [1440,390]){
        await page.setViewport({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.screenshot({path:`enquiry-browser-proof/prepared-property-retry-${width}.png`,fullPage:true});
      }
      const beforeWrongWorkspace=preparationRequests.length;
      await page.evaluate(()=>localStorage.setItem('khrental.activeTenantId','77777777-7777-4777-8777-777777777777'));
      await page.click('button[type="submit"]');await page.waitForFunction(()=>document.body.innerText.includes('Your workspace changed'));
      assert.equal(preparationRequests.length,beforeWrongWorkspace,'A changed workspace cannot submit the retained request');
      await page.evaluate(id=>localStorage.setItem('khrental.activeTenantId',id),tenantId);
      const savedSession=await page.evaluate(()=>localStorage.getItem('khrental.local.session'));
      await page.evaluate(()=>{const session=JSON.parse(localStorage.getItem('khrental.local.session'));session.user.id='88888888-8888-4888-8888-888888888888';localStorage.setItem('khrental.local.session',JSON.stringify(session));});
      await page.click('button[type="submit"]');await page.waitForFunction(()=>document.body.innerText.includes('Your workspace changed'));
      assert.equal(preparationRequests.length,beforeWrongWorkspace,'A changed account cannot submit the retained request');
      await page.evaluate(session=>localStorage.setItem('khrental.local.session',session),savedSession);

      await page.focus('button[type="submit"]');await page.keyboard.press('Enter');
      await page.waitForFunction(()=>location.pathname==='/dashboard/subscription');
      assert.deepEqual(preparationRequests.at(-1),submitted);assert.equal(prepared.size,1);
      await page.goto(origin+'/dashboard/properties/new?country=BN',{waitUntil:'networkidle0'});
      assert.equal(await page.$eval('#name',e=>e.value),'','Successful preparation clears the editing draft');
      propertyWrites.push({name:'Existing fixture building',address:'Existing fixture address',country_code:'BN',propertytype:'apartment',status:'available',rentalvalues:{listingCategory:'residential',rent:100000,deposit:200000}});
      const editPath='/dashboard/properties/55555555-5555-4555-8555-555555555555/edit';
      const openUnit=async()=>{await page.goto(origin+editPath,{waitUntil:'networkidle0'});await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Add Unit'));await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add Unit').click());await page.waitForSelector('#unitnumber');};
      await openUnit();
      const unitForm=await page.$('#unitnumber');
      await unitForm.type('Prepared Unit One');
      for(const [name,value]of [['bank_name','Unit bank'],['bank_branch','Unit branch'],['bank_account_number','000456'],['rentalvalues_rent','30000'],['floor','Ground']]){
        await page.type(`form:has(#unitnumber) [name="${name}"]`,value);
      }
      await page.select('form:has(#unitnumber) select[name="status"]','reserved');
      await page.click('form:has(#unitnumber) button[type="submit"]');
      await page.waitForFunction(()=>document.body.innerText.includes('Preparation response was lost'));
      const unitRequest=preparationRequests.at(-1);assert.equal(unitRequest.kind,'unit');assert.equal(unitRequest.payload.bank_account_number,'000456');
      assert.equal(unitRequest.payload.availability,'reserved');assert.equal(unitRequest.payload.propertyid,'55555555-5555-4555-8555-555555555555');
      await openUnit();assert.equal(await page.$eval('#unitnumber',e=>e.value),'Prepared Unit One');
      for(const width of [1440,390]){await page.setViewport({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(width===390){assert.ok(await page.$eval('#unitnumber',e=>e.getBoundingClientRect().width>250),'Mobile unit fields retain a usable full row');}await page.screenshot({path:`enquiry-browser-proof/prepared-unit-retry-${width}.png`,fullPage:true});}
      await page.focus('form:has(#unitnumber) button[type="submit"]');await page.keyboard.press('Enter');
      await page.waitForFunction(()=>location.pathname==='/dashboard/subscription');
      assert.deepEqual(preparationRequests.at(-1),unitRequest);assert.equal(prepared.size,2);
      preparationRequired=false;
      console.log('PASS: actual property/unit forms retain metadata and tab drafts, resume exact ambiguous requests after reload, preserve parent identity and continue to subscription review; captured server transport');
    }
    if(x.member==='admin'){
      await page.goto(origin+'/owner-start?country=BN',{waitUntil:'networkidle0'});
      await page.waitForFunction(()=>document.body.innerText.includes('Continue in Example Rentals'));
      assert.equal(await page.$('#owner-workspace'),null);assert.ok((await page.$eval('body',e=>e.innerText)).includes('One workspace can manage many properties'));
      await page.setViewport({width:1365,height:900});await page.screenshot({path:'enquiry-browser-proof/returning-owner-desktop.png',fullPage:true});
      await page.setViewport({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:'enquiry-browser-proof/returning-owner-mobile.png',fullPage:true});
      const legacyKey=await page.evaluate(id=>{
        const key='quixo.owner-setup.draft.'+id+'.additional';
        sessionStorage.setItem(key,JSON.stringify({country:'BN',name:'Existing saved draft',requestId:crypto.randomUUID()}));
        return key;
      },x.id);
      const priorDraft=await page.evaluate(key=>sessionStorage.getItem(key),legacyKey);
      const savesBefore=progressSaves;
      await page.click('a[href="/owner-start?country=BN&newWorkspace=1"]');await page.waitForSelector('#owner-workspace');
      assert.deepEqual(await page.$$eval('#owner-country option',rows=>rows.map(row=>row.value)),['LK'],'A new workspace only offers the active market');
      assert.equal(await page.$eval('#owner-workspace',el=>el.value),'');
      await page.type('#owner-workspace','Additional LK draft');
      await page.reload({waitUntil:'networkidle0'});
      await page.waitForSelector('#owner-workspace');
      assert.equal(await page.$eval('#owner-workspace',el=>el.value),'Additional LK draft');
      assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),legacyKey),priorDraft,'The existing BN draft must remain intact');
      assert.equal(progressSaves,savesBefore,'An additional draft cannot overwrite primary workspace progress');
      assert.equal(ownerWrites,0,'An additional workspace remains an explicit optional setup');
      await page.click('a[href="/owner-start?country=BN"]');await page.waitForSelector('section[aria-label="Your existing workspace"]');
      await page.goto(origin+'/seeker',{waitUntil:'networkidle0'});
      await page.waitForFunction(()=>location.pathname==='/dashboard');
      await page.goto(origin+'/owner-sign-up?country=BN',{waitUntil:'networkidle0'});
      await page.waitForFunction(()=>location.pathname==='/dashboard/properties');
    }
    if(x.email==='new-owner@example.test'){
      await page.waitForSelector('#owner-workspace');
      assert.ok((await page.$eval('body',e=>e.innerText)).includes('A workspace is your account for managing properties'));
      await page.setViewport({width:390,height:844});await page.screenshot({path:'enquiry-browser-proof/new-owner-workspace-explanation-mobile.png',fullPage:true});
      const savedDraft=page.waitForResponse(r=>r.url().endsWith('/api/platform/owner-setup/progress')&&JSON.parse(r.request().postData()||'{}').name==='Durable example rentals');
      await page.type('#owner-workspace','Durable example rentals');
      await savedDraft;
      await page.waitForFunction(()=>document.body.innerText.includes('Setup saved.'));
      assert.equal(progressById.get(x.id).name,'Durable example rentals');
      // A separate browser has none of the first tab's sessionStorage or session.
      const nextContext=await browser.createBrowserContext();const next=await nextContext.newPage();
      await next.setRequestInterception(true);next.on('request',r=>r.url().startsWith(origin)||r.url().startsWith('data:')?r.continue():r.abort());
      await next.goto(origin+'/login',{waitUntil:'networkidle0'});
      await next.type('#email-address',x.email);await next.type('#password','SyntheticPassword8!');await next.click('button[type="submit"]');
      await next.waitForSelector('#owner-workspace');
      assert.equal(await next.$eval('#owner-workspace',e=>e.value),'Durable example rentals');
      assert.equal(await next.$eval('#owner-country',e=>e.value),'BN');
      await nextContext.close();
    }
    await browserContext.close();
  }
  console.log('RETURNING_OWNER_ENTRY_BROWSER=PASS actual_property_form three_category_save actual_auth_client actual_auth_storage actual_auth_provider actual_login failed_login_visible retry reload actual_public_route multiple_emails membership_based_routing no_business_seeker_probe existing_workspace no_duplicate_creation seeker_to_owner_portal renter_portal new_owner_explanation desktop_mobile');
}finally{await browser?.close();await vite?.close();if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}}
