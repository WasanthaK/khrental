import assert from 'node:assert/strict';
import {once} from 'node:events';
import {resolve} from 'node:path';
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
app.get('/api/mssql/me',(_req,res)=>res.json({data:{id:userId,role:'admin',name:'Fixture owner'}}));
app.get('/api/mssql/platform-admin/status',(req,res)=>res.json({data:{isPlatformAdmin:isGlobal(req)}}));
app.get('/api/management-billing/status',(_req,res)=>res.json({data:{enrolled:false}}));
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
    for (const role of ['owner','global']) {
      const page=await browser.newPage();
      await page.setViewport({width,height:900});
      await page.evaluateOnNewDocument((role,userId,tenantId)=>{
        localStorage.setItem('khrental.activeTenantId',tenantId);
        localStorage.setItem('khrental.local.session',JSON.stringify({access_token:'fixture-'+role,
          user:{id:userId,email:role+'@example.test',role:'admin'}}));
      },role,userId,tenantId);
      await page.goto(origin+'/dashboard/payment-proofs');
      const waitText=text=>page.waitForFunction(text=>document.body.innerText.includes(text),{timeout:10000},text);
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
      if(role==='global'){
        await clickLink('payment-methods');await waitText('No payment instructions saved');
        await openMenu();await clickLink('payment-register');await waitText('No proofs awaiting review');
        await openMenu();await clickLink('payment-proofs');await waitText('No annual bank-transfer invoice');
      }else{
        await clickLink('payment-proofs');
        await page.goto(origin+'/dashboard/payment-methods');await waitText('Platform administrator access is required.');
        assert.equal(await page.$('input[type=file]'),null);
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
