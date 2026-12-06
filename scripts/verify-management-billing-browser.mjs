import {build,preview} from 'vite';
import {tmpdir} from 'node:os';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const output=process.env.BILLING_SCREENSHOT_DIR || '/tmp/khrental-management-billing-screens';
const outDir=fs.mkdtempSync(path.join(tmpdir(),'kh-billing-fixtures-'));
let browser,server;
try{
 const config={configFile:false,logLevel:'error',plugins:[react()],build:{outDir,rollupOptions:{
   input:{billing:'tests/fixtures/management-billing/index.html',security:'tests/fixtures/security/index.html',sanitizer:'src/utils/sanitizeHtml.js'},
   preserveEntrySignatures:'strict',output:{entryFileNames:'assets/[name].js'}
 }}};
 await build(config);
 server=await preview({...config,preview:{host:'127.0.0.1',port:0,strictPort:true}});
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-setuid-sandbox']});
 fs.mkdirSync(output,{recursive:true});
 for(const width of [390,1440]){
  const page=await browser.newPage();
  await page.setViewport({width,height:940});
  const pilotUrl=origin+'/tests/fixtures/management-billing/index.html?screen=customer-comp';
  await page.goto(pilotUrl);
  await page.select('select','first');
  await page.waitForSelector('textarea');
  const accessSelect=await page.$('form select');
  await accessSelect.select('ongoing');
  await page.type('textarea','Complimentary pilot access for initial customer.');
  await page.click('button::-p-text(Save complimentary access)');
  await page.waitForFunction(()=>document.body.innerText.includes('Complimentary access saved for Pilot owner.'));
  assert.match(await page.$eval('body',el=>el.innerText),/Complimentary until revoked/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'customer-complimentary-'+width+'.png')});
  await accessSelect.select('revoke');
  await page.type('textarea','Pilot completed by request.');
  await page.click('button::-p-text(End complimentary access)');
  await page.waitForFunction(()=>document.body.innerText.includes('Complimentary access ended for Pilot owner.'));
  await page.goto(pilotUrl+'-owner');
  await page.waitForSelector('h2');
  assert.match(await page.$eval('body',el=>el.innerText),/Billing never starts automatically/);
  assert.doesNotMatch(await page.$eval('body',el=>el.innerText),/Review payment in Stripe/);
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=annual',{waitUntil:'networkidle2'});
  const click=async value=>page.locator('::-p-text('+value+')').click();
  const fill=async(name,value)=>page.locator('[name="'+name+'"]').fill(value);
  await click('Annual price');await click('Set annual price');
  await fill('base','123.45');
  await page.select('form select','none');
  await fill('issuer','Demo issuer');await fill('collector','Demo agent');await fill('accountRef','BN-TEST');
  await click('Publish annual sandbox price');
  await page.waitForFunction(()=>document.body.innerText.includes('Version 1'));
  await click('Payment register');await page.select('select','11111111-1111-4111-8111-111111111111');
  await fill('invoiceRef','TEST-INV-1');await fill('documentRef','DOC-1');await click('Record issued invoice');
  await fill('invoiceRef','TEST-INV-1');await fill('accountRef','BN-TEST');await fill('bankRef','CREDIT-A');
  await page.$eval('[name="settledOn"]',el=>{el.value='2026-12-04';});
  await fill('amount','23.45');await page.select('[name="currency"]','BND');await fill('evidenceRef','STMT-1');
  await click('Confirm verified credit');
  await page.waitForFunction(()=>/Balance BND\s*100.00/.test(document.body.innerText));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'annual-register-'+width+'.png'),fullPage:true});
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=annual-proof',{waitUntil:'networkidle2'});
  const imagePath=path.join(outDir,'sample-bank-credit.png');
  fs.writeFileSync(imagePath,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBAp5KT4MAAAAASUVORK5CYII=','base64'));
  const sendProof=async()=>{
    const upload=await page.waitForSelector('input[type=file]');
    await upload.uploadFile(imagePath);await click('Send proof to Global Admin');
    await page.waitForFunction(()=>document.body.innerText.includes('Awaiting bank verification.'));
  };
  await sendProof();
  assert.match(await page.$eval('body',el=>el.innerText),/Awaiting verified payment/);
  await page.screenshot({path:path.join(output,'owner-proof-pending-'+width+'.png'),fullPage:true});
  await click('Switch to admin fixture');await click('Review QA-ANNUAL');
  await click('Request a correction');await fill('reason','Please show the complete transfer reference.');await click('Return to owner');
  await page.waitForFunction(()=>document.body.innerText.includes('No proofs awaiting review.'));
  await click('Switch to owner fixture');
  await page.waitForFunction(()=>document.body.innerText.includes('Please show the complete transfer reference.'));
  await sendProof();await click('Switch to admin fixture');await click('Review QA-ANNUAL');
  await fill('invoiceRef','QA-ANNUAL');await fill('accountRef','BN-TEST');await fill('bankRef','CREDIT-FULL');
  await page.$eval('[name="settledOn"]',el=>{el.value='2026-12-04';});await fill('amount','100.00');
  await page.select('[name="currency"]','BND');await fill('evidenceRef','STMT-QA');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'admin-proof-review-'+width+'.png'),fullPage:true});
  await click('Match proof and record bank credit');
  await page.waitForFunction(()=>document.body.innerText.includes('No proofs awaiting review.'));
  await click('Switch to owner fixture');
  await page.waitForFunction(()=>document.body.innerText.includes('Management access is active')&&document.body.innerText.includes('Verified against a bank credit.'));
  assert.equal(await page.$('input[type=file]'),null);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('PASS: owner upload, Global Admin inbox, correction, resubmission, bank verification and management access at '+width+'px');
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=annual-owner',{waitUntil:'networkidle2'});
  await page.waitForFunction(()=>document.body.innerText.includes('Management access is active'));
  assert.match(await page.$eval('body',el=>el.innerText),/Balance due BND\s*0.00/);
  assert.match(await page.$eval('body',el=>el.innerText),/No additional fee based on rent\./);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'annual-owner-'+width+'.png'),fullPage:true});
  for (const [scenario, fee] of [['lk-above', '1,200.00'], ['lk-at-threshold', '0.00']]) {
    await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=annual-owner&scenario='+scenario,{waitUntil:'networkidle2'});
    const text=await page.$eval('article',el=>el.innerText.replace(/\s+/g,' '));
    assert.ok(text.includes('2% on the portion of each dwelling’s agreed monthly rent above LKR 25,000.00, for 12 months · LKR '+fee));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  console.log('PASS: issued annual fee wording with a positive fee, a zero fee at the threshold, and a no-surcharge price at '+width+'px');
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=annual-setup-journey',{waitUntil:'networkidle2'});
  await page.waitForFunction(()=>document.body.innerText.includes('No annual bank-transfer invoice'));
  assert.equal(await page.$('input[type=file]'),null);
  await click('Configure payment methods');
  await fill('payee','Sandbox account holder');await fill('accountRef','BN-TEST');
  await fill('bankName','Test Bank');await fill('accountNumber','TEST-001');
  await (await page.waitForSelector('input[type=file]')).uploadFile(path.resolve('tests/fixtures/management-billing/sandbox-qr.png'));
  await page.waitForFunction(()=>document.querySelector('img[alt="Payment QR preview"]')?.naturalWidth>0);
  await click('Save payment instructions');await page.waitForFunction(()=>document.body.innerText.includes('Payment instructions saved'));
  await page.screenshot({path:path.join(output,'payment-method-setup-'+width+'.png'),fullPage:true});
  await page.select('select','LK');await page.waitForFunction(()=>document.body.innerText.includes('No payment instructions saved'));
  assert.equal(await page.$eval('[name=payee]',input=>input.value),'');
  await click('Open payment register');await page.select('select','11111111-1111-4111-8111-111111111111');
  await fill('invoiceRef','QA-ANNUAL');await fill('documentRef','DOC-1');await click('Record issued invoice');
  await page.waitForFunction(()=>document.body.innerText.includes('Annual invoice recorded.'));
  await click('View as owner');
  await page.waitForFunction(()=>document.querySelector('img[alt="Payment QR for Sandbox account holder"]')?.naturalWidth>0);
  assert.match(await page.$eval('body',el=>el.innerText),/TEST-001/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'owner-bank-qr-proof-'+width+'.png'),fullPage:true});
  await sendProof();await click('Open payment register');await click('Review QA-ANNUAL');
  await fill('invoiceRef','QA-ANNUAL');await fill('accountRef','BN-TEST');await fill('bankRef','TEST-QRCREDIT');
  await page.$eval('[name="settledOn"]',el=>{el.value='2026-12-04';});await fill('amount','123.45');
  await page.select('[name="currency"]','BND');await fill('evidenceRef','QA-STATEMENT');await click('Match proof and record bank credit');
  await page.waitForFunction(()=>document.body.innerText.includes('Bank credit recorded.'));
  await click('View as owner');await page.waitForFunction(()=>document.body.innerText.includes('Management access is active'));
  assert.equal(await page.$('input[type=file]'),null);
  assert.equal(await page.$('img[alt^="Payment QR"]'),null);
  console.log('PASS: bank and QR setup, market isolation, issued invoice, proof and access at '+width+'px');
  await page.close();
  console.log('PASS: annual sandbox pricing, invoice, partial credit and owner receipt at '+width+'px');
 }
 for (const width of [390,1440]) {
  const page=await browser.newPage();
  await page.setViewport({width,height:950});
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=issuers',{waitUntil:'networkidle2'});
  const draft='form[name="draft"]';
  await page.type(draft+' input[placeholder="LK"]','nz');
  await page.type(draft+' input[maxlength="200"]','Example company');
  await page.type(draft+' input[placeholder="US"]','us');
  await page.focus(draft+' button');
  await page.keyboard.press('Enter');
  const schedule='form[name="schedule"]';
  await page.waitForSelector(schedule);
  assert.equal(await page.$eval(schedule+' select',el=>el.value),'fixture-issuer');
  await page.$eval(schedule+' input[type="datetime-local"]',el=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2030-04-01T10:30');
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.type(schedule+' input[maxlength="250"]','Fixture approval');
  await page.focus(schedule+' button');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.body.innerText.includes('Scheduled · 2030-04-01 10:30 UTC · Fixture approval'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,'issuers-'+width+'.png'),fullPage:true});
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=collectors',{waitUntil:'networkidle2'});
  await page.focus('button[aria-controls="sandbox-collector-panel"]');
  await page.keyboard.press('Enter');
  const panel='#sandbox-collector-panel';
  await page.waitForFunction(()=>document.body.innerText.includes('No sandbox collector assignments yet.'));
  assert.equal(await page.$eval(panel+' input[name=market]',el=>el.value),'LK');
  await page.type(panel+' input[name=receivingAccount]','acct_SandboxExample');
  await page.$eval(panel+' input[name=effectiveAt]',el=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2030-04-01T10:30');
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.type(panel+' input[name=approvalReference]','Approved fixture');
  await page.focus(panel+' button[type=submit]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#sandbox-collector-panel li')?.innerText.includes('2030-04-01 10:30 UTC · Approved fixture'));
  const entry=await page.$eval(panel+' li',el=>el.innerText);
  assert.match(entry,/LK · stripe/);
  assert.match(entry,/acct_SandboxExample/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,'collectors-'+width+'.png'),fullPage:true});
  console.log('PASS: keyboard scheduling and dated collector history at '+width+'px');
  await page.close();
 }
 for(const width of [390,1440]){
  const page=await browser.newPage();
  await page.setViewport({width,height:1000});
  await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=local-pricing',{waitUntil:'networkidle2'});
  const visibleText=()=>page.evaluate(()=>document.body.innerText.replace(/\s+/g,' '));
  await page.waitForSelector('#current-price');
  assert.match(await visibleText(),/LKR\s*1,500.+2%/);
  assert.doesNotMatch(await visibleText(),/Save new draft|Registered company name|Enroll for sandbox testing|LKR\s*2,000.00/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'admin-pricing-overview-'+width+'.png'),fullPage:true});
  const rentInput='.pricing-rent-input input';
  const additionalFee=await page.$eval('.pricing-fee-basis',el=>el.parentElement.parentElement.innerText.replace(/\s+/g,' '));
  assert.equal(additionalFee,'Additional management fee 2% of the portion of monthly rent above LKR 25,000 + LKR 500');
  const renewal=()=>page.$eval('.pricing-total dd',el=>el.textContent);
  assert.equal(await renewal(),'LKR 2,000');
  for(const [rent, expected] of [['0','LKR 1,500'],['25000','LKR 1,500'],['25000.25','LKR 1,500.01'],['100,000','LKR 3,000'],['-5','—']]){
    await page.click(rentInput,{clickCount:3});
    await page.keyboard.press('Backspace');
    await page.type(rentInput,rent);
    assert.equal(await renewal(),expected);
  }
  await page.select('.pricing-market select','BN');
  assert.match(await visibleText(),/No published price is in effect for Brunei yet/);
  assert.equal(await page.$(rentInput),null);
  await page.select('.pricing-market select','LK');
  const back=()=>page.click('button::-p-text(Back to pricing overview)');
  await page.click('button::-p-text(Enroll a test workspace)');
  assert.match(await visibleText(),/Enrollment reason/);
  await back();
  assert.match(await page.evaluate(()=>document.activeElement.textContent),/Enroll a test workspace/);
  await page.click('button::-p-text(Manage complimentary access)');
  assert.match(await visibleText(),/No active test workspaces are available/);
  await back();
  await page.click('button::-p-text(Set up billing)');
  assert.match(await visibleText(),/Invoice issuers by market/);
  await back();
  await page.focus('button[aria-controls="price-draft"]');
  await page.keyboard.press('Enter');
  const fee=await page.waitForSelector('input[aria-label="Monthly fee per dwelling (LKR)"]');
  assert.equal(await fee.evaluate(el=>el.value),'1500');
  await fee.click({clickCount:3});
  await fee.type('100');
  await page.select('aside select','fixture');
  await page.focus('aside button');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('aside')?.innerText.includes('Vacant fixture'));
  const text=await page.$eval('aside',el=>el.innerText.replace(/\s/g,' '));
  assert.match(text,/LKR\s*1,700.00/);
  assert.match(text,/Active fixture.+LKR\s*100,000.00 agreed rent/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await back();
  await page.click('button[aria-controls="price-history"]');
  assert.match(await visibleText(),/Scheduled/);
  assert.doesNotMatch(await visibleText(),/Brunei price history|BND/);
  const actions=await page.$$('#price-history li button');
  assert.deepEqual(await Promise.all(actions.map(button=>button.evaluate(el=>el.textContent))),['Preview saved fee','Publish to sandbox']);
  await actions[0].click();
  await page.waitForFunction(()=>document.querySelector('#price-history').innerText.includes('Vacant fixture'));
  await actions[1].focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.body.innerText.includes('Synthetic publication selected: synthetic-lkr-v2'));
  await back();
  await page.click('button[aria-controls="price-draft"]');
  assert.equal(await page.$eval('input[aria-label="Monthly fee per dwelling (LKR)"]',el=>el.value),'100');
  await page.type('#price-draft textarea','Fixture price change decision.');
  await page.click('#price-draft button[type="submit"]');
  await page.waitForSelector('#price-history',{visible:true});
  assert.match(await visibleText(),/Fixture draft saved/);
  await page.screenshot({path:path.join(output,'local-fee-'+width+'.png'),fullPage:true});
  await page.close();
  console.log('PASS: LKR workspace fee preview with vacant and active rent at '+width+'px');
 }
 for(const screen of ['pricing','subscription','complimentary']){for(const width of [390,1440]){
  const page=await browser.newPage();const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewport({width,height:1050});await page.setRequestInterception(true);
  page.on('request',request=>new URL(request.url()).hostname==='127.0.0.1'?request.continue():request.abort());
  await page.goto(`${origin}/tests/fixtures/management-billing/index.html?screen=${screen}`,{waitUntil:'networkidle2'});
  await page.waitForSelector('h1');
  assert.equal(await page.$eval('h1',el=>el.textContent),({pricing:'Management pricing',subscription:'Management subscription',complimentary:'Management access'})[screen]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${screen} must not overflow at ${width}`);
  if(screen==='pricing'){
   await page.click('button[aria-controls="price-draft"]');
   await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Preview price').click());
   await page.waitForFunction(()=>document.body.innerText.includes('$60.00'));
   await page.click('button::-p-text(Back to pricing overview)');
   await page.select('.pricing-market select','BN');
   await page.click('button[aria-controls="price-draft"]');
   await page.waitForFunction(()=>document.body.innerText.includes('Included monthly rent (BND)'));
   const baseFee='input[aria-label="Monthly fee per dwelling (BND)"]';
   assert.equal(await page.$eval(baseFee,input=>input.value),'10.00');
   await page.click(baseFee,{clickCount:3});
   await page.type(baseFee,'12.50');
   await page.waitForFunction(()=>document.body.innerText.includes('Proposed: BND 12.50'));
   assert.equal(await page.evaluate(()=>document.body.innerText.includes('$60.00')),false,'Changing market hides the previous fee preview.');
  }else if(screen==='subscription'){
   assert.equal(await page.$('#checkout-base-fee'),null);
   assert.equal(await page.$('#scheduled-quantity-title'),null,'No scheduled reduction without a pending quantity');
   await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='End subscription at renewal').click());
   await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: cancellation'));
   for(const scenario of ['bn-checkout','bn-unpriced','bn-empty','bn-resume','bn-stale']){
    await page.goto(`${origin}/tests/fixtures/management-billing/index.html?screen=subscription&scenario=${scenario}`,{waitUntil:'networkidle2'});
    const review=await page.waitForSelector('section[aria-labelledby="brunei-review-title"]');
    const text=(await review.evaluate(el=>el.innerText)).replace(/\s+/g,' ');
    assert.doesNotMatch(text,/withholding|\b(?:WHT|VAT|GST|LKR|USD)\b|rent above/i);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    assert.equal(await page.$('button::-p-text(Open sandbox checkout)'),null);
    const pay='button::-p-text(Review payment in Stripe)';
    if(scenario==='bn-unpriced'){
     assert.match(text,/subscription fee is unavailable/i);
     assert.equal(await page.$(pay),null);
     await page.click('button::-p-text(Refresh price)');
     await page.waitForSelector(pay);
    }else if(scenario==='bn-empty'){
     assert.match(text,/Total due today BND\s*0\.00/);
     assert.match(text,/Add a managed dwelling/);
     assert.equal(await page.$(pay),null);
    }else if(scenario==='bn-stale'){
     assert.match(text,/earlier billing change needs review/);
     assert.equal(await page.$(pay),null);
    }else{
     assert.match(text,/Subscription fee BND\s*10\.00 per dwelling per month/);
     assert.match(text,/Total due today BND\s*20\.00 First month for 2 managed dwellings/);
     const action=await page.waitForSelector(pay);
     if(scenario==='bn-checkout'){await page.screenshot({path:path.join(output,`brunei-owner-checkout-${width}.png`)});}
     await action.focus();await page.keyboard.press('Enter');
     await page.waitForFunction(()=>window.checkoutAttempt);
     const attempt=await page.evaluate(()=>window.checkoutAttempt);
     assert.deepEqual(attempt.payload,{inventoryHash:'b'.repeat(64)});
     assert.equal(attempt.resumeId,scenario==='bn-resume'?'previous-checkout':undefined);
    }
   }
   await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=subscription&scenario=lk-checkout-price',{waitUntil:'networkidle2'});
   const review=await page.waitForSelector('button::-p-text(Review payment in Stripe)');
   assert.equal(await page.evaluate(()=>document.querySelector('details').open),false);
   const priceSummary=await page.$eval('dl',el=>el.innerText.replace(/\s+/g,' '));
   assert.match(priceSummary,/Due today LKR\s*3,000.00/);
   assert.match(priceSummary,/Monthly base from renewal LKR\s*3,000.00/);
   await page.click('summary::-p-text(Workspace billing tools and pricing terms)');
   const baseFee=await page.waitForSelector('section[aria-labelledby="checkout-base-fee"]');
   const feeText=(await baseFee.evaluate(el=>el.innerText)).replace(/\s+/g,' ');
   assert.match(feeText,/Sri Lanka price version 2, effective 27 November 2026,? (?:at )?04:30 UTC/);
   assert.match(feeText,/LKR\s*1,500.00 per managed dwelling per month/);
   assert.match(feeText,/before any rent adjustment or applicable tax/);
   assert.match(feeText,/monthly base for 2 dwellings is LKR\s*3,000.00/);
   assert.match(feeText,/current month is billed in full, with no prorated refund or credit for the removal/);
   assert.match(feeText,/If no dwellings remain at renewal, your subscription ends automatically/);
   assert.match(feeText,/at least 30 calendar days’ notice before changing your renewal price/);
   assert.match(feeText,/Any renewal before that notice period ends keeps the previous price/);
   assert.match(feeText,/Support investigates and Finance authorizes any correction, credit or refund through the original payment provider/);
   assert.ok(await baseFee.waitForSelector('a[href="mailto:support@quixo.online"]'));
   await page.click('summary::-p-text(Workspace billing tools and pricing terms)');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   await review.focus();
   await page.screenshot({path:path.join(output,`subscription-lk-checkout-terms-${width}.png`),fullPage:true});
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: checkout'));
   const sandboxButtons=await page.$$eval('main button, h1 ~ button',els=>els.filter(el=>el.offsetWidth>0).map(el=>[el.textContent,el.className]));
   await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=subscription&scenario=lk-live-review',{waitUntil:'networkidle2'});
   assert.equal(await page.$eval('dl',el=>el.innerText.replace(/\s+/g,' ')),priceSummary);
   assert.deepEqual(await page.$$eval('main button, h1 ~ button',els=>els.filter(el=>el.offsetWidth>0).map(el=>[el.textContent,el.className])),sandboxButtons);
   await page.focus('button::-p-text(Review payment in Stripe)');await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: live/checkout'));
   await page.goto(origin+'/tests/fixtures/management-billing/index.html?screen=subscription&scenario=lk-live-renewal',{waitUntil:'networkidle2'});
   await page.evaluate(()=>sessionStorage.removeItem('fixture-live-renewal'));await page.reload();
   await page.click('button::-p-text(Cancel at end of billing period)');
   await page.click('button::-p-text(Keep monthly renewal)');
   assert.equal(await page.evaluate(()=>window.cancelledTerm),undefined);
   await page.click('button::-p-text(Cancel at end of billing period)');
   await page.screenshot({path:path.join(output,'lk-live-cancel-review-'+width+'.png'),fullPage:true});
   await page.focus('button::-p-text(Confirm cancellation)');await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.body.innerText.includes('Renewal is off.'));
   assert.equal(await page.evaluate(()=>window.cancelledTerm.periodEnd),Date.UTC(2027,0,4,4,30)/1000);
   await page.reload({waitUntil:'networkidle2'});
   assert.match(await page.$eval('body',el=>el.innerText),/Renewal is off\. Your subscription ends on 4 January 2027(?: at|,)? 10:00/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:path.join(output,'lk-live-cancel-confirmed-'+width+'.png'),fullPage:true});
   console.log('PASS: owner reviewed, backed out, and confirmed the same renewal date at '+width+'px; reload kept the paid access date.');
   for(const scenario of ['pending','missing-date','invalid-date','applied','cancelled']){
    await page.goto(`${origin}/tests/fixtures/management-billing/index.html?screen=subscription&scenario=${scenario}`,{waitUntil:'networkidle2'});
    const scheduled=await page.$('section[aria-labelledby="scheduled-quantity-title"]');
    if(['applied','cancelled'].includes(scenario)){
     assert.equal(scheduled,null,`${scenario} does not promise a future reduction`);
    }else{
     assert.ok(scheduled);
     const text=await scheduled.evaluate(n=>n.innerText);
     assert.match(text,/from 2 to 1 at your next renewal/);
     assert.match(text,/current period remains billed for 2 dwellings/);
     assert.match(text,/No current-period refund/);
     if(scenario==='pending'){assert.match(text,/6 December 2026 \(UTC\)/);}
     else {assert.match(text,/renewal date is not available yet/);}
     await page.reload({waitUntil:'networkidle2'});
     assert.ok(await page.$('#scheduled-quantity-title'),'Pending reduction survives reload');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.screenshot({path:path.join(output,`subscription-${scenario}-${width}.png`),fullPage:true});
   }
   for(const scenario of ['zero-preview','zero-ending','interrupted-cancellation','staged-stock','staged-stock-failure','cessation-ready','cessation-blocked','cessation-local','cessation-grace','cessation-trial','restore-paid','restore-ending','restore-complimentary','restore-additional','reactivation-dues','reactivation-settled','split-active','split-complimentary']){
    await page.goto(`${origin}/tests/fixtures/management-billing/index.html?screen=subscription&scenario=${scenario}`,{waitUntil:'networkidle2'});
    if(scenario.startsWith('split-')){
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Split into units').click());
     await page.type('form[aria-label^="Split"] input',' A');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Review split').click());
     await page.waitForSelector('form textarea');
     const text=await page.$eval('form[aria-label^="Split"]',el=>el.innerText);
     assert.match(text,/original property and rental history/);
     assert.match(text,scenario==='split-active'?/No immediate charge or proration/:/keeps its existing expiry/);
     await page.type('form textarea','Split for independent management from now.');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirm split').focus());
     await page.screenshot({path:path.join(output,`subscription-${scenario}-review-${width}.png`),fullPage:true});
     await page.keyboard.press('Enter');
     await page.waitForFunction(()=>window.splitPayload?.units.length===2);
     assert.equal(await page.evaluate(()=>window.splitPayload.units[0].unitnumber),'Unit 1 A');
    }else if(scenario.startsWith('reactivation-')){
     const section=await page.$eval('section[aria-labelledby="reactivation-title"]',el=>el.innerText);
     assert.match(section,/no restart fee or charge for the inactive gap/);assert.match(section,/Authorized property history remains available|support/);
     assert.match(section,/LKR\s*1,500\.00/);assert.match(section,/At renewal, the monthly fee also depends on the agreed rent/);
     const disabled=await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Continue to sandbox payment').disabled);
     assert.equal(disabled,scenario==='reactivation-dues');
     if(scenario==='reactivation-dues'){assert.match(section,/LKR\s*3,000\.00 outstanding/);assert.match(section,/Paying arrears alone does not restore paid access/);}
     else{
      assert.match(section,/Previous dues are settled/);assert.match(section,/new checkout payment is confirmed/);
      await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Continue to sandbox payment').focus());await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: reactivation'));
     }
    }else if(scenario==='zero-preview'){
     const confirm=await page.waitForSelector('button');
     assert.ok(confirm);
     const text=await page.$eval('body',el=>el.innerText);
     assert.match(text,/no managed dwellings/);assert.match(text,/current period remains billed with no refund/);
     assert.match(text,/Historical records and renter access are preserved/);
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirm sandbox cancellation at renewal').click());
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: quantity-apply'));
    }else if(scenario==='staged-stock-failure'){
     await page.type('input[maxlength="255"]','Retained draft after response loss');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare dwelling').click());
     await page.waitForFunction(()=>document.body.innerText.includes('Please retry')&&document.querySelector('input')?.value==='Retained draft after response loss');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare dwelling').click());
     await page.waitForFunction(()=>window.stockAttempts?.length===2&&document.querySelector('input'));
     assert.equal(await page.evaluate(()=>window.stockAttempts[0].records[0].payload.id===window.stockAttempts[1].records[0].payload.id),true,'Loading/failure must preserve the prepared identity for retry');
    }else if(scenario.startsWith('restore-')){
     const section=await page.$eval('section[aria-labelledby="restoration-title"]',el=>el.innerText);
     assert.match(section,/nothing is backdated/);
     if(scenario==='restore-additional'){assert.match(section,/prorated from confirmation/);}
     await page.type('textarea','Restore the retained dwelling from today.');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirm restoration').focus());
     await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: stock/restore'));
    }else if(scenario.startsWith('cessation-')){
     assert.match(await page.$eval('body',el=>el.innerText),/Existing records and documents are retained/);
     await page.type('textarea','End fixture management after closing obligations.');
     const disabled=await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirm management cessation').disabled);
     assert.equal(disabled,scenario==='cessation-blocked');
     if(['cessation-grace','cessation-trial'].includes(scenario)){
      const section=await page.$eval('section[aria-labelledby="cessation-title"]',el=>el.innerText);
      assert.match(section,/no new charge or credit is created/);
      if(scenario==='cessation-grace'){assert.match(section,/retries keep their original amounts/);}
      else{assert.match(await page.$eval('body',el=>el.innerText),/existing trial does not grant management access/);}
     }
     if(scenario==='cessation-local'){
      const section=await page.$eval('section[aria-labelledby="cessation-title"]',el=>el.innerText);
      assert.match(section,/subscription and existing invoices will not change/);assert.doesNotMatch(section,/subscription will end at renewal|lower billed quantity/);
     }
     if(scenario!=='cessation-blocked'){
      await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirm management cessation').focus());
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: stock/cessation'));
     }else {assert.match(await page.$eval('body',el=>el.innerText),/Close or cancel the remaining tenancy/);}
    }else if(scenario==='staged-stock'){
     assert.match(await page.$eval('body',el=>el.innerText),/stays private and unavailable for tenancy until billing is confirmed/);
     assert.match(await page.$eval('body',el=>el.innerText),/Awaiting billing confirmation/);
     await page.type('input[maxlength="255"]','Second prepared home');
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare dwelling').focus());
     await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: stock/prepare'));
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Withdraw prepared additions').focus());
     await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: stock/withdraw'));
    }else if(scenario==='interrupted-cancellation'){
     assert.match(await page.$eval('body',el=>el.innerText),/This check does not repeat the change/);
     await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Check cancellation result').focus());
     await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture action: reconcile-cancellation'));
    }else{
     assert.match(await page.$eval('body',el=>el.innerText),/Add managed dwellings before choosing to renew again/);
     assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Keep subscription renewing')),false);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.screenshot({path:path.join(output,`subscription-${scenario}-${width}.png`),fullPage:true});
   }
  }else{
   const selects=await page.$$('select');
   await selects[1].select('revoke');
   assert.equal(await page.$('input[type="datetime-local"]'),null,'Revocation does not require an expiry');
   await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Revoke complimentary access').click());
   await page.waitForFunction(()=>document.body.innerText.includes('Fixture access saved: revoke'));
   await selects[1].select('fixed');
   assert.ok(await page.$('input[type="datetime-local"]'),'Fixed-term access visibly requires an expiry');
  }
  assert.deepEqual(errors,[]);
  await page.screenshot({path:path.join(output,`${screen}-${width}.png`),fullPage:true});
  await page.close();console.log(`PASS: rendered ${screen} at ${width}px, no page error or viewport overflow`);
 }}
 for(const screen of ['document','editor']){for(const width of [390,1440]){
  const page=await browser.newPage();await page.setViewport({width,height:1000});
  await page.setRequestInterception(true);
  page.on('request',r=>new URL(r.url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto(`${origin}/tests/fixtures/security/index.html?screen=${screen}`,{waitUntil:'networkidle2'});
  await page.waitForFunction(()=>document.body.innerText.includes('Preserved legal wording'));
  assert.equal(await page.evaluate(()=>window.attackCount),0,'Stored event/script payloads must not execute');
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#root *')].some(el=>
    [...el.attributes].some(a=>/^on/i.test(a.name)||/javascript:/i.test(a.value)))),false);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('td')].some(n=>n.textContent==='500')),true,'Legal tables survive');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:path.join(output,`security-${screen}-initial-${width}.png`),fullPage:true});
  const cases=await page.evaluate(async()=>{
   const {sanitizeHtml}=await import('/assets/sanitizer.js');
   const attacks=['<img src=x onerror="window.attackCount++">','<svg><g onload="window.attackCount++"></g></svg>',
    '<math><mtext><table><mglyph><style><!--</style><img title="--><img src=x onerror=window.attackCount++>">',
    '<a href="jav&#x61;script:window.attackCount++">click</a>','<iframe srcdoc="<script>parent.attackCount++</script>"></iframe>',
    '<form id=location><input name=href value=javascript:alert(1)></form>'];
   for(const attack of attacks){
    const box=document.createElement('div');box.innerHTML=sanitizeHtml(attack);document.body.append(box);
    if(box.querySelector('script,iframe,svg,math,form,input')||[...box.querySelectorAll('*')].some(el=>[...el.attributes].some(a=>/^on/i.test(a.name)||/javascript:/i.test(a.value)))){return false;}
    box.remove();
   }return true;
  });assert.equal(cases,true,'Encoded, namespaced, mutation and clobbering payloads are removed');
  await page.evaluate(()=>window.updateSecurityContent('<h2>Updated agreement wording</h2><p><em>Updated retained wording</em></p><img src=x onerror="window.attackCount++">'));
  await page.waitForFunction(()=>document.body.innerText.includes('Updated retained wording'));
  assert.equal(await page.evaluate(()=>window.attackCount),0,'Updated editor and document content remains sanitized');
  await page.screenshot({path:path.join(output,`security-${screen}-${width}.png`),fullPage:true});
  await page.close();console.log(`PASS: actual ${screen} initial/update HTML, stored/encoded/mutation XSS denials and preserved formatting at ${width}px`);
 }}
}finally{await browser?.close();if(server){await server.close();}fs.rmSync(outDir,{recursive:true,force:true});}
