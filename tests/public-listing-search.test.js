import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import puppeteer from 'puppeteer';
import {buildMarketLanguages} from '../scripts/market-languages/build.mjs';

const files=['styles.css','review.css','assets/market-languages.css','assets/rental-guides.css',
  'assets/public-listing-client.mjs','assets/market-copy.mjs','assets/rental-market.mjs'];
const html={'/lk/search/':readFileSync('marketing/lk/search/index.html','utf8')};
buildMarketLanguages('marketing',JSON.parse(readFileSync('scripts/rental-guide-content.json','utf8')),(file,content)=>{
  if(file.endsWith('/search/index.html')){html[file.replace('index.html','')]=content;}
});

test('Real search pages keep filters through retries, find an older home and append once on mobile and desktop',async()=>{
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  const origin='https://example.invalid';
  const headers={'Access-Control-Allow-Origin':origin};
  const homes=Array.from({length:51},(_,i)=>({id:randomUUID(),country:'LK',title:'Rental '+i,
    category:'residential',location:i===50?'Galle':'Colombo',monthlyRent:45000,images:[]}));
  try{
    assert.equal(Object.keys(html).length,3);
    for(const [path,body] of Object.entries(html)){
      const tab=await browser.newPage();
      tab.setDefaultTimeout(10000);
      await tab.setViewport({width:path==='/lk/search/'?1280:360,height:820});
      const errors=[],requests=[];
      tab.on('pageerror',e=>errors.push(e.message));
      await tab.setRequestInterception(true);
      let fail=true;
      tab.on('request',request=>{
        const url=new URL(request.url());
        if(url.origin===origin&&url.pathname===path){
          return request.respond({contentType:'text/html; charset=utf-8',body});
        }
        if(url.origin===origin&&files.includes(url.pathname.slice(1))){
          return request.respond({contentType:url.pathname.endsWith('.css')?'text/css':'application/javascript',
            body:readFileSync('marketing'+url.pathname)});
        }
        if(url.origin!=='https://app.quixo.homes'||url.pathname!=='/api/public-listings'){return request.abort();}
        const params=Object.fromEntries(url.searchParams);
        requests.push(params);
        if(params.after&&fail){
          fail=false;return request.respond({status:429,headers,body:'{}'});
        }
        const rows=homes.filter(h=>!params.location||params.location===h.location);
        const start=params.after?rows.findIndex(h=>h.id===params.after)+1:0;
        const data=rows.slice(start,start+50);
        return request.respond({headers,contentType:'application/json',
          body:JSON.stringify({country:'LK',data,...(start+data.length<rows.length?{next:data.at(-1).id}:{})})});
      });
      const search=origin+path+'?type=residential&maxRent=45000';
      await tab.goto(search+'&location=Galle&privateToken=never');
      await tab.waitForSelector('.listing h3');
      assert.equal(await tab.$('.catalog-more'),null);
      assert.deepEqual(requests[0],{country:'LK',type:'residential',maxRent:'45000',location:'Galle'});
      assert.deepEqual(await tab.$$eval('.listing h3',els=>els.map(e=>e.textContent)),['Rental 50']);
      await tab.goto(search);
      await tab.waitForSelector('.catalog-more',{visible:true});
      const original=await tab.$eval('.catalog-more',el=>el.innerText);
      if(path!=='/lk/search/'){assert.doesNotMatch(original,/Show more/);}
      assert.equal((await tab.$$('.listing')).length,50);
      if(path==='/lk/search/'){
        assert.equal(await tab.$eval('[data-rental-filter-status]',e=>e.textContent),'Showing 50 properties');
      }
      await tab.type('[name=location]','Draft');
      await tab.click('.catalog-more');
      await tab.waitForFunction(label=>document.querySelector('.catalog-more').innerText!==label,{},original);
      assert.equal((await tab.$$('.listing')).length,50);
      await tab.focus('.catalog-more');await tab.keyboard.press('Enter');
      await tab.waitForFunction(()=>document.querySelectorAll('.listing').length===51);
      assert.equal(await tab.$eval('[name=location]',e=>e.value),'Draft');
      assert.equal(await tab.$('.catalog-more'),null);
      assert.equal(await tab.evaluate(()=>document.activeElement.querySelector('h3')?.textContent),'Rental 50');
      assert.equal(new Set(await tab.$$eval('.listing h3',els=>els.map(el=>el.textContent))).size,51);
      assert.equal(requests.length,4);
      assert.deepEqual(requests[2],{country:'LK',type:'residential',maxRent:'45000',after:homes[49].id});
      assert.deepEqual(requests[2],requests[3]);
      assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
      assert.deepEqual(errors,[]);
      await tab.close();
    }
  }finally{await browser.close();}
});

test('rent ceiling, delayed pages, photo fallback and temporary detail failures in each language',async()=>{
  const origin='https://example.invalid',headers={'Access-Control-Allow-Origin':origin};
  const details={'/lk/property/':readFileSync('marketing/lk/property/index.html','utf8')};
  buildMarketLanguages('marketing',JSON.parse(readFileSync('scripts/rental-guide-content.json','utf8')),(file,body)=>{
    if(file.endsWith('/property/index.html')){details[file.replace('index.html','')]=body;}
  });
  const homes=Array.from({length:52},(_,i)=>({country:'LK',category:'residential',id:randomUUID(),
    title:'Home '+i,monthlyRent:i===51?45001:45000,location:'Galle',images:[]}));
  const id=homes[0].id;
  const photo=()=>'/api/public-listings/'+id+'/media/'+randomUUID()+'?country=LK';
  const first=photo(),second=photo();
  homes[0].images=[{url:first},{url:'https://example.invalid/never-private'},{url:second,alt:'Second cover'}];
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  try{
    for(const path of Object.keys(html)){
      const tab=await browser.newPage();
      tab.setDefaultTimeout(10000);
      await tab.setViewport({width:path==='/lk/search/'?1280:360,height:820});
      const requests=[],photos=[],errors=[];
      let cover=404,detail=429,enquiries=429,release;
      const held=new Promise(resolve=>{release=resolve;});
      // Advance the timer explicitly after verifying the throttled state.
      await tab.evaluateOnNewDocument(()=>{
        const timer=window.setTimeout;
        window.setTimeout=(fn,ms,...args)=>{
          if(ms===60000){window.finishWait=fn;return 0;}
          return timer(fn,ms,...args);
        };
      });
      await tab.setRequestInterception(true);
      tab.on('pageerror',err=>errors.push(err.message));
      tab.on('request',async request=>{
        const u=new URL(request.url());
        const documentBody=html[u.pathname]||details[u.pathname];
        if(u.origin===origin&&documentBody){return request.respond({contentType:'text/html; charset=utf-8',body:documentBody});}
        if(u.origin===origin&&files.includes(u.pathname.slice(1))){
          return request.respond({contentType:u.pathname.endsWith('.css')?'text/css':'application/javascript',
            body:readFileSync('marketing'+u.pathname)});
        }
        if(u.pathname.includes('never-private')){errors.push('unapproved photo');}
        if(u.origin!=='https://app.quixo.homes'){return request.abort();}
        const send=(status,data)=>request.respond({status,headers,contentType:'application/json',body:JSON.stringify(data)});
        if(u.pathname.includes('/media/')){
          const key=u.pathname+u.search;photos.push(key);
          if(key===first){return send(cover,{});}
          if(key===second){return request.respond({headers,contentType:'image/webp',body:readFileSync('marketing/assets/hero-house.webp')});}
          return request.abort();
        }
        if(u.pathname.endsWith('/enquiry-status')){return send(enquiries,{data:{enquiriesOpen:true}});}
        if(u.pathname.endsWith('/'+id)){return send(detail,{data:homes[0]});}
        if(u.pathname!=='/api/public-listings'){return request.abort();}
        const filters=Object.fromEntries(u.searchParams);requests.push(filters);
        const available=homes.filter(h=>!filters.maxRent||h.monthlyRent<=Number(filters.maxRent));
        if(filters.after){await held;}
        return send(200,filters.after?{country:'LK',data:available.slice(50)}
          :{country:'LK',data:available.slice(0,50),next:available[49].id});
      });
      await tab.goto(origin+path);
      await tab.waitForSelector('img[alt="Second cover"]');
      assert.deepEqual(photos,[first,second]);
      const submit='[data-rental-filters] button[type=submit]';
      await tab.type('[name=maxRent]','1000000000000');await tab.click(submit);
      assert.equal(await tab.$eval('[name=maxRent]',el=>el.validity.customError),true);
      await tab.$eval('[name=maxRent]',el=>el.select());
      await tab.keyboard.type('45000.00');
      await Promise.all([tab.waitForNavigation(),tab.click(submit)]);
      await tab.waitForSelector('.catalog-more',{visible:true});
      assert.equal(requests.at(-1).maxRent,'45000');
      await tab.click('.catalog-more');await tab.type('[name=location]','Gal');
      release();await tab.waitForFunction(()=>document.querySelectorAll('.listing').length===51);
      await tab.keyboard.type('le');
      assert.equal(await tab.$eval('[name=location]',el=>el.value),'Galle');
      assert.equal(requests.at(-1).maxRent,'45000');
      assert.equal(requests.at(-1).after,homes[49].id);
      assert.equal(await tab.$eval('.listing:last-child h3',el=>el.textContent),'Home 50');
      const property=origin+path.replace('search','property')+'?id='+id;
      photos.length=0;cover=429;
      await tab.goto(property);
      await tab.waitForSelector('[data-catalog-retry]:disabled');
      const message=()=>tab.$eval('[data-public-listing-cards] p',el=>el.textContent);
      const busy=await message();
      if(path.includes('/si/')){assert.match(busy,/මිනිත්තුව/);}
      detail=200;
      await tab.evaluate(()=>window.finishWait());await tab.click('[data-catalog-retry]');
      await tab.waitForSelector('[data-enquiry-retry]:disabled');
      assert.equal(await tab.$('a[href*="/enquire?"]'),null);
      enquiries=200;
      await tab.evaluate(()=>window.finishWait());await tab.click('[data-enquiry-retry]');
      await tab.waitForSelector('a[href*="/enquire?"]');
      await tab.waitForFunction(()=>document.querySelector('.media-placeholder')?.textContent);
      assert.deepEqual(photos,[first],'do not cascade after throttling');
      detail=404;await tab.goto(property);await tab.waitForSelector('[data-catalog-retry]:enabled');
      assert.notEqual(await message(),busy);
      assert.equal(await tab.$('a[href*="/enquire?"]'),null);
      assert.deepEqual(errors,[]);
      await tab.close();
    }
  }finally{await browser.close();}
});
