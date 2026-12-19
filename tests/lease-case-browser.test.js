import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import test from 'node:test';
import {build} from 'vite';
import puppeteer from 'puppeteer';
import {createPracticeOffice,commands} from '../src/api/leaseCompletion/index.js';
import {fixture,home,now,prepare,attendees} from './lease-completion-fixture.js';

const client=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import Review from './src/components/agreements/LeaseCaseReview.jsx';
async function request(action,data) {
  const response=await fetch('/practice',{method:'POST',body:JSON.stringify({action,data})});
  if (!response.ok) {throw Object.assign(new Error('Unavailable'),await response.json());}
  return response.json();
}
createRoot(document.querySelector('main')).render(React.createElement(Review,{request,locale:document.documentElement.lang,sessionKey:'example'}));
`;
async function bundle() {
  const entry=process.cwd()+'/lease-case-test.js';
  const result=await build({configFile:false,logLevel:'error',publicDir:false,plugins:[{
    name:'case-test',resolveId:id=>id===entry?id:null,load:id=>id===entry?client:null
  }],build:{write:false,rollupOptions:{input:entry}}});
  return {style:result.output.find(x=>x.fileName.endsWith('.css')).source,code:result.output.find(x=>x.isEntry).code};
}

test('Q61 phone and keyboard practice with two isolated sessions, stale versions and a local referral',async t=>{
  const {style,code}=await bundle();
  const sample=home();
  const name='උදාහරණ නම மாதிரி பெயர் '+('ExampleLongName'.repeat(7));
  sample.package.body=sample.package.body.replace('Sample tenant',name);
  let clock=now;
  const f=fixture({handlers:commands}),id=await f.start(sample);
  const foreign=await f.start({country:'BN'});
  await f.act('owner',id,'private-file',{kind:'identity',content:'Private test number'});
  const sessions=new Map();
  const office=createPracticeOffice({store:f.store,authenticate:async token=>sessions.get(token)?.person,clock:()=>clock});
  const server=createServer(async(req,res)=>{
    const session=sessions.get(req.headers.authorization);
    res.setHeader('Cache-Control','no-store');
    if (!session) {res.writeHead(404).end();return;}
    if (req.method==='GET' && req.url==='/') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.end('<!doctype html><html lang="'+session.locale+'"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#f0f4f6}'+style+'</style><body><main></main><script>'+code+'</script></body></html>');
      return;
    }
    if (req.method!=='POST' || req.url!=='/practice') {res.writeHead(404).end();return;}
    let raw='';
    for await (const chunk of req) {raw+=chunk;}
    try {
      const {action,data}=JSON.parse(raw);
      const response=await office(req.headers.authorization,session.id,action,data);
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(response));
    } catch (error) {res.writeHead(error.status || 500).end(JSON.stringify({code:error.code}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/')).status,404);
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  t.after(()=>browser.close());
  const errors=[];
  const open=async(person,width,caseId=id,locale='en')=>{
    const token='Bearer '+randomUUID();
    sessions.set(token,{id:caseId,locale,person:{workspace:'sample',id:person}});
    const context=await browser.createBrowserContext();
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.setDefaultTimeout(10000);
    await page.setViewport({width,height:880});
    await page.setRequestInterception(true);
    page.on('request',req=>{
      if (new URL(req.url()).origin!==base) {void req.abort();return;}
      void req.continue({headers:{...req.headers(),authorization:token}});
    });
    await page.goto(base);
    return page;
  };
  // Full Chrome can suspend intersection checks in a background tab. Switch
  // to the participant before asking for visibility, focus or a real click.
  const switchTo=async page=>{
    await page.bringToFront();
    await page.waitForFunction(()=>document.visibilityState==='visible');
  };
  const waitFor=(page,phrase)=>page.waitForFunction(str=>document.body.innerText.includes(str),{},phrase);
  const text=page=>page.evaluate(()=>document.body.innerText);
  const roleColour=async(page,viewer,actor,title)=>{
    await waitFor(page,title);
    const role=await page.$eval('.case-heading strong',el=>({label:el.innerText,colour:getComputedStyle(el).backgroundColor}));
    assert.equal(role.label,viewer+' view');
    assert.equal(await page.$eval('.lease-turn',el=>el.dataset.actor),actor);
    assert.equal(await page.$eval('.lease-turn strong',el=>el.innerText),title);
    return role.colour;
  };
  const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
    [...document.querySelectorAll('button,summary')].every(el=>el.getBoundingClientRect().height>=44)));
  const click=async(page,label)=>{
    await waitFor(page,label);
    const button=await page.evaluateHandle(l=>[...document.querySelectorAll('button')].find(el=>el.textContent===l),label);
    await button.asElement().click();
  };
  const capture=async(page,file)=>{
    if (process.env.LEASE_SCREEN_DIR) {
      await page.screenshot({path:process.env.LEASE_SCREEN_DIR+'/'+file+'.png',fullPage:true});
    }
  };
  const tenant=await open('renter',320);
  const owner=await open('owner',390);
  await switchTo(tenant);
  await waitFor(tenant,'Continue on my own');
  await fits(tenant);
  const renterColour=await roleColour(tenant,'Renter','renter','Your turn');
  await capture(tenant,'review-320');
  await tenant.focus('.wording summary');
  await tenant.keyboard.press('Enter');
  await waitFor(tenant,'Two chairs');
  await fits(tenant);
  assert.ok((await text(tenant)).includes(name));
  await capture(tenant,'review-terms');
  if (process.env.LEASE_SCREEN_DIR) {
    await tenant.pdf({path:process.env.LEASE_SCREEN_DIR+'/review-print.pdf',format:'A4',margin:{top:'15mm',bottom:'15mm',left:'15mm',right:'15mm'}});
  }
  await click(tenant,'Ask for a review');
  await waitFor(tenant,'Withdraw my request');
  await switchTo(owner);
  await owner.reload();
  const ownerColour=await roleColour(owner,'Owner','neutral','Review in progress');
  assert.notEqual(ownerColour,renterColour);
  assert.doesNotMatch(await owner.$eval('.lease-turn',el=>el.innerText),/lawyer|renter|advice/i);
  assert.doesNotMatch(await text(owner),/Withdraw|Private test number|requested/);
  await owner.click('.required summary');
  await waitFor(owner,'Notary appointment');
  await fits(owner);
  await capture(owner,'review-390');
  await switchTo(tenant);
  await click(tenant,'Withdraw my request');
  await click(tenant,'Approve version 1');
  await waitFor(tenant,'You approved');
  await roleColour(tenant,'Renter','owner','Waiting for the owner');
  await switchTo(owner);
  await owner.reload();
  await click(owner,'Continue on my own');
  await waitFor(owner,'Approve version 1');
  await f.act('renter',id,'revise',{...await f.link(id,'renter'),package:{...sample.package,annexes:[{name:'Inventory',content:'Three chairs'}]}});
  await click(owner,'Approve version 1');
  await waitFor(owner,'Reopen review');
  await click(owner,'Reopen review');
  await waitFor(owner,'What changed in version 2?');
  await owner.click('.changes summary');
  await waitFor(owner,'Three chairs');
  assert.match(await text(owner),/Two chairs/);
  await fits(owner);
  await owner.setViewport({width:1180,height:900});
  await capture(owner,'review-change');
  await click(owner,'Approve version 2');
  await waitFor(owner,'You approved');
  await roleColour(owner,'Owner','renter','Waiting for the renter');
  await switchTo(tenant);
  await tenant.emulateNetworkConditions({offline:false,download:180000,upload:50000,latency:140});
  await tenant.reload();
  await click(tenant,'Approve version 2');
  await waitFor(tenant,'Both people approved');
  const ms=await open('renter',320,foreign,'ms');
  await switchTo(ms);
  await waitFor(ms,'Semakan tempatan');
  assert.doesNotMatch(await text(ms),/LKR|Palm House|Approve/);
  assert.equal((await ms.$$('button')).length,0);
  const financial=await f.start(home({},{credit:'10000'}));
  const pending=await open('renter',320,financial);
  await switchTo(pending);
  await waitFor(pending,'Estimated rent and deposit · LKR 140,000');
  await pending.click('.lease-charges summary');
  await waitFor(pending,'10,000 still awaiting confirmation');
  assert.doesNotMatch(await text(pending),/Approve version/);
  await fits(pending);

  const partial=await f.start();
  await prepare(f,partial);
  const signing=await open('renter',390,partial);
  await switchTo(signing);
  await waitFor(signing,'Sri Lanka time');
  await waitFor(signing,'Confirm the meeting place');
  await f.act('notary',partial,'attendance',{here:attendees,originals:true,evidence:'Test'});
  const {digest}=await f.act('owner',partial,'view');
  await f.act('notary',partial,'signature',{digest,person:'owner',mode:'paper',evidence:'Test signature'});
  await click(signing,'Check for updates');
  await waitFor(signing,'Sign with the notary');
  clock='2027-02-01T18:30:00.000Z';
  f.setTime(clock);
  await click(signing,'Check for updates');
  await waitFor(signing,'Recorded signatures are kept');
  assert.doesNotMatch(await text(signing),/Sign with the notary|Attend the appointment/);

  const pausedId=await f.start();
  await f.act('renter',pausedId,'advice',{choice:'declined'});
  const live=await open('renter',390,pausedId);
  await switchTo(live);
  await waitFor(live,'Approve version 1');
  await f.act('operations',pausedId,'pause');
  await click(live,'Approve version 1');
  await waitFor(live,'Lease paused');
  await live.reload();
  await waitFor(live,'Lease paused');
  assert.doesNotMatch(await text(live),/Approve version|Ask for a review|Reopen review/);
  await click(live,'Check for updates');
  await waitFor(live,'Lease paused');
  await fits(live);
  assert.deepEqual(errors,[]);
});
