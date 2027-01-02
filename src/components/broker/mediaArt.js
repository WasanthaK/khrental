import {paintQR} from './qr.js';

export const languages={
  en:{label:'English',rental:'For rent',month:'per month',ask:'Ask about rent',by:'Broker',action:'See photos and enquire in Quixo',scan:'Scan for details'},
  si:{label:'සිංහල',rental:'කුලියට',month:'මසකට',ask:'කුලිය විමසන්න',by:'තැරැව්කරු',action:'ඡායාරූප බලන්න සහ Quixo හරහා විමසන්න',scan:'විස්තර බලන්න'},
  ta:{label:'தமிழ்',rental:'வாடகைக்கு',month:'மாதத்திற்கு',ask:'வாடகையை விசாரிக்கவும்',by:'தரகர்',action:'படங்களைப் பார்த்து Quixo வழியாக விசாரிக்கவும்',scan:'விவரங்கள்'}
};

export const publicLink=(code,origin,lang='en')=>{
  if(!/^[a-f0-9]{24}$/.test(code)){throw new Error('Link unavailable');}
  // Keep the production URL within the existing 78-byte QR code.
  return new URL('/api/public-listings/ad/'+code+(lang==='si'?'?l=si':''),origin).href;
};
export const rentText=(home,lang)=>home.monthlyRent?
  'Rs. '+home.monthlyRent.toLocaleString('en-US')+' '+languages[lang].month:languages[lang].ask;
export function caption(kit,lang,url) {
  const {home,broker}=kit,l=languages[lang];
  return [l.rental+' · '+home.title,home.location,rentText(home,lang),l.by+' · '+broker,'',l.action,url].join('\n');
}

async function picture(path){
  if(!/^\/api\/public-listings\/[\da-f-]{36}\/media\/[\da-f-]{36}\?country=LK$/i.test(path)){
    throw new Error('Photo not available');
  }
  const response=await fetch(path,{cache:'no-store',credentials:'omit',redirect:'error'});
  if(!response.ok||response.headers.get('Content-Type')?.split(';')[0]!=='image/webp'){throw new Error('Photo unavailable');}
  const blob=await response.blob();
  if(blob.size>2097152){throw new Error('Photo unavailable');}
  return createImageBitmap(blob);
}

function fit(ctx,value,x,y,width,size,weight=650) {
  const font=n=>weight+' '+n+'px system-ui, sans-serif';
  ctx.font=font(size);
  while(size>26&&ctx.measureText(value).width>width){ctx.font=font(--size);}
  if(ctx.measureText(value).width>width){
    const chars=Array.from(value);
    while(chars.length && ctx.measureText(chars.join('')+'…').width>width){chars.pop();}
    value=chars.join('').trimEnd()+'…';
  }
  ctx.fillText(value,x,y);
}

function paintCard(ctx,kit,lang,url,photo,tall){
  const h=tall?1920:1080,base=h-430,l=languages[lang];
  ctx.fillStyle='#112f43';ctx.fillRect(0,0,1080,h);
  if(tall){
    // Keep the entire photograph visible, including its edges. Reserve
    // space for the story player's controls above and below the advert.
    ctx.fillStyle='#123847';ctx.fillRect(0,0,1080,h);
    ctx.fillStyle='#b4f2dd';fit(ctx,'quixo.homes   /   '+l.rental,60,185,960,45);
    ctx.fillStyle='#fff';fit(ctx,kit.home.title,60,300,960,80);
    fit(ctx,kit.home.location,60,390,960,54,450);
    if(photo){
      const scale=Math.min(1080/photo.width,865/photo.height);
      const w=Math.round(photo.width*scale),height=Math.round(photo.height*scale);
      ctx.drawImage(photo,Math.round((1080-w)/2),Math.round(875-height/2),w,height);
    }else{
      ctx.fillStyle='#066655';ctx.fillRect(0,515,1080,720);
      ctx.fillStyle='#fff';fit(ctx,l.rental,64,900,952,104);
    }
    ctx.fillStyle='#fff';ctx.fillRect(0,1350,1080,570);
    ctx.fillStyle='#006858';fit(ctx,rentText(kit.home,lang),50,1487,644,64);
    ctx.fillStyle='#132e45';fit(ctx,l.by+' · '+kit.broker,50,1572,644,42);
    fit(ctx,l.scan+'   →',50,1680,644,37,500);
    paintQR(ctx,url,713,1394,8);return;
  }
  if(photo) {
    const scale=Math.min(1080/photo.width,base/photo.height);
    const w=Math.round(photo.width*scale),height=Math.round(photo.height*scale);
    ctx.drawImage(photo,Math.round((1080-w)/2),Math.round((base-height)/2),w,height);
  } else {
    ctx.fillStyle='#0c655c';ctx.fillRect(0,0,1080,base);
    ctx.fillStyle='#b5ebd8';fit(ctx,l.rental,60,base/2-35,940,68);
    ctx.fillStyle='#fff';fit(ctx,kit.home.location,60,base/2+80,940,90);
  }
  ctx.fillStyle='#fff';ctx.fillRect(0,base,1080,430);
  ctx.fillStyle='#006858';
  fit(ctx,'quixo.homes   /   '+l.rental,52,base+65,675,35);
  ctx.fillStyle='#122e45';
  fit(ctx,kit.home.title,52,base+146,664,56);
  fit(ctx,kit.home.location,52,base+207,665,36,450);
  fit(ctx,rentText(kit.home,lang),52,base+288,665,52);
  ctx.fillStyle='#633492';fit(ctx,l.by+' · '+kit.broker,52,base+370,670,36);
  paintQR(ctx,url,740,base+36,7);
  ctx.fillStyle='#113244';fit(ctx,l.scan,741,base+370,290,27);
}

export async function artwork({kit,lang,url,index,kind}){
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
  const photo=kind!=='qr'&&kit.home.images.length?await picture(kit.home.images[index]):null;
  try{
    canvas.width=kind==='qr'?820:kind==='photo'?photo.width:1080;
    canvas.height=kind==='qr'?820:kind==='photo'?photo.height:kind==='story'?1920:1080;
    if(kind==='qr'){paintQR(ctx,url,0,0,20);}
    else if(kind==='photo'){ctx.drawImage(photo,0,0);}
    else {paintCard(ctx,kit,lang,url,photo,kind==='story');}
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob){throw new Error('Image could not be created');}
    return blob;
  } finally {photo?.close();}
}

export function saveArtwork(blob,name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.download=name;a.href=url;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
