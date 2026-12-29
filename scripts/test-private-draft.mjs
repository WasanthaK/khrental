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
  assert.deepEqual(errors,[]);
  console.log('PRIVATE_DRAFT_BROWSER=PASS '+route+' owner_return renter_return revised_terms fresh_consent keyboard mobile desktop English Sinhala');
}
