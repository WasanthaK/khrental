import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import puppeteer from 'puppeteer';

test('photo UI prepares privately, requires preview and both attestations, then withdraws',async()=>{
  const bundle=await build({write:false,bundle:true,format:'iife',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"','import.meta':'{}'},
    stdin:{resolveDir:path.resolve('.'),loader:'jsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import PhotoReview from './src/components/properties/PropertyPhotoReview.jsx';
      window.calls=[];window.revoked=[];
      const photo=Uint8Array.from(atob(${JSON.stringify(fs.readFileSync('marketing/assets/hero-house.webp').toString('base64'))}),c=>c.charCodeAt(0));
      const originalRevoke=URL.revokeObjectURL;
      URL.revokeObjectURL=value=>{window.revoked.push(value);originalRevoke(value);};
      let prepared=[];
      const request=async(url,options={})=>{
        window.calls.push({url,...options});
        if(url.endsWith('/preview'))return new Blob([photo],{type:'image/webp'});
        if(url.endsWith('/prepare')){
          prepared=[{mediaId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',imageIndex:0,altText:options.body.altText,status:'withheld'}];return {};
        }
        if(url.endsWith('/review')){prepared[0].status='ready';return {};}
        if(url.endsWith('/withdraw')){prepared=[];return {storageDeletionSucceeded:false};}
        return {photos:[{imageIndex:0}],prepared:structuredClone(prepared),canPrepare:true,canReview:true};
      };
      const root=createRoot(document.getElementById('root'));
      window.mount=id=>root.render(<PhotoReview key={id} propertyId={id} publicPreview={id==='property-a'?{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',country:'LK',category:'residential',title:'Example rental',location:'Sri Lanka',monthlyRent:1,currency:'LKR',privateAddress:'NEVER COPY'}:null} request={request}/>);
      window.mount('property-a');
    `}});
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']});
  const server=await new Promise(resolve=>{
    const s=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div>');});
    s.listen(0,'127.0.0.1',()=>resolve(s));
  });
  try{
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('#photo-selection');
    const button=async text=>page.evaluate(text=>{
      const target=[...document.querySelectorAll('button')].find(b=>b.textContent===text);
      if(!target){throw Error('Missing button: '+text);}
      const disabled=target.disabled;target.click();return disabled;
    },text);
    assert.equal(await page.evaluate(()=>window.calls.some(c=>c.method==='POST')),false,'mount performs no photo write');
    await page.select('#photo-selection','0');
    await page.type('#photo-description','Living room');
    await button('Prepare private copy');
    await page.waitForFunction(()=>document.body.textContent.includes('Awaiting review'));
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Approve reviewed photo')),false);
    await button('Preview and review');
    await page.waitForSelector('img[src^="blob:"]');
    await page.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0);
    assert.equal(await button('Approve reviewed photo'),true);
    let boxes=await page.$$('input[type="checkbox"]');
    await boxes[0].click();
    assert.equal(await button('Approve reviewed photo'),true);
    await boxes[1].click();
    assert.equal(await button('Approve reviewed photo'),false);
    await page.waitForFunction(()=>document.body.textContent.includes('Photo approved.'));
    await page.waitForSelector('#pilot-release-configuration');
    const config=await page.$eval('#pilot-release-configuration',el=>({readOnly:el.readOnly,data:JSON.parse(el.value)}));
    assert.equal(config.readOnly,true);
    assert.equal(config.data.images[0].url,'/api/public-listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/media/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb?country=LK');
    assert.equal(JSON.stringify(config.data).includes('NEVER COPY'),false);
    const calls=await page.evaluate(()=>window.calls);
    assert.deepEqual(calls.find(c=>c.url.endsWith('/review')).body,{confirmRights:true,confirmPrivacy:true});
    assert.ok(calls.find(c=>c.url.endsWith('/preview')).responseType==='blob');
    assert.ok(await page.evaluate(()=>window.revoked.length)>0,'approval clears private object URL');
    await button('Withdraw photo 1');
    await page.waitForFunction(()=>document.body.textContent.includes('Stored copy cleanup needs administrator attention.'));
    assert.equal(await page.evaluate(()=>document.body.textContent.includes('Awaiting review')),false);
    assert.equal(await page.$('#pilot-release-configuration'),null,'withdrawal removes release configuration');
    // Freshly prepared photo must never inherit approval or private preview.
    await button('Prepare private copy');
    await page.waitForFunction(()=>document.body.textContent.includes('Awaiting review'));
    await button('Preview and review');
    await page.waitForSelector('img[src^="blob:"]');
    await page.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0);
    boxes=await page.$$('input[type="checkbox"]');
    assert.equal(await boxes[0].evaluate(b=>b.checked),false);
    await boxes[0].click();
    const revoked=await page.evaluate(()=>window.revoked.length);
    await page.evaluate(()=>window.mount('property-b'));
    await page.waitForFunction(()=>window.calls.some(c=>c.url.includes('property-b')));
    assert.equal(await page.$('img[src^="blob:"]'),null);
    assert.ok(await page.evaluate(()=>window.revoked.length)>revoked,'context change revokes private preview');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test('owner guidance matches available actions and saved fields, broker proposals require real details in English and Sinhala',async()=>{
  const bundle=await build({write:false,bundle:true,format:'iife',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"','import.meta':'{}'},
    plugins:[{name:'fixture',setup(builder){
      builder.onResolve({filter:/\/(accessModel|mssqlApiClient|useAuth)(\.js)?$/},args=>({path:args.path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
        export const useAuth=()=>({user:{id:'user'},membership:{status:'active',tenant_id:'tenant'}});
        export const isAdministrator=()=>true;
        let stored={countryCode:'LK',optedOut:false,headline:'Home for rent',locationLabel:'Sri Lanka'};
        export async function requestMssqlApi(url,options={}){
          if(url.endsWith('/media'))return window.photos;
          if(url.endsWith('/pilot-preview'))return {eligible:true,publicPreview:{country:'LK',title:stored.headline,
            location:stored.locationLabel,monthlyRent:45000,currency:'LKR'}};
          if(options.method==='PATCH'){
            if(window.rejectSave)throw Error('Save failed');
            stored=options.body;
          }
          return stored;
        }`}));}}],
    stdin:{loader:'jsx',resolveDir:path.resolve('.'),contents:`
      import {createRoot} from 'react-dom/client';
      import Visibility from './src/components/properties/PropertyPublicVisibility.jsx';
      import Broker from './src/components/broker/HomeAppointments.jsx';
      const root=createRoot(document.querySelector('main'));
      const items=[{id:'test',revision:'rev',expires:'2027-03-01T12:00:00Z',status:'invited',title:'Home for rent',area:'Sri Lanka',fee:45000,rent:45000}];
      window.showBroker=()=>root.render(<Broker owner={false} placements={{items}} submit={data=>{window.sent=data}}/>);
      let counter=0;
      window.owner=(canPrepare,canReview,status)=>{
        window.photos={photos:[{imageIndex:0}],canPrepare,canReview,prepared:status?
          [{status,imageIndex:0,mediaId:'photo',altText:'Garden'}]:[]};
        root.render(<Visibility key={++counter} propertyId="fixture" monthlyRent={45000}/>);
      };
    `}});
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  try{
    for(const lang of ['en','si']){
      const tab=await browser.newPage(),si=lang==='si';
      tab.setDefaultTimeout(10000);
      await tab.setContent('<html lang="'+lang+'"><main></main></html>');
      await tab.addScriptTag({content:bundle.outputFiles[0].text});
      const waitHelp=text=>tab.waitForFunction(s=>document.querySelector('[data-listing-help]')?.textContent.includes(s),{},text);
      const input=async(selector,value)=>{
        await tab.$eval(selector,el=>el.select());await tab.keyboard.press('Backspace');await tab.keyboard.type(value);
      };
      const off=si?'පසුව නැවත උත්සාහ':'Try again later';
      await tab.evaluate(()=>window.owner(false,false));await waitHelp(off);
      assert.equal((await tab.$$('div[aria-labelledby="photo-review-title"] button')).length,0);
      assert.equal(await tab.$('[data-listing-help] a[href="#photo-review-title"]'),null);
      await tab.evaluate(()=>window.owner(true,false));await tab.waitForSelector('[data-listing-help] a[href="#photo-selection"]');
      await tab.evaluate(()=>window.owner(true,false,'withheld'));await waitHelp(off);
      await tab.evaluate(()=>window.owner(false,true,'withheld'));await tab.waitForSelector('[data-listing-help] a[href="#photo-review-title"]');
      await tab.evaluate(()=>{window.rejectSave=true;window.owner(true,true,'ready');});
      await tab.waitForFunction(()=>document.querySelector('div[aria-labelledby="photo-review-title"]')?.textContent.includes('Approved'));
      const title=si?'කාමර දෙකක නිවසක්':'Two-bedroom flat',area=si?'ගාල්ල':'Galle';
      await input('#public-title',title);await input('#public-location',area);
      const done=si?'අනුමත ඡායාරූපයක් ඇත':'approved photo are included';
      await waitHelp(si?'තවම සුරැකී නැත':'unsaved changes');
      await tab.click('section > button');await waitHelp(si?'නැවත සුරකින්න':'Try saving again');
      assert.equal(await tab.$eval('[data-listing-help]',(e,d)=>e.innerText.includes(d),done),false);
      assert.equal(await tab.$eval('#public-location',el=>el.value),area);
      await tab.evaluate(()=>{window.rejectSave=false;});await tab.click('section > button');await waitHelp(done);
      await tab.evaluate(()=>window.showBroker());await tab.waitForSelector('[data-accept-home]');
      for(const [headline,location] of [['Home  for rent',area],['කුලියට නිවසක්',area],[title,'Sri  Lanka'],
        [title,'ශ්‍රී ලංකාව'],[title,'-'],[title,'contact@example.invalid']]){
        await input('[name=headline]',headline);await input('[name=area]',location);await tab.click('[data-accept-home]');
        assert.equal(await tab.evaluate(()=>window.sent),undefined);
      }
      await input('[name=headline]',title);await input('[name=area]',area);await tab.click('[data-accept-home]');
      assert.deepEqual(await tab.evaluate(()=>window.sent),{action:'acceptHome',id:'test',revision:'rev',headline:title,locationLabel:area});
      await tab.evaluate(()=>window.owner(true,true,'ready'));await waitHelp(done);
      assert.equal(await tab.$eval('#public-title',el=>el.value),title);
      await tab.close();
    }
  }finally{await browser.close();}
});
