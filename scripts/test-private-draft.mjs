import assert from 'node:assert/strict';

export async function draftScreens(route,open,wait,click,errors) {
  const root='[data-private-practice]';
  const read=root+' .lk-check input';
  const approve=root+' button.lk-primary';
  const openRoute=async(who,width)=>{
    const page=await open(who,width);
    const select=root+' select';
    await page.waitForSelector(select+':enabled');
    if(route==='notary') {await page.select(select,route);}
    await page.waitForFunction((selector,value)=>document.querySelector(selector)?.value===value,{},select,route);
    return page;
  };
  const check=async(page,version)=>{
    await page.bringToFront();
    await wait(page,'Practice agreement · Version '+version);
    await page.waitForSelector(read,{visible:true});
    assert.equal(await page.$$eval('.lk-contract h4',els=>els.length),9);
    assert.equal(await page.$eval(approve,e=>e.disabled),true);
    const text=await page.$eval('.lk-contract',el=>el.innerText);
    for(const part of ['48,000','100,000','first month',route==='simple'?'simple agreement':'external notary']) {
      assert.ok(text.includes(part),part);
    }
    assert.ok(await page.$eval(root,el=>el.scrollWidth<=el.clientWidth+1));
  };
  const confirm=async(page,label)=>{
    await page.focus(read);await page.keyboard.press('Space');
    await page.waitForSelector(approve+':enabled');
    await click(page,label);
  };
  const request=async(page,choice)=>{
    await click(page,'Request a change');
    const radio=root+' input[name=draftChange][value='+choice+']';
    await page.waitForSelector(radio,{visible:true});
    assert.ok(await page.$eval(root,el=>el.scrollWidth<=el.clientWidth+1));
    await page.focus(radio);await page.keyboard.press('Space');
    await click(page,'Send request to Saman');
    await wait(page,'Waiting for Saman');
    assert.equal(await page.$(read),null);
  };
  const revise=async(broker,phrase)=>{
    await wait(broker,phrase);
    assert.equal(await broker.$('.lk-contract'),null);
    await click(broker,'Prepare the revised draft for Maya');
    await wait(broker,'Waiting for Maya');
  };
  const owner=await openRoute('maya',320);
  await check(owner,1);
  await click(owner,'සිංහල');
  await wait(owner,'අලුත්වැඩියා');
  assert.equal(await owner.$eval(root,e=>e.lang),'si');
  assert.equal(await owner.$$eval('.lk-contract h4',els=>els.every(el=>/[අ-ෆ]/.test(el.innerText))),true);
  assert.ok(await owner.$eval(root,e=>e.scrollWidth<=e.clientWidth+1));
  await click(owner,'English');
  await request(owner,'due');
  const broker=await openRoute('saman',390);
  await revise(broker,'Rent due on the 5th');
  await owner.bringToFront();
  await click(owner,'Refresh progress');
  await check(owner,2);
  await confirm(owner,'Approve version 2 and share with Ravi');
  await wait(owner,'Waiting for Ravi');
  const renter=await openRoute('ravi',1280);
  await check(renter,2);
  await request(renter,'repairs');
  await broker.bringToFront();
  await click(broker,'Refresh progress');
  await revise(broker,'Repair limit of Rs. 3,500');
  await owner.bringToFront();
  await click(owner,'Refresh progress');
  await check(owner,3);
  await confirm(owner,'Approve version 3 and share with Ravi');
  await wait(owner,'Waiting for Ravi');
  await renter.bringToFront();
  await click(renter,'Refresh progress');
  await check(renter,3);
  await click(renter,'සිංහල');
  await wait(renter,'රු. 3,500');
  await confirm(renter,'3 වන පිටපත අනුමත කරන්න');
  await wait(renter,'සමන් · තැරැව්කරු');
  await renter.waitForFunction(()=>document.querySelector('[data-private-practice] [role=status] h3')?.innerText.includes('සමන්'));
  assert.equal(await renter.$(read),null);
  const refresh=async page=>{
    await page.bringToFront();
    const lang=await page.$eval(root,el=>el.lang);
    await click(page,lang==='si'?'ප්‍රගතිය නැවත බලන්න':'Refresh progress');
  };
  const waitingForSigner=async(page,name,si=false)=>{
    await page.waitForFunction((selector,person)=>document.querySelector(selector)?.innerText.includes(person),
      {},root+' [role=status] h3',name);
    await wait(page,(si?'ඊළඟ වාරය · ':'Waiting for ')+name);
    const message=await page.$eval(root+' .lk-next',el=>el.innerText);
    assert.ok(message.startsWith(name+(si?' ':' needs to sign')),message);
    assert.equal(message.includes(si?'නොතාරිස්':'external notary'),route==='notary');
    assert.equal(await page.$(approve),null);
    assert.ok(await page.$eval(root,el=>el.scrollWidth<=el.clientWidth+1));
  };
  await refresh(broker);
  await wait(broker,'Arrange signing with Maya and Ravi.');
  const plan=page=>page.$eval(root+' [data-signing-plan]',el=>el.innerText);
  const suggestion=await plan(broker);
  assert.match(suggestion,/Starts when Saman confirms/);
  assert.ok(suggestion.includes(route==='notary'?'Sample notary’s office':'Sample home'));
  await click(broker,'Arrange practice signing');
  await waitingForSigner(broker,'Maya');
  const scheduled=await plan(broker);
  assert.match(scheduled,/\d{4}.*Sri Lanka time/);
  await click(broker,'සිංහල');
  await waitingForSigner(broker,'මායා',true);
  assert.match(await plan(broker),/ශ්‍රී ලංකා වේලාව/);
  await refresh(renter);
  await waitingForSigner(renter,'මායා',true);
  await refresh(owner);
  await wait(owner,'Your turn · Maya');
  assert.equal(await plan(owner),scheduled);
  await click(owner,'Record my practice signature');
  await waitingForSigner(owner,'Ravi');
  await owner.click(root+' details:last-of-type summary');
  const history=await owner.$eval(root+' ol',el=>el.innerText);
  assert.ok(history.includes('Practice signature recorded'));
  assert.ok(!history.includes('Record my practice signature'));
  await refresh(broker);
  await waitingForSigner(broker,'රවි',true);
  await click(broker,'English');
  await waitingForSigner(broker,'Ravi');
  await refresh(renter);
  await wait(renter,'මගේ ආදර්ශ අත්සන සටහන් කරන්න');
  assert.equal(await renter.$eval(approve,el=>el.innerText),'මගේ ආදර්ශ අත්සන සටහන් කරන්න');
  console.log('PRIVATE_SIGNING_BROWSER=PASS '+route+' broker_waits owner_signs renter_next history English Sinhala');
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_DRAFT_BROWSER=PASS '+route+' owner_return renter_return revised_terms fresh_consent keyboard mobile desktop English Sinhala');
}

// Start with only the owner's signature, after the draft checks above.
export async function handoverScreens(route,open,wait,click,errors) {
  const root='[data-private-practice]';
  const participant=async(who,width)=>{
    const page=await open(who,width);
    await page.waitForSelector(root+' select:enabled');
    if (route==='notary') {await page.select(root+' select',route);}
    return page;
  };
  const refresh=async page=>{
    await page.bringToFront();
    await click(page,'Refresh progress');
  };
  const fit=async page=>assert.ok(await page.$eval(root,el=>el.scrollWidth<=el.clientWidth+1));
  const owner=await participant('maya',320);
  const renter=await participant('ravi',390);
  await wait(renter,'Record my practice signature');
  await click(renter,'Record my practice signature');
  if (route==='notary') {
    await wait(renter,'Maya needs to submit the complete notarised copy');
    await refresh(owner);
    await click(owner,'Submit sample copy');
    await wait(owner,'One page is missing. Include the missing page');
    assert.equal(await owner.$eval(root+' button.lk-primary',el=>el.innerText),'Resubmit complete sample copy');
    await click(owner,'සිංහල');
    await wait(owner,'එක් පිටුවක් අඩුයි.');
    await fit(owner);
    await refresh(renter);
    await wait(renter,'Maya needs to resubmit the full notarised copy');
    assert.equal(await renter.$(root+' button.lk-primary'),null);
    await owner.bringToFront();
    await click(owner,'සම්පූර්ණ ආදර්ශ පිටපත නැවත යවන්න');
    await wait(owner,'ඊළඟ වාරය · රවි');
    await click(owner,'English');
    await refresh(renter);
  }
  await click(renter,route==='simple'?'Add sample deposit slip':'Add both sample slips');
  await wait(renter,'Maya needs to confirm receipt of the Rs. 100,000 deposit.');
  await refresh(owner);
  await click(owner,'Confirm sample deposit');
  if(route==='notary') {await click(owner,'Confirm sample rent');}
  else {await wait(owner,'I gave Ravi the practice keys');assert.doesNotMatch(await owner.$eval(root,el=>el.innerText),/Confirm sample rent/);}
  await click(owner,'I gave Ravi the practice keys');
  await wait(owner,'Ravi needs to confirm receiving the keys.');
  await refresh(renter);
  await wait(renter,'Confirm that you received the keys from Maya.');
  await click(renter,'I received the practice keys');
  await wait(renter,'Maya needs to confirm handing over the keys.');
  assert.equal(await renter.$(root+' .lk-warning'),null);
  assert.equal(await renter.$('[data-fee-stage]'),null);
  await refresh(owner);
  await wait(owner,'Ravi confirmed receiving the keys.');
  await wait(owner,'Complete practice handover');
  const warning=()=>owner.$eval(root+' .lk-warning',el=>el.innerText);
  assert.match(await warning(),/due to Saman.*Rs. 50,000.*No money will move/);
  await fit(owner);
  await click(owner,'සිංහල');
  await wait(owner,'ආදර්ශ යතුරු භාරදීම අවසන් කරන්න');
  assert.match(await warning(),/සමන්.*රු. 50,000/);
  await fit(owner);
  await click(owner,'English');
  await click(owner,'Complete practice handover');
  await wait(owner,'Both confirmed key handover');
  await wait(owner,'Add a bank transfer slip');
  const summary=page=>page.$eval(root+' [data-handover-receipts]',el=>el.innerText);
  const english=await summary(owner);
  assert.match(english,/100,000/);
  assert.equal(english.includes('48,000'),route==='notary');
  assert.match(english,route==='simple'?/not required before handover/:/checked separately/);
  await click(owner,'සිංහල');
  await wait(owner,'දෙදෙනාම යතුරු භාරදීම තහවුරු කළා');
  const sinhala=await summary(owner);
  assert.match(sinhala,/100,000/);
  assert.equal(sinhala.includes('48,000'),route==='notary');
  assert.match(sinhala,route==='simple'?/අවශ්‍ය වුණේ නැහැ/:/වෙන වෙනම බැලුවා/);
  await click(owner,'English');
  assert.equal(await owner.$(root+' .lk-warning'),null);
  await refresh(renter);
  await wait(renter,'Both confirmed key handover');
  assert.equal(await summary(renter),english);
  assert.equal(await renter.$('[data-fee-stage]'),null);
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_HANDOVER_BROWSER=PASS '+route+' renter_receipt fee_disclosure owner_only English Sinhala');
}
