// Disposable SQL + Chromium. No social account, live property, posting or messaging.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs';
import process from 'node:process';
import sharp from 'sharp';
import {createPublicListingsRouter} from '../src/api/publicListings/router.js';
import {verifySafeWebp} from '../src/api/publicListings/media.js';

const images=new Map();
export async function mountPublicMedia(app){
  Object.assign(process.env,{PUBLIC_LISTING_MEDIA_ENABLED:'true',PUBLIC_LISTING_IMAGE_PROCESSOR_READY:'true'});
  for(const name of ['villa','interior']){
    const bytes=await sharp('marketing/assets/residential-'+name+'.webp').resize(768).webp().toBuffer();
    images.set(randomUUID(),bytes);
  }
  // Only storage is substituted. Preserve SQL, derivative validation, expiry and rate limiting.
  app.use('/api/public-listings',createPublicListingsRouter({
    readDerivative:async({mediaId,meta})=>verifySafeWebp(images.get(mediaId.toLowerCase()),meta)
  }));
}

export async function mediaFixtures({q,tenantId,screens}){
  const home=randomUUID();
  await q(`INSERT dbo.properties(id,tenant_id,name,address,country_code,propertytype,status,checklistitems,rentalvalues)
    VALUES(@home,@tenantId,'Private property name','Private lane 44','LK','house','available','[]','{"rent":75000,"bankAccountNumber":"Private digits"}');
    IF NOT EXISTS(SELECT 1 FROM dbo.public_listing_preferences WHERE property_id=@home)
      INSERT dbo.public_listing_preferences(tenant_id,property_id,country_code) VALUES(@tenantId,@home,'LK');
    UPDATE dbo.public_listing_preferences SET opted_out=0,country_code='LK',public_headline=N'Garden house',location_label='Colombo' WHERE property_id=@home;`,
  {home,tenantId});
  const [{listing}]=await q('SELECT public_id AS listing FROM dbo.public_listing_preferences WHERE property_id=@home',{home});
  let i=0;
  for(const [id,bytes] of [...images,[randomUUID(),Buffer.alloc(15)]]){
    const ready=i<2;
    await q(`INSERT dbo.public_listing_media(media_id,listing_public_id,display_order,alt_text,source_sha256,
      derivative_sha256,processor_version,image_bytes,rights_confirmed,privacy_reviewed,media_status)
      VALUES(@id,@listing,@i,'Rental photo',REPLICATE('c',64),@digest,'fixture',@size,@ready,@ready,@state)`,
    {id,listing,i,ready,size:bytes.length,digest:createHash('sha256').update(bytes).digest('hex'),state:ready?'ready':'withheld'});
    i++;
  }
  await screens('media');
  const [row]=await q('SELECT COUNT(*) AS n FROM dbo.property_enquiries WHERE property_id=@home',{home});
  assert.equal(row.n,0);
}

export async function mediaScreens(open,errors){
  const owner=await open('principal',1180);
  const ready=async(page,selector)=>page.waitForSelector(selector,{visible:true});
  const show=async(page,selector)=>{await ready(page,selector);await page.click(selector);};
  const capture=async(page,file)=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),file);
    if(process.env.KIT_SCREEN_DIR){
      const panel=await page.$('[data-kit]')||await page.$('main');
      await panel.screenshot({path:process.env.KIT_SCREEN_DIR+'/'+file+'.png'});
    }
  };
  const option=(page,field,text)=>page.$eval('.ad-form [name='+field+']',(el,value)=>
    Array.from(el.options).find(o=>o.text.includes(value))?.value,text);
  await show(owner,'[data-kit=owner] > summary');
  const listing=await option(owner,'listing','Garden house');
  const broker=await option(owner,'broker','Sample Broker');
  assert.ok(listing&&broker);
  await owner.select('.ad-form [name=listing]',listing);
  await owner.select('.ad-form [name=broker]',broker);
  await capture(owner,'owner');
  await show(owner,'.ad-form button');
  await ready(owner,'[data-kit] .ad-item');
  const page=await open('publisher',360);
  await show(page,'[data-kit=broker] > summary');
  await show(page,'[data-accept-media]');
  await ready(page,'.ad-share .ad-preview');
  await page.waitForFunction(()=>document.querySelector('.ad-photo')?.naturalWidth>0);
  assert.equal(await page.$$eval('.ad-thumbs button',items=>items.length),2);
  await capture(page,'broker');
  const url=await page.$eval('.ad-preview',a=>a.href);
  assert.match(url,/\/api\/public-listings\/ad\/[a-f0-9]{24}$/);
  await page.bringToFront();
  await page.browserContext().overridePermissions(new URL(url).origin,['clipboard-read','clipboard-write','clipboard-sanitized-write']);
  const copy=async(key,success)=>{
    await show(page,'[data-export='+key+']');
    await page.waitForFunction(()=>document.querySelector('.ad-share [role=status]')?.innerText &&
      !document.querySelector('.ad-share [role=status]').innerText.includes('Preparing'));
    assert.ok((await page.$eval('.ad-share [role=status]',el=>el.innerText)).includes(success));
    return page.evaluate(()=>navigator.clipboard.readText());
  };
  assert.equal(await copy('link','Link copied.'),url);
  await show(page,'.ad-share summary');
  await page.select('[data-language]','si');
  const post=await copy('caption','Post copied');
  const sinhalaLink=await page.$eval('.ad-preview',a=>a.href);
  assert.equal(sinhalaLink,url+'?l=si');
  assert.ok(post.includes(sinhalaLink)&&post.includes('75,000')&&post.includes('කුලියට'));
  assert.doesNotMatch(post,/Private|@|agreement/i);
  await show(page,'.ad-thumbs button:nth-child(2)');
  await capture(page,'extras');
  const dir=fs.mkdtempSync((await import('node:os')).tmpdir()+'/lk-export-');
  try{
    const cdp=await page.createCDPSession();
    await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
    for(const [kind,width,height] of [['square',1080,1080],['story',1080,1920],['photo',768],['qr',820,820]]){
      await show(page,'[data-export='+kind+']');
      let file;
      for(let attempt=0;attempt<60&&!file;attempt++){
        await new Promise(r=>setTimeout(r,100));
        file=fs.readdirSync(dir).find(f=>f.endsWith('.png')&&f.includes('-'+kind+'-'));
      }
      assert.ok(file,'Missing '+kind+' export');
      const path=dir+'/'+file;
      const meta=await sharp(path).metadata();
      assert.equal(meta.width,width);if(height){assert.equal(meta.height,height);}
      assert.equal(meta.exif,undefined);
      if(process.env.KIT_SCREEN_DIR){fs.copyFileSync(path,process.env.KIT_SCREEN_DIR+'/'+kind+'.png');}
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
  const visitor=await page.browser().createBrowserContext();
  const landing=await visitor.newPage();
  await landing.setViewport({width:320,height:850});
  assert.equal((await landing.goto(url)).status(),200);
  assert.equal(await landing.$$eval('img',items=>items.length),2);
  assert.match(await landing.$eval('a',a=>a.getAttribute('href')),new RegExp('^/enquire\\?listingId='+listing.toLowerCase()+'&country=LK$'));
  assert.doesNotMatch(await landing.content(),/Private|bankAccountNumber|@example|seeker|source_sha256/i);
  await capture(landing,'public');
  assert.equal((await landing.goto(sinhalaLink)).status(),200);
  assert.equal(await landing.evaluate(()=>document.documentElement.lang),'si');
  assert.match(await landing.$eval('article a',a=>a.innerText),/විමසන්න/);
  assert.equal(await landing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await owner.bringToFront();
  await show(owner,'.ad-item details summary');
  await show(owner,'[data-stop-media]');
  await owner.waitForSelector('.ad-item',{hidden:true});
  assert.equal((await landing.reload()).status(),404);
  assert.doesNotMatch(await landing.content(),/Garden house|Sample Broker|75,000/);
  await page.bringToFront();
  await show(page,'[data-export=link]');
  await page.waitForSelector('.ad-share',{hidden:true});
  assert.deepEqual(errors,[]);
  console.log('LK_MEDIA_BROWSER=PASS owner broker anonymous link captions photos 4_exports withdrawal no_enquiry');
}

// Use another home with no public listing record and exercise
// the actual owner, broker and renter pages with separate authenticated sessions.
export async function placementScreens(open,errors){
  const click=async(page,s)=>{await page.waitForSelector(s,{visible:true});await page.click(s);};
  const choose=async(page,key,name)=>{
    const selector='[data-appoint] select[name='+key+']';
    const value=await page.$eval(selector,(el,text)=>Array.from(el.options).find(o=>o.text.includes(text))?.value,name);
    assert.ok(value,name);await page.select(selector,value);
  };
  const owner=await open('principal',1100);
  await click(owner,'[data-homes=owner] > summary');
  await choose(owner,'property','Hill cottage');
  await choose(owner,'agent','Sample Broker');
  assert.equal(await owner.$eval('[name=fee]',el=>el.value),'48000');
  await click(owner,'[data-appoint] [name=agree]');
  await click(owner,'[data-appoint] button');
  await owner.waitForSelector('[data-home-status=invited]',{visible:true});
  const broker=await open('broker',360);
  await broker.waitForSelector('[data-prepare-home] input[name=area]',{visible:true});
  await broker.$eval('[data-prepare-home] input[name=headline]',el=>el.select());
  await broker.keyboard.type('Two-bedroom flat with parking');
  await broker.type('[data-prepare-home] input[name=area]','Colombo');
  await click(broker,'[data-accept-home]');
  await broker.waitForSelector('[data-home-status=accepted]',{visible:true});
  assert.match(await broker.$eval('[data-homes]',el=>el.innerText),/හිමිකරු/);
  assert.doesNotMatch(await broker.$eval('[data-homes]',el=>el.innerText),/Hill cottage|Never disclose/);
  await owner.bringToFront();
  await click(owner,'[data-homes] .lk-body > button');
  await owner.waitForSelector('[data-publish-home]',{visible:true});
  assert.match(await owner.$eval('.home-task',el=>el.innerText),/Colombo/);
  await click(owner,'[data-publish-home]');
  await owner.waitForSelector('[data-home-status=published]',{visible:true});
  await click(owner,'[data-kit=owner] > summary');
  const link=await owner.$eval('[data-kit] .ad-item a.ad-preview',el=>el.href);
  const landing=await owner.browserContext().newPage();
  await landing.goto(link);
  const listing=await landing.$eval('a',a=>new URL(a.href).searchParams.get('listingId'));
  assert.ok(listing);
  for(const who of ['visitor','visitorSi']){
    if(who==='visitorSi'){await landing.goto(link+'?l=si');}
    const path=await landing.$eval('article a',a=>a.getAttribute('href'));
    assert.equal(path,'/enquire?listingId='+listing+'&country=LK'+(who==='visitorSi'?'&lang=si':''));
    const renter=await open(who,360,path);
    await renter.waitForSelector('.enquiry-consent',{visible:true}).catch(()=>{
      throw new Error('Missing named consent for '+who+' '+JSON.stringify(errors).slice(0,150));
    });
    const text=await renter.$eval('.enquiry-consent',el=>el.innerText);
    assert.match(text,/Sample Broker/);
    assert.match(text,who==='visitor'?/owner/:/හිමිකරු/);
    assert.match(await renter.$eval('.seeker-intro',el=>el.innerText),/Sample Broker/);
    if(who==='visitorSi'){assert.match(await renter.$eval('#enquiry-message-title',el=>el.innerText),/දැනගන්න/);}
    await renter.type('#enquiry-message','Is a visit possible?');
    assert.ok(await renter.$eval('.enquiry-send',el=>el.disabled));
    await click(renter,'.enquiry-consent input');
    const sent=renter.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/property-enquiries'));
    await click(renter,'.enquiry-send');
    const result=await sent;
    assert.equal(result.status(),201,(await result.json()).code);
    assert.ok(await renter.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await owner.bringToFront();
  await click(owner,'.home-task details summary');
  await click(owner,'[data-end-home]');
  await owner.waitForSelector('[data-home-status]',{hidden:true});
  assert.deepEqual(errors,[]);
  console.log('LK_HOME_APPOINTMENT_BROWSER=PASS owner broker approval named_consent english sinhala two_renters stop');
}
