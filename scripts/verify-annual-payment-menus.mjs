import assert from 'node:assert/strict';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {mkdir} from 'node:fs/promises';
import express from 'express';
import puppeteer from 'puppeteer';

// Use the built router, dashboard, sidebar, permissions and mobile drawer.
// The HTTP responses describe two distinct test actors in an isolated local app.
const app=express();
const tenantId='11111111-1111-4111-8111-111111111111';
const userId='22222222-2222-4222-8222-222222222222';
const membership={tenant_id:tenantId,role:'admin',status:'active',tenant:{id:tenantId,name:'Test workspace'}};
const isGlobal=req=>req.get('authorization')==='Bearer fixture-global';
app.get('/env-config.js',(_req,res)=>res.type('js').send('window._env_={VITE_USE_MSSQL_API:"true"};'));
app.get('/api/mssql/health',(_req,res)=>res.json({ok:true,connection:'ready'}));
app.get('/api/platform/auth/context',(_req,res)=>res.json({data:{tenantId,membership,memberships:[membership],tenant:membership.tenant,resolution:'single-membership'}}));
app.get(['/api/platform/storage/buckets','/api/mssql/properties'],(_req,res)=>res.json({data:[]}));
app.get('/api/mssql/me',(_req,res)=>res.json({data:{id:userId,role:'admin',name:'Fixture owner'}}));
app.get('/api/mssql/platform-admin/status',(req,res)=>res.json({data:{isPlatformAdmin:isGlobal(req)}}));
let choice=null,preferenceWrites=0;
const publishedRates=[
  {market:'LK',version:1,baseMinor:1800000,thresholdMinor:2500000,rateBps:200},
  {market:'BN',version:1,baseMinor:12000,thresholdMinor:50000,rateBps:200}
];
let rates;
const rateEndpoint='/api/management-billing/admin/commercial-annual-rates';
const unexpectedWrites=[];
app.use(express.json(),(req,_res,next)=>{
  if(req.method!=='GET'&&req.path.startsWith('/api/management-billing/')&&req.path!=='/api/management-billing/enrollment-choice'&&!(isGlobal(req)&&req.path===rateEndpoint+'/BN')){unexpectedWrites.push(req.path);}
  next();
});
app.get('/api/management-billing/status',(_req,res)=>res.json({data:{mode:'sandbox',status:'not_enrolled',
  enrolled:false,inventoryQuantity:1,billedQuantity:0,inventory:[{key:'fixture',label:'Garden house'}],
  enrollment:{choice,suggestedMarket:'LK',lkMonthlyBaseMinor:150000,annualRates:rates.map(rate=>rate.market==='LK'?{...rate,baseTotalMinor:rate.baseMinor,surchargeMinor:120000,totalMinor:rate.baseMinor+120000}:{...rate,message:'A workspace total is available when all managed dwellings are in the selected billing country.'})}}}));
app.post('/api/management-billing/enrollment-choice',(req,res)=>{
  assert.equal(req.get('x-tenant-id'),tenantId);
  assert.equal(req.body.expectedVersion,choice?.version??0);
  choice={plan:req.body.plan,market:req.body.market,version:req.body.expectedVersion+1};
  preferenceWrites++;res.json({data:choice});
});
app.get('/api/management-billing/admin/owner-enrollments',(req,res)=>{
  if(!isGlobal(req)){return res.sendStatus(403);}
  res.json({data:choice?[{workspaceId:tenantId,workspaceName:'Test workspace',market:choice.market,plan:choice.plan,savedAt:'2026-12-05T00:00:00Z'}]:[]});
});
app.get(rateEndpoint,(req,res)=>res.status(isGlobal(req)?200:403).json({data:rates}));
app.put(rateEndpoint+'/BN',(req,res)=>{
  if(!isGlobal(req)){return res.sendStatus(403);}
  assert.deepEqual(req.body,{expectedVersion:1,baseMinor:13000,thresholdMinor:50000,rateBps:200});
  rates[1]={...rates[1],baseMinor:13000,version:2};
  res.json({data:rates[1]});
});
app.get('/api/management-billing/admin/pricing',(_req,res)=>res.json({data:{versions:[],sandboxConfigured:true}}));
app.get('/api/management-billing/admin/annual/destinations/:market',(req,res)=>res.status(isGlobal(req)?200:403).json({data:{destination:null}}));
app.get(['/api/mssql/admin/tenants','/api/management-billing/admin/annual/proofs','/api/management-billing/admin/annual/workspaces'],(_req,res)=>res.json({data:[]}));
app.use('/api',(_req,res)=>res.status(404).json({error:'Unknown fixture route'}));
app.use(express.static(resolve('dist')));
app.get('/{*path}',(_req,res)=>res.sendFile(resolve('dist/index.html')));
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  for (const width of [390,1440]) {
    choice=null;preferenceWrites=0;rates=publishedRates.map(rate=>({...rate}));
    for (const role of ['owner','global']) {
      const page=await browser.newPage();
      await page.setViewport({width,height:900});
      await page.evaluateOnNewDocument((role,userId,tenantId)=>{
        localStorage.setItem('khrental.activeTenantId',tenantId);
        localStorage.setItem('khrental.local.session',JSON.stringify({access_token:'fixture-'+role,
          user:{id:userId,email:role+'@example.test',role:'admin'}}));
      },role,userId,tenantId);
      await page.goto(origin+'/dashboard/payment-proofs');
      const waitText=async text=>{
        try{await page.waitForFunction(text=>document.body.innerText.includes(text),{timeout:10000},text);}
        catch{throw new Error('Missing '+text+' on '+page.url()+' · '+await page.$eval('body',el=>el.innerText.slice(-1100)));}
      };
      const nav = width<1024?'nav[aria-label="Mobile workspace menu"]':'nav[aria-label="Workspace menu"]';
      const openMenu=async()=>{
        if(width>=1024){return;}
        await page.locator('button[aria-label="Open navigation"][aria-expanded="false"]').click();
        await page.waitForSelector('#mobile-workspace-navigation[aria-hidden="false"]',{visible:true});
      };
      const clickLink=async path=>{
        await page.locator(nav+' a[href="/dashboard/'+path+'"]').click();
      };
      await waitText('No annual bank-transfer invoice');
      await openMenu();
      await page.waitForSelector('nav a[href="/dashboard/payment-proofs"]');
      assert.equal(await page.$$eval('nav a[href="/dashboard/payment-methods"]',els=>els.length>0),role==='global');
      assert.equal(await page.$$eval('nav a[href="/dashboard/owner-enrollments"]',els=>els.length>0),role==='global');
      if(role==='global'){
        await clickLink('owner-enrollments');await waitText('Pending activation (1)');
        const review=await page.$eval('section[aria-labelledby="owner-enrollments-title"]',el=>el.innerText);
        for(const value of ['Test workspace','Sri Lanka','Monthly by card','Last saved (UTC)']){assert.ok(review.includes(value));}
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        assert.equal(preferenceWrites,2,'Review does not change the owner’s choice');
        choice=null;
        await page.locator('::-p-text(Refresh list)').click();await waitText('No workspaces are waiting for activation');
        await openMenu();await clickLink('management-pricing');
        await page.locator('::-p-text(Annual enrollment prices)').click();
        await waitText('LKR 18,000 per dwelling per year');
        const panel='section[aria-labelledby="annual-market-prices"]';
        await page.select(panel+' select','BN');await waitText('BND 120 per dwelling per year');
        await page.locator('::-p-text(Edit annual price)').click();
        await page.locator(panel+' input').fill('130');
        await page.locator('::-p-text(Publish price for enrollment)').click();await waitText('BND 130 per dwelling per year');
        // The administrator can still check prices for an existing saved market.
        choice={market:'BN',plan:'annual_transfer',version:1};
        await page.goto(origin+'/dashboard/subscription?enroll=annual');
        await page.waitForSelector('section[aria-labelledby="enrollment-title"] select');
        await page.select('section[aria-labelledby="enrollment-title"] select','BN');await waitText('BND 130 per dwelling per year');
        assert.equal(preferenceWrites,2);
        await openMenu();await clickLink('payment-methods');await waitText('No payment instructions saved');
        await openMenu();await clickLink('payment-register');await waitText('No proofs awaiting review');
        await openMenu();await clickLink('payment-proofs');await waitText('No annual bank-transfer invoice');
      }else{
        await clickLink('payment-proofs');
        if(width<1024){await page.waitForSelector('#mobile-workspace-navigation[aria-hidden="true"]');}
        await page.locator('::-p-text(View management subscription)').click();
        await page.locator('::-p-text(Start enrollment)').click();
        await waitText('Payment preference');
        assert.equal(await page.$('input[name="enrollment-plan"]:checked'),null);
        await page.locator('::-p-text(Cancel)').click();
        await waitText('Start enrollment');
        await openMenu();await clickLink('payment-proofs');await waitText('No annual bank-transfer invoice');
        await page.locator('a[href="/dashboard/subscription?enroll=annual"]').click();
        await waitText('Payment preference');
        assert.equal(await page.$eval('input[value="annual_transfer"]',r=>r.checked),true);
        await waitText('Estimated annual fee for this workspace · LKR 19,200');
        const billingCountry='section[aria-labelledby="enrollment-title"] select';
        assert.equal(await page.$(billingCountry+' option[value="BN"]'),null,'New owners only see the active market');
        assert.equal(await page.$eval(billingCountry,el=>el.value),'LK');
        assert.equal(preferenceWrites,0,'Following the link only selects an option for review');
        await page.locator('::-p-text(Save preference)').click();
        await waitText('Pending activation');
        await page.reload();await waitText('Your enrollment preference');
        assert.equal(choice.plan,'annual_transfer');assert.equal(preferenceWrites,1);
        await page.locator('::-p-text(Change preference)').click();
        await page.locator('input[value="monthly_card"]').click();
        assert.equal(await page.$(billingCountry+' option[value="BN"]'),null,'Saving an LK plan does not expose other markets');
        await waitText('Monthly base for this workspace');
        assert.match(await page.$eval('section[aria-labelledby="enrollment-title"]',el=>el.innerText),/LKR\s*1,500/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        if(process.env.BILLING_SCREENSHOT_DIR){
          await mkdir(process.env.BILLING_SCREENSHOT_DIR,{recursive:true});
          await (await page.$('section[aria-labelledby="enrollment-title"]')).screenshot({path:resolve(process.env.BILLING_SCREENSHOT_DIR,'owner-enrollment-'+width+'.png')});
        }
        await page.locator('::-p-text(Save preference)').click();
        await waitText('Change preference');assert.equal(choice.plan,'monthly_card');assert.equal(preferenceWrites,2);
        await openMenu();await clickLink('payment-proofs');await waitText('No annual bank-transfer invoice');
        await page.locator('::-p-text(View management subscription)').click();await waitText('Your enrollment preference');
        assert.match(await page.$eval('section[aria-labelledby="enrollment-title"]',el=>el.innerText),/Monthly by card/);
        // A workspace with a pre-existing BN choice retains its currency and
        // rate review. Switching fixtures here makes no enrollment writes.
        const currentChoice=choice;
        choice={market:'BN',plan:'annual_transfer',version:1};
        await page.goto(origin+'/dashboard/subscription?enroll=annual');
        await waitText('BND 120 per dwelling per year');
        assert.equal(await page.$eval(billingCountry,el=>el.value),'BN');
        await waitText('above BND 500');await waitText('all managed dwellings are in the selected billing country');
        await page.locator('input[value="monthly_card"]').click();
        await waitText('monthly price in BND');
        await page.select(billingCountry,'LK');await waitText('Monthly base for this workspace');
        assert.equal(preferenceWrites,2);
        choice=currentChoice;
        assert.deepEqual(unexpectedWrites,[]);
        await page.goto(origin+'/dashboard/payment-methods');await waitText('Platform administrator access is required.');
        assert.equal(await page.$('input[type=file]'),null);
        await page.goto(origin+'/dashboard/owner-enrollments');await waitText('Platform administrator access is required.');
        assert.equal(await page.$('#owner-enrollments-title'),null);
      }
      console.log('PASS: actual '+role+' payment menu and route permissions at '+width+'px');
      await page.close();
    }
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
}
