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
