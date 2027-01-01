import assert from 'node:assert/strict';
import {build} from 'vite';
import puppeteer from 'puppeteer';

// Render the real desk, including its recovery screen, on a fictional service clock.
const entry=process.cwd()+'/private-recovery-test.jsx';
const source=`
  import {createRoot} from 'react-dom/client';
  import {BrokerDesk} from './src/components/broker/Coordination.jsx';
  import './src/index.css';
  const call=async({body})=>{
    const reply=await window.desk(body);
    if(reply.status) throw Object.assign(new Error('practice'),reply);
    return reply;
  };
  createRoot(document.querySelector('main')).render(<BrokerDesk call={call}/>);
`;

export async function verifyTrialRecovery(fixture) {
  const bundle=await build({configFile:false,publicDir:false,envFile:false,logLevel:'error',
    esbuild:{jsx:'automatic'},plugins:[{name:'practice',resolveId:id=>id===entry?id:null,load:id=>id===entry?source:null}],
    build:{write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true,format:'iife'}}}});
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    for (const si of [false,true]) {
      const lang=si?'si':'en',route=si?'notary':'simple',run=si?'home4':'home3';
      const {finish,snapshot,advance,send,read}=fixture();
      finish(route,'group',true);
      finish(route,run,!si);
      const start=snapshot('owner').serverNow;
      const expiry=start+2*86400000;
      const errors=[],posts=[];
      const page=await browser.newPage();
      page.setDefaultTimeout(12000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.setViewport({width:si?360:1180,height:800});
      let failRead=false,advanceOnRead=0;
      await page.exposeFunction('desk',body=>{
        if (body) {
          posts.push(body);
          if (posts.length===1) {failRead=true;return {status:409};}
          send('owner',body);
        } else if (failRead) {failRead=false;return {status:503};}
        if (advanceOnRead) {advance(advanceOnRead);advanceOnRead=0;}
        const state=snapshot('owner');
        if (state.serverNow>=expiry) {return {profile:null,items:[]};}
        return {privateTest:{...state,expiresAt:new Date(expiry).toISOString()}};
      });
      await page.setRequestInterception(true);
      page.on('request',req=>req.isNavigationRequest()?req.respond({contentType:'text/html',
        body:'<!doctype html><html lang="'+(si?'en':'si')+'"><body><main></main></body></html>'}):req.abort());
      await page.goto('http://localhost/#practice-'+run+'-'+route+'-journey');
      await page.evaluate(()=>{window._env_={VITE_LK_BROKER_COORDINATION:'true'};});
      for (const file of bundle.output) {
        if (file.fileName.endsWith('.css')) {await page.addStyleTag({content:file.source});}
        if (file.isEntry) {await page.addScriptTag({content:file.code});}
      }
      const selected='[data-private-practice][lang="'+lang+'"]';
      const recovery='[data-practice-recovery][lang="'+lang+'"]';
      const text=selector=>page.$eval(selector,node=>node.innerText);
      const resume=()=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForSelector('[data-trial-start]');
      await page.click('.lk-language');
      await page.waitForSelector(selected);
      await page.click('[data-trial-decline]');
      await page.waitForSelector(recovery+' button:enabled');
      assert.match(await text(recovery+' [role=alert]'),si?/විස්තර වෙනස්/:/details changed/);
      assert.match(await text(recovery+' button'),si?/ප්‍රගතිය/:/Refresh progress/);
      await page.click(recovery+' button');
      await page.waitForFunction(word=>document.querySelector('[role=alert]')?.innerText.includes(word),{},
        si?'ප්‍රගතිය':'could not confirm');
      await page.click(recovery+' button');
      await page.waitForSelector(selected+' [data-trial-start]:enabled');
      assert.equal(await page.$eval('[data-practice-run]',el=>el.value),run);
      assert.equal(await page.$eval('select:not([data-practice-run])',el=>el.value),route);
      assert.equal(posts.length,1);

      // Refresh on tab return just before midnight. The next timer read is
      // exactly midnight in Colombo. No new consent is inferred.
      const midnight=Date.UTC(2027,0,1,18,30);
      advance(midnight-start-500);
      await resume();
      await page.waitForFunction(()=>document.querySelector('[data-trial-start]:enabled')!==null);
      advanceOnRead=500;
      await page.waitForSelector(selected+' [data-trial-changed]');
      assert.match(await text('[data-private-trial]'),si?/2027-02-16/:/16 Feb 2027/);
      assert.equal(posts.length,1);
      assert.equal(read(route,run).management.trial.status,'offered');
      assert.equal(await page.$$eval('[data-private-trial] button:enabled',nodes=>nodes.length),2);

      // A transfer leaves the trial green while the broker checks the fee.
      await page.click('[data-fee-stage] button.lk-primary');
      await page.waitForSelector('[data-fee-stage=checking]');
      assert.ok(await page.evaluate(()=>{
        const color=selector=>getComputedStyle(document.querySelector(selector)).color;
        return color('[data-private-trial] .lk-role')===color('.lk-identity')&&
          color('[data-private-trial] .lk-role')!==color('[data-fee-stage] .lk-role');
      }));
      advance(expiry-midnight-500);
      await resume();
      await page.waitForFunction(()=>document.querySelector('[data-trial-start]:enabled')!==null);
      advanceOnRead=500;
      await page.waitForSelector(recovery+' [role=alert]');
      assert.match(await text(recovery),si?/ප්‍රවේශය අවසන්/:/access has ended/);
      assert.equal(await page.$('[data-trial-start],[data-trial-decline],details.lk-flow'),null);
      assert.deepEqual(posts.map(post=>post.mode),['trial','fee']);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally {await browser.close();}
}
