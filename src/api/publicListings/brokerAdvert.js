import {runQuery} from '../mssql/query.js';
import {publicAdvert,isCode,mediaKitsEnabled} from '../enquiries/brokerMedia.js';

const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const style=`*{box-sizing:border-box}body{margin:0;background:#f4f7f8;color:#132f43;font:17px/1.55 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 50px}article{background:white;border-radius:20px;padding:clamp(18px,5vw,32px);overflow-wrap:anywhere}
h1{font-size:clamp(25px,6vw,37px);line-height:1.15;margin:.45em 0}strong{color:#006854;font-size:22px}
header{margin-bottom:17px;font-size:22px;color:#006854;font-weight:bold}img{display:block;width:100%;height:auto;max-height:560px;object-fit:contain;border-radius:15px;margin:16px auto}
a{display:block;background:#006854;color:white;text-align:center;font-weight:650;padding:14px;border-radius:10px;text-decoration:none}
aside{font-size:15px;color:#43566a;margin:18px 0}small{color:#664097;font-weight:bold}`;

export function advertPage(ad) {
  const title=ad?escape(ad.home.title):'This rental link is no longer available';
  const shell=body=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Quixo Homes</title><style>${style}</style></head><body><main><header>quixo.homes</header><article>${body}</article></main></body></html>`;
  if(!ad){return shell('<h1>'+title+'</h1><p>Please check with the broker or browse current rentals.</p><a href="https://quixo.homes/lk/">Find another home</a>');}
  const {home,broker}=ad;
  const photo=(path,i)=>'<img alt="Rental property photo '+(i+1)+'" src="'+escape(path)+'"'+(i?' loading="lazy"':'')+'>';
  return shell(`<small>For rent · ${escape(home.location)}</small><h1>${title}</h1>
    <strong>${home.monthlyRent?'Rs. '+home.monthlyRent.toLocaleString('en-US')+' per month':'Ask about the monthly rent'}</strong>
    <p>Listed by ${escape(broker)} · Broker</p>${home.images.length?photo(home.images[0],0):''}
    <a href="/enquire?listingId=${home.id.toLowerCase()}&amp;country=LK">Enquire in Quixo</a>
    <aside>Arrange your viewing and apply through Quixo. Opening this page does not reserve the home. No payment is required to enquire.</aside>
    ${home.images.slice(1).map((url,i)=>photo(url,i+1)).join('')}`);
}

export const advertHandler=({env,rateLimit,query=runQuery})=>async(req,res)=>{
  res.set({'Cache-Control':'private, no-store, max-age=0','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Robots-Tag':'noindex, noarchive','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
  const {code}=req.params;
  if (!mediaKitsEnabled(env)||!isCode(code)) {return res.status(404).send(advertPage(null));}
  if (!await rateLimit('DETAIL')) {return res.status(429).send('Please try again in a minute.');}
  const ad=await publicAdvert(query,env,code);
  return res.status(ad?200:404).type('html').send(advertPage(ad));
};
