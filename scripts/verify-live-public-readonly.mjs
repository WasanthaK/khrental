// Read-only serving-site smoke probe: no sessions, credentials, or mutations.
// Run from CI with outbound network access. Never print private listing data.
import assert from 'node:assert/strict';
import {createDatabaseReadiness} from '../src/utils/databaseReadiness.js';

const app='https://app.quixo.homes';
const site='https://quixo.homes';
const requests=[];
const get=async(path,{json=false,allowError=false}={})=>{
  const url=new URL(path,path.startsWith('/api/')||path==='/build-info.json'?app:site);
  assert.ok([app,site].includes(url.origin),'Unexpected probe origin');
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),18000);
  try{
    const response=await fetch(url,{method:'GET',redirect:'error',signal:controller.signal,
      headers:{Accept:json?'application/json':'text/html'},cache:'no-store'});
    requests.push({path:url.pathname+(url.search?'?type=selected':''),http:response.status});
    if(allowError&&response.status!==200){return {http:response.status};}
    assert.equal(response.status,200,url.pathname+' HTTP');
    assert.ok((response.headers.get('content-type')||'').includes(json?'json':'html'),url.pathname+' content type');
    const text=await response.text();
    assert.ok(text.length>20&&text.length<3_000_000,url.pathname+' response bounds');
    return json?JSON.parse(text):text;
  } finally {clearTimeout(timeout);}
};
const home=await get('/');
// This probe runs against the serving site even on PRs, before the separate
// marketing release. Accept either complete version, never a mixture.
const hasBrokerEntry=html=>html.includes('broker-entry')||html.includes('/login?broker=');
const priorSite=!hasBrokerEntry(home)&&home.includes('href="/bn/"')&&home.includes('href="/lk/"');
if(process.argv.includes('--require-broker-entry')){
  assert.ok(!priorSite,'Expected the Sri Lanka broker entry release');
}
const checkEntry=html=>{
  assert.ok(!/Brunei|\/bn\//i.test(html),'Inactive market visible on Sri Lanka release');
  for(const task of ['find','join']){
    assert.ok(html.includes('href="https://app.quixo.homes/login?broker='+task+'"'),'Missing broker entry '+task);
  }
};
assert.ok(home.includes('href="/lk/"'),'Root has Sri Lanka entry');
if(!priorSite){
  checkEntry(home);
  const retired=await get('/bn/');
  assert.ok(retired.includes('noindex,nofollow')&&retired.includes('href="https://app.quixo.homes/login"')&&
    !/data-public-listing|owner-sign-up|broker=/.test(retired),'Retired market offers account access only');
}
console.log('SERVING_PUBLIC_NAVIGATION='+(priorSite?'previous-markets':'sri-lanka-broker-entry'));
const build=await get('/build-info.json',{json:true});
assert.match(build.buildSha,/^[a-f0-9]{40}$/,'Serving app build has commit identity');
// Match a customer's bounded database wake-up. Do not retry business
// operations or let an unavailable database count as a successful check.
const ready=createDatabaseReadiness({probe:async()=>{
  const health=await get('/api/mssql/health',{json:true,allowError:true});
  const ok=health.connection==='ready'&&health.ok===true;
  console.log('APP_MSSQL_HEALTH='+(ok?'PASS':'BLOCKED')+' http='+(health.http||200));
  return ok;
}});
await ready();
for(const [country,code] of (priorSite?[['lk','LK'],['bn','BN']]:[['lk','LK']])){
  const market=await get('/'+country+'/');
  if(!priorSite){checkEntry(market);}
  assert.ok(market.includes('href="./search/"'),'Country homepage has rental search');
  assert.ok(market.includes('href="./owners/"'),'Country homepage has owner journey');
  for(const type of ['residential','commercial','retail','office']){
    const html=await get('/'+country+'/search/?type='+type);
    if(!priorSite){checkEntry(html);}
    assert.ok(html.includes('data-public-listing-market="'+code+'"'),'Correct public market');
    assert.ok(html.includes('data-rental-filters'),'UX-08 filter form deployed');
    assert.ok(html.includes('name="location"')&&html.includes('name="maxRent"'),'Location/rent UI deployed');
    assert.ok(html.includes('data-public-listing-cards'),'Public catalog display deployed');
  }
  const owner=await get('/'+country+'/owners/');
  if(!priorSite){checkEntry(owner);}
  assert.ok(owner.includes('/owner-sign-up?country='+code),'UX-05 direct signup deployed');
  const catalog=await get('/api/public-listings?country='+code,{json:true});
  assert.equal(catalog.country,code,'Correct listing market');
  assert.ok(Array.isArray(catalog.data),'Public listing shape');
  for(const item of catalog.data){
    assert.equal(item.country,code,'No cross-market inventory');
    assert.ok(typeof item.id==='string'&&typeof item.title==='string','Public listing identity');
    for(const privateKey of ['tenant_id','tenantId','ownerEmail','owner_email','exactAddress','bankAccount']){
      assert.equal(Object.hasOwn(item,privateKey),false,'No private listing key');
    }
  }
  let detailsChecked=0,enquiryEligible=0;
  for(const item of catalog.data.slice(0,3)){
    const property=await get('/api/public-listings/'+encodeURIComponent(item.id)+'?country='+code,{json:true});
    assert.equal(property.data?.id,item.id,'Public detail retains selected listing');
    assert.equal(property.data?.country,code,'Property detail stays in selected market');
    assert.equal(property.data?.title,item.title,'Listing title preserved on detail');
    const enquiry=await get('/api/public-listings/'+encodeURIComponent(item.id)+'/enquiry-status?country='+code,{json:true});
    assert.ok(typeof enquiry.data?.enquiriesOpen==='boolean','Enquiry availability is explicit');
    if(enquiry.data.enquiriesOpen){enquiryEligible++;}
    detailsChecked++;
  }
  console.log('PUBLIC_MARKET_READONLY=PASS country='+code+' inventoryCount='+catalog.data.length+' detailsChecked='+detailsChecked+' enquiryOpenAmongChecked='+enquiryEligible);
}
console.log('PUBLIC_ROUTE_PROBES=PASS servingBuild='+build.buildSha+' checks='+requests.length);
console.log('LIVE_PUBLIC_READONLY=PASS');
