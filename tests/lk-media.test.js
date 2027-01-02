import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {publicAdvert,publicHome,mediaKitsEnabled,mediaDesk,syncMedia} from '../src/api/enquiries/brokerMedia.js';
import {advertPage} from '../src/api/publicListings/brokerAdvert.js';
import {caption,publicLink} from '../src/components/broker/mediaArt.js';
import {enquiryLoginSearch,enquiryReturnPath} from '../src/utils/enquiryReturnPath.js';
import {linkMatrix} from '../src/components/broker/qr.js';

const flags={LK_BROKER_COORDINATION_ENABLED:'true',LK_BROKER_SCHEMA_READY:'true',
  PROPERTY_RENTAL_OFFERS_SCHEMA_READY:'true',PROPERTY_ENQUIRIES_ENABLED:'true',LK_BROKER_MEDIA_ENABLED:'true'};
const enabled={...flags,PUBLIC_LISTING_MEDIA_ENABLED:'true',PUBLIC_LISTING_IMAGE_PROCESSOR_READY:'true'};
const code='41c1c5d89bc658e8cf59861e',id=randomUUID(),media=randomUUID();
const row={public_id:id,country_code:'LK',propertytype:'house',monthly_rent:65000,
  public_headline:'Quiet home',location_label:'Kandy',address:'private address',email:'private email',
  images:['private image'],bankAccountNumber:'private bank',photos:JSON.stringify([{id:media,digest:'private digest'}])};

test('Advertising permissions are independent of a broker registration and stay off by default',async()=>{
  for(const key of Object.keys(flags)){
    const env={...enabled,[key]:'false'};
    assert.equal(mediaKitsEnabled(env),false);
    await assert.rejects(mediaDesk({env}),{status:404});
    assert.equal(await publicAdvert(null,env,code),null);
    await syncMedia(null,env,'acceptWork');
  }
  assert.equal(await publicAdvert(null,enabled,'invalid'),null);
});

test('A kit carries only the approved public photo endpoint, approximate location and current listing values',()=>{
  const home=publicHome(row,enabled);
  assert.deepEqual(Object.keys(home).sort(),['id','images','location','monthlyRent','title','version']);
  assert.deepEqual(home.images,['/api/public-listings/'+id+'/media/'+media+'?country=LK']);
  assert.doesNotMatch(JSON.stringify(home),/private|address|bank|email/);
  assert.deepEqual(publicHome(row,flags).images,[]);
  assert.notEqual(home.version,publicHome({...row,monthly_rent:67000},enabled).version);
  assert.notEqual(home.version,publicHome({...row,photos:'[]'},enabled).version);
  assert.equal(publicHome(row,{...enabled,PUBLIC_LISTING_PILOT_PUBLIC_ID:randomUUID()}),null);
  for(const delta of [{country_code:'BN'},{opted_out:true},{propertytype:'commercial'}]){
    assert.equal(publicHome({...row,...delta},enabled),null);
  }
});

test('All three caption languages use one share link. No private field is added',()=>{
  const home=publicHome(row,enabled),url=publicLink(code,'https://app.quixo.homes');
  for (const [lang,phrase] of [['en','For rent'],['si','කුලියට'],['ta','வாடகைக்கு']]){
    const post=caption({home,broker:'Sample Broker',fee:54321,private:'private note'},lang,url);
    assert.ok(post.includes(phrase)&&post.includes('65,000')&&post.includes('Kandy')&&post.endsWith(url));
    assert.doesNotMatch(post,/54321|private|bank|@/i);
  }
  assert.throws(()=>publicLink('../other','https://app.quixo.homes'));
  const grid=linkMatrix(url);
  assert.equal(grid.length,33);
  assert.ok(grid.every(line=>line.length===33&&line.every(bit=>typeof bit==='boolean')));
  assert.throws(()=>linkMatrix('a'.repeat(79)));
});

test('An unavailable or withdrawn link returns no cached listing, broker, media or enquiry link',async()=>{
  const ad={broker:'Example',listing:id,tenant_id:randomUUID()};
  const rows=[[ad],[row],[]];
  assert.equal(await publicAdvert(async()=>rows.shift(),enabled,code),null);
  assert.doesNotMatch(advertPage(null),/Example|Quiet home|Kandy|enquire\?|\/media\//);
});

test('Public broker page escapes listing text and routes into the normal Quixo enquiry',()=>{
  const home=publicHome({...row,public_headline:'Villa <img onerror="bad">'},enabled);
  const page=advertPage({home,broker:'Name <script>bad</script>'});
  assert.doesNotMatch(page,/<script>|<img onerror|private|bank|<form/i);
  assert.ok(page.includes('/enquire?listingId='+id.toLowerCase()+'&amp;country=LK'));
  assert.ok(page.includes('&lt;script&gt;'));
});

test('Sinhala advert, QR and sign-in keep the same public home and only the supported language',()=>{
  const origin='https://app.quixo.homes';
  const link=publicLink(code,origin,'si');
  assert.equal(link,publicLink(code,origin)+'?l=si');
  assert.equal(linkMatrix(link).length,33);
  const page=advertPage({home:publicHome(row,enabled),broker:'Sample Broker'},'si');
  assert.match(page,/<html lang="si">/);
  assert.match(page,/Quixo හරහා විමසන්න/);
  const href=page.match(/href="(\/enquire[^"]+)"/)[1].replaceAll('&amp;','&');
  assert.equal(href,'/enquire?listingId='+id.toLowerCase()+'&country=LK&lang=si');
  const search=new URL(href,origin).search;
  assert.equal(enquiryReturnPath(enquiryLoginSearch(search+'&tenantId=private&returnTo=https://example.invalid')),href);
  assert.equal(enquiryReturnPath(search.replace('lang=si','lang=other')),href.split('&lang')[0]);
  assert.equal(enquiryReturnPath(search.replace('country=LK','country=BN')),href.split('&lang')[0].replace('country=LK','country=BN'));
  assert.doesNotMatch(advertPage(null,'si'),/listingId=|Sample Broker|Quiet home/);
});
