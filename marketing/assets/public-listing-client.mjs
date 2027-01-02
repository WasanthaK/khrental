import { translate as t, hasMarketCopy } from './market-copy.mjs';
// Quixo.Homes read-only catalog display. No credentials and no private property fields.
// It is always dormant until the independent static-site review flag is enabled.
const apiOrigin='https://app.quixo.homes';
const previewArea=document.querySelector('[data-public-listing-market]');

const kinds=['residential','commercial','retail','office'];
const selectedKind=new URLSearchParams(location.search).get('type');
const kindLabels={residential:'houses & apartments',commercial:'commercial properties',retail:'shops & retail',office:'offices & workspaces'};
const detailPage=previewArea?.hasAttribute('data-public-listing-detail');
// Only public catalog fields can be searched. URL parameters are navigation,
// not authentication or authority; unknown parameters are never propagated.
const isSearchPage=location.pathname.endsWith('/search/');
const searchParameters=new URLSearchParams(location.search);
const requestedLocation=isSearchPage?(searchParameters.get('location')||'').trim().slice(0,100):'';
const locationQuery=requestedLocation.toLocaleLowerCase();
const requestedRent=isSearchPage?searchParameters.get('maxRent'):null;
const rentLimit=value=>{
  const amount=Number(value);
  return /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)&&Number.isSafeInteger(amount)&&amount>0&&amount<=999999999999
    ?amount:null;
};
const maximumRent=rentLimit(requestedRent);
const invalidLimit=!!requestedRent&&maximumRent===null;
const rentError=t('Enter a whole rupee amount from 1 to 999999999999.');
const filterForm=isSearchPage?document.querySelector('[data-rental-filters]'):null;
if(filterForm){
  filterForm.elements.location.value=requestedLocation;
  const rent=filterForm.elements.maxRent;
  rent.value=maximumRent===null?(requestedRent||''):String(maximumRent);
  rent.addEventListener('input',()=>rent.setCustomValidity(''));
  if(invalidLimit){rent.setCustomValidity(rentError);}

  filterForm.addEventListener('submit',event=>{
    event.preventDefault();
    const next=new URLSearchParams();
    if(kinds.includes(selectedKind))next.set('type',selectedKind);
    const locationValue=String(filterForm.elements.location.value||'').trim().slice(0,100);
    const amount=rentLimit(rent.value);
    if(rent.value&&amount===null){
      rent.setCustomValidity(rentError);rent.reportValidity();return;
    }
    if(locationValue)next.set('location',locationValue);
    if(amount!==null)next.set('maxRent',String(amount));
    location.assign(location.pathname+(next.size?'?'+next.toString():''));
  });
  const clear=filterForm.querySelector('[data-clear-rental-filters]');
  if(clear)clear.href=location.pathname+(kinds.includes(selectedKind)?'?type='+encodeURIComponent(selectedKind):'');
}

// This reminder is a browsing preference, never authentication or access proof.
// It holds only a validated public property reference, never contact/credential data.
{
  const key='quixo.signup.pending';
  const pointer=value=>value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===2&&value.country==='LK'&&
    typeof value.listingId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.listingId)
    ?{listingId:value.listingId.toLowerCase(),country:value.country}:null;
  let pending=null;
  try {
    const value=JSON.parse(sessionStorage.getItem(key));
    if(value&&Object.keys(value).length===1&&Object.hasOwn(value,'intent')&&
      (value.intent===null||pointer(value.intent)))pending={intent:pointer(value.intent)};
  }catch{/* Browsing must still work with storage disabled. */}
  const url=new URL(location.href);
  if(url.searchParams.get('verification')==='pending'){
    pending={intent:detailPage?pointer({listingId:url.searchParams.get('id'),country:document.body.dataset.country}):null};
    try{sessionStorage.setItem(key,JSON.stringify(pending));}catch{/* Current-page reminder still works. */}
    url.searchParams.delete('verification');
    try{history.replaceState(history.state,'',url.pathname+url.search+url.hash);}catch{/* No secret is present in this marker. */}
  }
  if(pending){
    const banner=document.createElement('section');
    banner.className='verification-reminder';banner.setAttribute('role','status');
    banner.setAttribute('aria-label',t('Email verification reminder'));
    const copy=document.createElement('div');
    const title=document.createElement('strong');title.textContent=t('Verify your email to unlock account features');
    const text=document.createElement('p');text.textContent=t('Keep browsing while you wait. Check your inbox for a verification link.');
    copy.append(title,text);
    const actions=document.createElement('div');actions.className='verification-reminder-actions';
    const search=pending.intent?'?listingId='+pending.intent.listingId+'&country='+pending.intent.country:'';
    const clear=()=>{try{sessionStorage.removeItem(key);}catch{}banner.remove();};
    const next=document.createElement('a');next.className='verification-reminder-continue';
    next.href=apiOrigin+(pending.intent?'/enquire'+search:'/seeker');
    next.textContent=t('Continue after verifying');next.addEventListener('click',clear);
    const signin=document.createElement('a');signin.href=apiOrigin+'/login'+search;
    signin.textContent=t('Already registered? Sign in');signin.addEventListener('click',clear);
    const dismiss=document.createElement('button');dismiss.type='button';
    dismiss.textContent='×';dismiss.setAttribute('aria-label',t('Dismiss verification reminder'));
    dismiss.addEventListener('click',clear);
    actions.append(next,signin,dismiss);banner.append(copy,actions);
    document.querySelector('main')?.before(banner);
  }
}
if(isSearchPage){
  for(const link of document.querySelectorAll('.search-tabs a')){
    const kind=new URL(link.href).searchParams.get('type');
    if((!kinds.includes(selectedKind)&&!kind)||kind===selectedKind)link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
    const destination=new URL(link.href);
    if(requestedLocation)destination.searchParams.set('location',requestedLocation);
    if(invalidLimit)destination.searchParams.set('maxRent',requestedRent);
    else if(maximumRent!==null)destination.searchParams.set('maxRent',String(maximumRent));
    link.href=destination.pathname+destination.search;
  }
}
const safePublicMediaURL=(entry,listingId,market)=>{
  if(!entry||typeof entry.url!=='string'||typeof listingId!=='string')return null;
  const listingPath='/api/public-listings/'+encodeURIComponent(listingId)+'/media/';
  let url;try{url=new URL(entry.url,apiOrigin);}catch{return null;}
  if(url.origin!==apiOrigin||!url.pathname.startsWith(listingPath))return null;
  const id=url.pathname.slice(listingPath.length);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return null;
  if(url.searchParams.get('country')!==market||[...url.searchParams.keys()].length!==1)return null;
  if(url.hash)return null;
  return url.href;
};

// Fetch only approved derivatives close to the viewport. An image error alone
// cannot distinguish a missing cover from throttling or a service outage.
const showCover=(article,item,market)=>{
  const slot=document.createElement('div');slot.className='media-placeholder';article.append(slot);
  const choices=(Array.isArray(item.images)?item.images:[]).slice(0,6)
    .map(photo=>({url:safePublicMediaURL(photo,item.id,market),alt:photo?.alt})).filter(photo=>photo.url);
  const missing=()=>{slot.textContent=t('Photograph not available yet');};
  if(!choices.length){missing();return;}
  const load=async()=>{
    for(const {url,alt} of choices){
      if(!slot.isConnected)return;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),12000);
      let objectURL;
      try{
        const result=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
          referrerPolicy:'no-referrer',signal:controller.signal});
        if(result.status===404)continue;
        if(result.status===429){slot.textContent=t('Please try again in a minute.');return;}
        if(!result.ok)break;
        const blob=await result.blob();
        if(blob.type!=='image/webp')continue;
        const photo=document.createElement('img');photo.className='preview-photo';
        photo.alt=typeof alt==='string'&&alt.trim()?alt.slice(0,180):t('Rental property photograph');
        objectURL=URL.createObjectURL(blob);photo.src=objectURL;
        try{await photo.decode();}catch{continue;}
        slot.replaceWith(photo);return;
      }catch{break;}
      finally{clearTimeout(timer);if(objectURL)URL.revokeObjectURL(objectURL);}
    }
    missing();
  };
  if(!window.IntersectionObserver){queueMicrotask(load);return;}
  const observer=new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting)){observer.disconnect();load();}
  },{rootMargin:'600px'});
  observer.observe(slot);
};
const waitToRetry=button=>{
  button.disabled=true;
  setTimeout(()=>{button.disabled=false;},60000);
};
if(previewArea?.dataset.publicListingEnabled==='true'){
  const market=previewArea.dataset.publicListingMarket;
  if(market==='LK'){
    // Once live browsing is selected, examples cannot substitute for real stock.
    const examples=document.querySelector('.results .cards:not([data-public-listing-cards])');
    if(examples)examples.hidden=true;
    const detailId=new URLSearchParams(location.search).get('id');
    const validDetailId=typeof detailId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(detailId);
    const endpoint=new URL('/api/public-listings'+(detailPage&&validDetailId?'/'+encodeURIComponent(detailId):''),apiOrigin);
    endpoint.searchParams.set('country',market);
    if(isSearchPage){
      if(kinds.includes(selectedKind))endpoint.searchParams.set('type',selectedKind);
      if(requestedLocation)endpoint.searchParams.set('location',requestedLocation);
      if(maximumRent!==null)endpoint.searchParams.set('maxRent',String(maximumRent));
    }
    const seen=new Set();
    const more=document.createElement('button');
    more.type='button';more.className='catalog-more';
    const progress=document.createElement('p');
    progress.setAttribute('role','status');
    if(isSearchPage)previewArea.append(progress);
    const render=(items,append=false,hasMore=false)=>{
      let firstAdded;
      const list=previewArea.querySelector('[data-public-listing-cards]');
      if(!list)return;
      if(!append){list.replaceChildren();seen.clear();}
      const heading=previewArea.querySelector('[data-public-listing-heading]');
      if(heading)heading.textContent=t(detailPage?'Property details':selectedKind&&kindLabels[selectedKind]?'Available '+kindLabels[selectedKind]:'Available registered rentals');
      const categoryMatches=item=>!kinds.includes(selectedKind)||(selectedKind==='commercial'?['commercial','retail','office'].includes(item.category):item.category===selectedKind);
      const inCategory=Array.isArray(items)?items.filter(item=>item?.country===market&&categoryMatches(item)):[];
      const visible=inCategory.filter(item=>(!locationQuery||[item.title,item.location].some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(locationQuery)))&&
        (maximumRent===null||(Number.isFinite(item.monthlyRent)&&item.monthlyRent>0&&item.monthlyRent<=maximumRent)));
      const filterStatus=document.querySelector('[data-rental-filter-status]');
      const updateCount=()=>{
        if(!filterStatus)return;
        filterStatus.textContent=hasMore?t('Showing {n} properties').replace('{n}',seen.size):hasMarketCopy?t('{n} matching properties').replace('{n}',seen.size):seen.size+' '+(seen.size===1?'property':'properties')+' matching your filters.';
      };
      if(!visible.length){
        if(append)return;
        updateCount();
        const msg=document.createElement('p');
        msg.textContent=isSearchPage&&(requestedLocation||maximumRent!==null||kinds.includes(selectedKind))
          ?t('No properties match these filters. Adjust or clear them to see more rentals.')
          :t('No available registered rental properties are currently listed.');
        list.append(msg);
        previewArea.hidden=false;
        return;
      }
      for(const item of visible.slice(0,Math.min(50,Math.max(1,Number(previewArea.dataset.publicListingLimit)||50)))){
        if(item.country!==market||typeof item.title!=='string'||typeof item.id!=='string')continue;
        const key=item.id.toLowerCase();
        if(seen.has(key))continue;
        seen.add(key);
        const article=document.createElement('article');
        article.className='listing';
        showCover(article,item,market);
        const panel=document.createElement('div');
        panel.className='listing-copy';
        const type=document.createElement('small');
        type.textContent=t(kindLabels[item.category]||String(item.category||'rental')).toUpperCase();
        const title=document.createElement('h3');
        title.textContent=item.title;
        const loc=document.createElement('p');
        loc.textContent=item.location||t('Location available on request');
        const price=document.createElement('p');
        price.className='rent';
        price.textContent=Number.isFinite(item.monthlyRent)&&item.monthlyRent>0
          ?new Intl.NumberFormat(document.documentElement.lang,{
            style:'currency',currency:market==='LK'?'LKR':'BND',
            maximumFractionDigits:0}).format(item.monthlyRent)+' '+t('/ month')
          :t('Rent on request');
        panel.append(type,title,loc,price);
        if(!detailPage){
          const link=document.createElement('a');link.href='/'+market.toLowerCase()+'/'+(hasMarketCopy?document.documentElement.lang.split('-')[0]+'/':'')+'property/?id='+encodeURIComponent(item.id);
          link.textContent=t('View property →');panel.append(link);
        }else{
          const note=document.createElement('p');
          note.textContent=t('You can browse without an account. Check enquiry availability for further steps.');
          panel.append(note);
          const status=new URL('/api/public-listings/'+encodeURIComponent(item.id)+'/enquiry-status',apiOrigin);
          status.searchParams.set('country',market);
          const retry=document.createElement('button');
          retry.type='button';retry.textContent=t('Try again');retry.dataset.enquiryRetry='true';
          const check=async()=>{
            retry.disabled=true;
            const controller=new AbortController();
            const timeout=setTimeout(()=>controller.abort(),10000);
            let limited=false;
            try{
              const response=await fetch(status,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
                redirect:'error',signal:controller.signal});
              if(!panel.isConnected)return;
              if(response.status===404){
                note.textContent=t('This property is unavailable or no longer publicly listed. Return to search for available properties.');
                retry.remove();return;
              }
              limited=response.status===429;
              if(!response.ok)throw new Error('Enquiry status unavailable');
              const result=await response.json();
              if(typeof result?.data?.enquiriesOpen!=='boolean')throw new Error('Unknown enquiry status');
              retry.remove();
              if(!result.data.enquiriesOpen){note.textContent=t('Enquiries are currently closed.');return;}
              const enquire=document.createElement('a');
              enquire.href=apiOrigin+'/enquire?listingId='+encodeURIComponent(item.id)+'&country='+market;
              enquire.textContent=t('Express your interest');panel.insertBefore(enquire,note);
              note.textContent=t('Sign in or create a free account to contact the owner. We’ll bring you back to this property. An enquiry does not reserve this property or confirm a viewing.');
            }catch{
              note.textContent=limited?t('Please try again in a minute.'):t('We could not check enquiries. Please try again.');
              retry.disabled=false;panel.append(retry);
              if(limited)waitToRetry(retry);
            }finally{clearTimeout(timeout);}
          };
          retry.addEventListener('click',check);check();
        }
        article.append(panel);
        list.append(article);
        if(!firstAdded)firstAdded=article;
      }
      updateCount();
      if(append&&firstAdded&&followResults){
        firstAdded.tabIndex=-1;
        firstAdded.focus();
      }
      previewArea.hidden=false;
      const examples=document.querySelector('.results .cards:not([data-public-listing-cards])');
      if(examples)examples.hidden=true;
    };
    previewArea.hidden=false;
    const loading=previewArea.querySelector('[data-public-listing-cards]');
    if(loading){loading.textContent=t('Loading available properties…');loading.setAttribute('aria-live','polite');}
    const loadFeed=async(url=endpoint,append=false)=>{
      // Fast failures can arrive while the service is still starting. Space
      // retries across a bounded window, only while this page needs the feed.
      const deadline=performance.now()+90000;
      let retryDelay=3000;
      while(performance.now()<deadline){
        const controller=new AbortController();
        const timeout=setTimeout(()=>controller.abort(),Math.min(18000,deadline-performance.now()));
        try{
          const response=await fetch(url.toString(),{
            method:'GET',mode:'cors',credentials:'omit',cache:'no-store',
            headers:{Accept:'application/json'},signal:controller.signal
          });
          if(response.ok){return await response.json();}
          if(response.status<500){throw Object.assign(new Error('Listing request failed'),{status:response.status});}
        }catch(error){
          if(error.status||error instanceof SyntaxError){throw error;}
        }
        finally{clearTimeout(timeout);}
        if(performance.now()+retryDelay>=deadline){break;}
        if(!append&&loading&&retryDelay===3000){
          loading.textContent=t('Listings are taking longer to load. We’ll keep trying automatically.');
        }
        await new Promise(resolve=>setTimeout(resolve,retryDelay));
        retryDelay=Math.min(retryDelay*2,15000);
      }
      throw new Error('Listing feed unavailable');
    };
    // Only the public ID of the last returned card can continue this search.
    // Keep the original URL and visible cards through a slow or failed request.
    let bookmark='',followResults=false;
    // A disabled button may leave focus on the body. Remember any later move.
    document.addEventListener('focusin',event=>{if(event.target!==more)followResults=false;});
    const page=data=>{
      if(!data||data.country!==market||!Array.isArray(data.data))throw new Error('Unexpected listing feed');
      const next=data.next;
      if(next&&(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(next)
        ||next!==data.data.at(-1)?.id||seen.has(next.toLowerCase())))throw new Error('Invalid listing bookmark');
      const append=!!bookmark,previous=seen.size;
      render(data.data,append,!!next);
      bookmark=next||'';
      if(isSearchPage&&bookmark)previewArea.append(more);
      else more.remove();
      more.textContent=t('Show more properties');
      progress.textContent=append&&previous===seen.size?t('Availability changed. Apply your filters again.'):'';
    };
    more.addEventListener('click',async()=>{
      if(more.disabled||!bookmark)return;
      const url=new URL(endpoint);url.searchParams.set('after',bookmark);
      followResults=document.activeElement===more||document.activeElement===document.body;
      more.disabled=true;
      progress.textContent=t('Loading available properties…');
      try{page(await loadFeed(url,true));}
      catch{
        progress.textContent=t('Rental listings are temporarily unavailable. Please try again.');
        more.textContent=t('Try again');
      }finally{more.disabled=false;}
    });
    const start=async()=>{
      if(invalidLimit){loading.textContent=rentError;return;}
      try{
        if(detailPage&&!validDetailId)throw Object.assign(new Error('Choose a property from search'),{status:404});
        const data=await loadFeed();
        if(detailPage){
          if(!data?.data||data.data.country!==market||data.data.id?.toLowerCase()!==detailId.toLowerCase())throw new Error('Property unavailable');
          render([data.data]);
        }else{page(data);}
      }catch(error){
        // A busy server gives no evidence that this property was withdrawn.
        if(!loading)return;
        const msg=document.createElement('p');
        msg.textContent=detailPage&&error.status===404
          ?t('This property is unavailable or no longer publicly listed. Return to search for available properties.')
          :error.status===429?t('Please try again in a minute.'):t('Rental listings are temporarily unavailable. Please try again.');
        const retry=document.createElement('button');
        retry.type='button';retry.textContent=t('Try again');retry.dataset.catalogRetry='true';
        if(detailPage&&error.status===429)waitToRetry(retry);
        retry.addEventListener('click',()=>{
          loading.textContent=t('Loading available properties…');start();
        });
        loading.replaceChildren(msg,retry);previewArea.hidden=false;
      }
    };
    start();
  }
}
