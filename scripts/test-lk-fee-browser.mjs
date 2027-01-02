// Reuse the isolated Vite browser. Only the data and bank photo are fictional.
import assert from 'node:assert/strict';
import {balance,caseView,reviewChange,reviewerActions} from '../src/api/enquiries/feeProtection.js';
import {handoverView,advanceHandover} from '../src/api/enquiries/homeHandover.js';

export async function feeScreens({browser,origin,errors}){
  for(const lang of ['en','si']){
    const page=await browser.newPage();
    await page.setViewport({width:360,height:800});
    page.on('pageerror',e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request',r=>r.url().startsWith(origin+'/')||r.url().startsWith('data:')?r.continue():r.abort());
    const now=Date.UTC(2027,0,1);
    const f={title:'Lake house',name:'Sample Broker',authorised:true,ready:true,agreement:'sample',required:true,rent:50000,deposit:100000};
    let s={handed:now,fee:50000,version:4},role;
    await page.exposeFunction('feeFixture',async body=>{
      if(role==='admin'){
        if(!body){return {admin:true};}
        const details=caseView(s,now);
        if(!body.body){
          assert.equal(body.path,'/fee-reviews?offset=0');
          return {items:[details]};
        }
        const request=body.body;
        assert.equal(request.id,details.id);
        if(request.action==='inspect'){
          return {id:details.id,details,revision:s.version,actions:reviewerActions(s,'staff',now),remaining:balance(s),amount:s.fee,credits:s.credits};
        }
        assert.equal(request.revision,s.version);
        s=reviewChange(s,'staff','Alex',request.action,request.data,now);
        return {saved:true};
      }
      if(body){
        s=advanceHandover(f,s,role,body,now);
      }
      return handoverView(f,s,role,now);
    });
    const open=async person=>{
      role=person;
      await page.goto(origin+'/test-fee?lang='+lang+'&role='+role,{waitUntil:'domcontentloaded'});
      await page.waitForSelector(role==='admin'?'[data-fee-reviews]':'[data-service-rating]');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    };
    const rate=async()=>{
      await page.select('[data-service-rating] select','4');
      await page.click('[data-rate]');
      await page.waitForSelector('[data-service-rating] [role=status]');
    };
    const attach=async selector=>{
      await page.$eval(selector+' input[type=file]',async (input,name)=>{
      const canvas=document.createElement('canvas');
      canvas.width=480;canvas.height=260;
      const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,480,260);
      ctx.fillStyle='black';ctx.fillText('FICTIONAL TX-201 '+name,42,40);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
      const dt=new DataTransfer();dt.items.add(new File([blob],'proof.jpg',{type:'image/jpeg'}));
      input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      },selector);
      await page.waitForSelector(selector+' [data-send-slip]:enabled');
    };
    await open('broker');
    await page.click('[data-claim-form] summary');
    await page.type('[data-claim-form] textarea','Checked the period up to 31 December');
    await attach('[data-claim-form]');
    await page.click('[data-unpaid]');
    await page.waitForSelector('[data-case-stage=waiting]');
    await rate();
    assert.equal(s.brokerScore,4);
    await open('renter');
    assert.equal(await page.$('[data-fee],[data-case-stage],[data-unpaid],[data-trial]'),null);
    await rate();
    assert.equal(s.renterScore,4);
    await open('owner');
    await page.click('[data-ack]');
    await page.waitForSelector('[data-ack]',{hidden:true});
    await page.click('[data-slip-form] summary');
    await page.$eval('[data-slip-form] [name=amount]',e=>e.select());
    await page.keyboard.type('20000');
    await page.type('[data-slip-form] [name=reference]','TX-201');
    await attach('[data-slip-form]');
    await page.click('[data-slip-form] [data-send-slip]');
    await page.waitForSelector('[data-fee=checking]');
    assert.equal(s.submitted,20000);assert.ok(!s.receipt);
    await open('broker');
    assert.equal(await page.$('[data-view-slip]'),null);
    await page.click('[data-bank-credit] summary');
    await page.$eval('[data-bank-credit] [name=creditedOn]',e=>{e.value='2026-12-31';});
    await attach('[data-bank-credit]');
    await page.waitForSelector('[data-credit]');await page.click('[data-credit]');
    await page.waitForSelector('[data-fee=partial]');
    const summary=await page.$eval('[data-fee]',e=>e.innerText);
    assert.match(summary,/20,000/);assert.match(summary,/30,000/);
    assert.match(summary,lang==='si'?/ඉතිරි/:/Still due/);
    await open('admin');
    await page.click('[data-fee-reviews] > button');
    await page.waitForSelector('[data-inspect]');
    await page.click('[data-inspect]');
    await page.waitForSelector('select[name=decision]');
    await page.select('select[name=decision]','claim');
    await page.click('[data-fee-reviews] button[type=submit]');
    await page.waitForSelector('[data-inspect]');
    assert.equal(s.dispute.assigned,'Alex');
    await open('owner');
    assert.match(await page.$eval('[data-case-stage]',el=>el.innerText),/Alex/);
    await rate();
    await open('renter');
    assert.doesNotMatch(await page.$eval('body',e=>e.innerText),/TX-201|30,000|20,000|commission|තැරැව් ගාස්තුව/i);
    await page.close();
    console.log('LK_FEE_BROWSER=PASS '+lang+' unpaid_case masked_proof partial_credit reviewer_assignment private_renter three_reviews');
  }
}
