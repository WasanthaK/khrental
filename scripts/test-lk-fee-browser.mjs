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
          return {id:details.id,details,revision:s.version,actions:reviewerActions(s,'staff',now),...(s.dispute.reviewer==='staff'?{
            remaining:balance(s),amount:s.adjustedFee??s.fee,original:s.fee,credits:s.credits||[],
            pending:s.pending,reference:s.reference,submitted:s.submitted}:{})};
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
    const claim=async()=>{
      await open('admin');
      await page.click('[data-fee-reviews] > button');
      await page.waitForSelector('[data-inspect]');
      await page.click('[data-inspect]');
      await page.waitForSelector('select[name=decision]');
      await page.select('select[name=decision]','claim');
      await page.click('[data-fee-reviews] button[type=submit]');
      await page.waitForSelector('[data-inspect]');
      assert.equal(s.dispute.assigned,'Alex');
    };
    await claim();
    await open('owner');
    assert.match(await page.$eval('[data-case-stage]',el=>el.innerText),/Alex/);
    await rate();
    await open('renter');
    assert.doesNotMatch(await page.$eval('body',e=>e.innerText),/TX-201|30,000|20,000|commission|තැරැව් ගාස්තුව/i);
    // A new owner disputes the terms before paying. Both people must get the decision.
    s={handed:now,fee:50000,version:4};
    await open('owner');
    const dispute=async()=>{
      await page.click('[data-open-dispute] summary');
      await page.click('[data-open-dispute] button');
      await page.waitForSelector('[data-case-stage=waiting]');
    };
    await dispute();
    assert.doesNotMatch(await page.$eval('[data-fee]',el=>el.innerText),/Your turn. Pay|බැංකුව හරහා තැරැව්කරුට ගෙවා/);
    await open('broker');
    const reply='[data-case-send=addEvidence]';
    await page.$eval(reply,el=>{el.closest('details').open=true;el.form.elements.note.focus();});
    await page.keyboard.type('We agreed to waive this fee.');
    await page.click(reply);
    await page.waitForSelector('[data-case-stage=review]');
    await claim();
    const decide=async action=>{
      await page.click('[data-inspect]');
      await page.waitForSelector('select[name=decision]');
      await page.select('select[name=decision]',action);
    };
    await decide('adjustFee');
    await page.type('[name=text]','The broker confirmed the waiver.');
    await page.type('[name=newFee]','0');
    await page.click('[data-fee-reviews] button[type=submit]');
    await page.waitForSelector('[data-inspect]');
    for(const person of ['owner','broker']){
      await open(person);
      await page.waitForSelector('[data-fee=adjusted]');
      assert.equal(await page.$('[data-slip-form]'),null);
      assert.ok(!s.receipt&&!s.dispute.appealBy);
      await page.click('[data-finding]');
      await page.waitForSelector('[data-finding]',{hidden:true});
    }
    assert.equal(s.dispute.appealBy,now+7*86400000);
    // Independent verification can confirm the credit without any broker submission.
    s={handed:now,fee:50000,version:4};
    await open('owner');
    await page.click('[data-slip-form] summary');
    await page.type('[data-slip-form] [name=reference]','TX-404');
    await attach('[data-slip-form]');
    await page.click('[data-slip-form] [data-send-slip]');
    await page.waitForSelector('[data-fee=checking]');
    await dispute();
    await claim();
    await decide('verifyCredit');
    await page.type('[name=note]','Verified with a separate credit record.');
    await page.$eval('[name=creditedOn]',el=>{el.value='2026-12-31';});
    await attach('[data-fee-reviews]');
    await page.click('[data-credit]');
    await page.waitForSelector('[data-inspect]');
    assert.equal(s.receipt.confirmedBy,'reviewer');
    assert.equal(s.receipt.reference,'TX-404');
    assert.equal(balance(s),0);
    await page.close();
    console.log('LK_FEE_BROWSER=PASS '+lang+' unpaid_case masked_proof partial_credit reviewer_assignment private_renter three_reviews waiver both_deliveries independent_credit');
  }
}
