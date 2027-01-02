import {saveSelection} from '../../utils/brokerSelection.js';
import {useCallback,useEffect,useRef,useState} from 'react';
import {choose} from './lettingText.js';
import {sriTime} from './coordinationText.js';
import {artwork,caption,languages,publicLink,rentText,saveArtwork} from './mediaArt.js';
import HomeAppointments from './HomeAppointments.jsx';
import './media.css';

export const kitsEnabled=globalThis.window?._env_?.VITE_LK_BROKER_COORDINATION==='true'&&globalThis.window?._env_?.VITE_LK_BROKER_MEDIA==='true';
const t=pair=>choose(pair,document.documentElement.lang.startsWith('si'));
const language=()=>document.documentElement.lang.split('-')[0];

function Share({kit,check}){
  const [lang,setLang]=useState(()=>Object.hasOwn(languages,language())?language():'en');
  const [index,pick]=useState(0),[busy,setBusy]=useState(false),[note,say]=useState('');
  const [fallback,show]=useState(''),[broken,setBroken]=useState(false);
  const {home,code}=kit;
  const url=publicLink(code,window.location.origin,lang),copy=caption(kit,lang,url);
  const working=useRef(false);
  async function prepareItem(action){
    if(working.current){return;}
    working.current=true;setBusy(true);say('');show('');
    try {
      if(!await check(kit)){return;}
      if(action==='link'||action==='caption'){
        const value=action==='link'?url:copy;
        try {
          await navigator.clipboard.writeText(value);
          say(action==='link'?t('Link copied.|සබැඳිය පිටපත් කළා.'):t('Post copied with the link.|සබැඳිය සමඟ දැන්වීම පිටපත් කළා.'));
        } catch {show(value);say(t('Select the text below to copy it.|පිටපත් කිරීමට පහත පෙළ තෝරන්න.'));}
      } else if(action==='share'){
        try {await navigator.share({title:home.title,text:copy});}
        catch(e){if(e.name!=='AbortError'){show(copy);say(t('Copy this post instead.|මෙම දැන්වීම පිටපත් කරන්න.'));}}
      } else {
        const blob=await artwork({kit,lang,url,index,kind:action});
        if(!await check(kit)){return;}
        saveArtwork(blob,'quixo-'+code.slice(0,8)+'-'+action+'-'+(index+1)+'.png');
        say(t('Download started. Use the latest image when you post.|බාගත කිරීම ඇරඹුණා. නවතම පින්තූරය භාවිත කරන්න.'));
      }
    } catch {say(t('Could not prepare this item. Refresh and try again.|මෙය සකස් කළ නොහැක. නැවත උත්සාහ කරන්න.'));}
    finally {working.current=false;setBusy(false);}
  }
  const button=(key,label,main=false)=><button type="button" className={main?'lk-primary':''}
    data-export={key} disabled={busy} onClick={()=>prepareItem(key)}>{t(label)}</button>;
  return <div className="ad-share">
    {home.images.length>0&&<>
      {broken?<p>{t('Photo unavailable. Choose another or refresh.|ඡායාරූපය නැහැ. වෙනත් එකක් තෝරන්න.')}</p>:
        <img className="ad-photo" src={home.images[index]} alt={home.title} onError={()=>setBroken(true)}/>}
      {home.images.length>1&&<div className="ad-thumbs">{home.images.map((src,i)=>
        <button type="button" disabled={busy} key={src} onClick={()=>{pick(i);setBroken(false);say('');}}
          aria-pressed={i===index} aria-label={t('Photo|ඡායාරූපය')+' '+(i+1)}><img src={src} alt=""/></button>)}</div>}
    </>}
    <div className="ad-actions">
      {button('link','Copy link|සබැඳිය පිටපත් කරන්න',true)}
      {button('square','Save advert image|දැන්වීම් පින්තූරය බාගන්න')}
      {navigator.share&&button('share','Share…|බෙදා ගන්න…')}
    </div>
    <a className="ad-preview" href={url} target="_blank" rel="noreferrer">{t('View renter page|කුලී නිවැසියාට පෙනෙන පිටුව බලන්න')} ↗</a>
    <details>
      <summary>{t('Post text, photos and QR code|දැන්වීමේ පෙළ, ඡායාරූප සහ QR කේතය')}</summary>
      <label>{t('Advert language|දැන්වීමේ භාෂාව')}
        <select data-language disabled={busy} value={lang} onChange={e=>{setLang(e.target.value);say('');show('');}}>
          {Object.entries(languages).map(([key,l])=><option key={key} value={key}>{l.label}</option>)}
        </select>
      </label>
      <p className="ad-caption" lang={lang}>{copy}</p>
      <div className="ad-actions">
        {button('caption','Copy post and link|දැන්වීම හා සබැඳිය පිටපත් කරන්න')}
        {home.images.length>0&&button('photo','Save selected photo|තෝරාගත් ඡායාරූපය බාගන්න')}
        {button('story','Save story image|ස්ටෝරි පින්තූරය බාගන්න')}
        {button('qr','Save QR for print|මුද්‍රණයට QR කේතය බාගන්න')}
      </div>
      <small>{t('If the rent or photos change, replace your old posts. Saved images cannot update themselves.|කුලිය හෝ ඡායාරූප වෙනස් වුණොත් පරණ දැන්වීම් වෙනස් කරන්න. බාගත් පින්තූර ඉබේ වෙනස් වෙන්නේ නැහැ.')}</small>
    </details>
    <div role="status">{busy?t('Preparing…|සකසමින්…'):note}</div>
    {fallback&&<textarea className="ad-copy" readOnly aria-label={t('Copy this text|මෙම පෙළ පිටපත් කරන්න')} rows={4} value={fallback} onFocus={e=>e.target.select()}/>}
  </div>;
}

function HandOver({homes,brokers,submit,busy}){
  if(!homes.length){return <p>{t('Only published homes appear here. Use Appoint a broker for a private home.|මෙහි පෙනෙන්නේ පළ කළ නිවාස පමණයි. පෞද්ගලික නිවසකට තැරැව්කරුවෙකු පත් කරන්න තෝරන්න.')}</p>;}
  if(!brokers.length){return <p>{t('There are no approved brokers yet.|තවම අනුමත තැරැව්කරුවන් නැහැ.')}</p>;}
  return <form className="ad-form" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);
    submit({action:'handover',listing:f.get('listing'),broker:f.get('broker'),days:Number(f.get('days'))});
  }}>
    <label>{t('Which home?|කුමන නිවසද?')}<select required name="listing" defaultValue={homes.length===1?homes[0].id:''}>
      <option value="">{t('Choose a home|නිවසක් තෝරන්න')}</option>
      {homes.map(h=><option key={h.id} value={h.id}>{h.title} · {h.location} · {rentText(h,'en')}</option>)}
    </select></label>
    <label>{t('Broker|තැරැව්කරු')}<select required name="broker" defaultValue="">
      <option value="">{t('Choose a broker|තැරැව්කරුවෙකු තෝරන්න')}</option>
      {brokers.map(b=><option key={b.id} value={b.id}>{b.name} · {b.district}</option>)}
    </select></label>
    <label>{t('Advertise for|දැන්වීමේ කාලය')}<select name="days" defaultValue="30">
      {[7,14,30,60,90].map(n=><option key={n} value={n}>{n} {t('days|දින')}</option>)}
    </select></label>
    <p>{t('Once the broker accepts, they can share the public photos, rent and listing link anywhere. You can stop sharing at any time.|තැරැව්කරු පිළිගත් පසු පොදු ඡායාරූප, කුලිය සහ සබැඳිය බෙදා ගත හැකියි. ඔබට ඕනෑම විටක මෙය නතර කළ හැකියි.')}</p>
    <button disabled={busy} className="lk-primary">{t('Hand over advertising|දැන්වීම් පළ කිරීම භාර දෙන්න')}</button>
  </form>;
}

export default function MediaKit({call,owner=false,entry,storageKey}){
  const [data,setData]=useState(null),[notice,tell]=useState(''),[busy,setBusy]=useState(false);
  const [homeNotice,report]=useState('');
  const si=entry?.si??document.documentElement.lang.startsWith('si');
  const finding=!!entry;
  const seq=useRef(0);
  const load=useCallback(async (body,expected)=>{
    const ticket=Symbol();seq.current=ticket;
    if(body){setBusy(true);}
    try{
      const result=await call({path:'/media-kit',...(body?{method:'POST',body}:{})});
      if(ticket!==seq.current){return false;}
      const match=!expected||result.kits.some(k=>k.code===expected.code&&k.status==='ready'&&
        k.home.version===expected.home.version&&k.broker===expected.broker);
      if(!match){tell(t('The listing changed. Check the latest details and replace old posts.|දැන්වීම වෙනස් වුණා. නව විස්තර බලා පරණ දැන්වීම් වෙනස් කරන්න.'));}
      else if(body&&['appoint','acceptHome','publishHome','resumeHome','stopHome'].includes(body.action)){
        if(finding&&body.action==='appoint'){saveSelection(storageKey,{});}
        tell('');report(body.action==='appoint'&&finding?
          choose('Invitation sent. The broker needs to accept it next.|ආරාධනාව යැව්වා. දැන් තැරැව්කරු එය පිළිගත යුතුයි.',si):body.action==='stopHome'?t('Appointment ended.|පත්වීම අවසන් කළා.'):t('Saved. Check the next step below.|සුරකින ලදී. මීළඟ පියවර පහතින් බලන්න.'));
      }
      else if(body){report('');tell(body.action==='stop'?t('Link closed. Remove any posts elsewhere.|සබැඳිය නතර කළා. අනෙක් දැන්වීම් ඉවත් කරන්න.'):
        body.action==='handover'?t('Waiting for the broker to accept.|තැරැව්කරු පිළිගන්නා තුරු ඉන්න.'):t('Your advert is ready.|ඔබේ දැන්වීම සූදානම්.'));}
      else {tell('');report('');}
      setData(result);return match;
    }catch(error){
      if(ticket===seq.current){
        if(error.code==='FEE_REVIEW_REQUIRED'){
          const message=choose(owner?'Check your broker payment case before starting a new advert or appointment.|නව දැන්වීමක් හෝ පත්වීමකට පෙර ගාස්තු පැමිණිල්ල බලන්න.':'This home is not available for new work. Ask the owner to check their account.|මෙම නිවසට අලුත් කටයුතු කළ නොහැකියි. ගිණුම බලන්නැයි හිමිකරුට කියන්න.',si);
          report(message);tell(message);return false;
        }
        if(body&&['appoint','acceptHome','publishHome','resumeHome','stopHome'].includes(body.action)){
          report(choose('This home or appointment may have changed. Refresh and check before trying again.|නිවස හෝ පත්වීම වෙනස් වී තිබිය හැකියි. නැවත උත්සාහ කිරීමට පෙර යාවත්කාලීන කර බලන්න.',si));
          return false;
        }
        if(!body||error.status===404){setData(null);}
        tell(error.status===404?t('Advertising is unavailable.|දැන්වීම් පළ කළ නොහැකියි.'):t('Refresh to check the latest handover before trying again.|නැවත උත්සාහ කිරීමට පෙර නවතම විස්තර බලන්න.'));
      }
      return false;
    }finally{if(ticket===seq.current){setBusy(false);}}
  },[call,finding,si,storageKey,owner]);
  useEffect(()=>{
    if(!kitsEnabled){return undefined;}
    const refresh=()=>{if(!document.hidden){load();}};
    load();
    window.addEventListener('quixo-broker-media-change',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      seq.current=0;
      window.removeEventListener('quixo-broker-media-change',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[load]);
  if(entry){
    const local=pair=>choose(pair,entry.si);
    if(!kitsEnabled||(!data&&notice)||(data&&!data.placements)){
      return <div><p role="alert">{local('We couldn’t load approved brokers. Try again later.|අනුමත තැරැව්කරුවන් පෙන්විය නොහැක. පසුව නැවත උත්සාහ කරන්න.')}</p>
        {kitsEnabled&&<button type="button" className="underline" onClick={()=>load()}>{local('Try again|නැවත උත්සාහ කරන්න')}</button>}</div>;
    }
    if(!data){return <p role="status">{local('Loading approved brokers…|අනුමත තැරැව්කරුවන් සොයමින්…')}</p>;}
    return <HomeAppointments owner entry={entry} storageKey={storageKey} si={entry.si} placements={data.placements} brokers={data.brokers}
      submit={load} busy={busy} notice={homeNotice} refresh={()=>load()}/>;
  }
  if(!kitsEnabled||(!notice&&!data)){return null;}
  return <>
  {data&&<HomeAppointments owner={owner} placements={data.placements} brokers={data.brokers}
    submit={load} busy={busy} notice={homeNotice} refresh={()=>load()}/>}
  <details className="lk-flow ad-kit" data-role={owner?'owner':'broker'} data-kit={owner?'owner':'broker'}>
    <summary>{owner?t('Advertising only|දැන්වීම් පමණයි'):t('Share a property|නිවසක විස්තර බෙදා ගන්න')}{data?.kits.length?' ('+data.kits.length+')':''}</summary>
    <div className="lk-body">
      {notice&&<p role="status" className="lk-role">{notice}</p>}
      {data?.kits.map(k=><article key={k.code} className="ad-item">
        <h3>{k.home?.title||t('Home unavailable|නිවස ලබාගත නොහැක')}</h3>
        {k.home&&<p>{k.home.location} · {rentText(k.home,language() in languages?language():'en')}</p>}
        <p>{k.broker} · {t('Until|අවසන් වන දිනය')} {sriTime(new Date(k.expires))}</p>
        {k.status==='ready'&&k.home?.images?.length===0&&<p className="text-sm" data-ad-photo-help>
          {t(owner?'No public photo is showing. Check photo approval in the property details.|පොදු ඡායාරූපයක් නොපෙනේ. දේපළ විස්තරවල ඡායාරූප අනුමැතිය බලන්න.':
            'No public photo is showing. Ask the owner to check photo approval before sharing.|පොදු ඡායාරූපයක් නොපෙනේ. බෙදා ගැනීමට පෙර ඡායාරූප අනුමැතිය පරීක්ෂා කරන්නැයි හිමිකරුගෙන් ඉල්ලන්න.')}
        </p>}
        {k.status==='ready'&&!owner&&<Share key={k.home.version} kit={k} check={expected=>load(null,expected)}/>}
        {k.status==='ready'&&owner&&<a className="ad-preview" href={publicLink(k.code,window.location.origin,si?'si':'en')} target="_blank" rel="noreferrer">{t('View advert|දැන්වීම බලන්න')} ↗</a>}
        {k.status==='invited'&&(owner?<p>{t('Waiting for the broker|තැරැව්කරුගේ වාරයයි')}</p>:
          <button type="button" disabled={busy} className="lk-primary" data-accept-media onClick={()=>load({action:'accept',code:k.code})}>{t('Accept and get sharing tools|පිළිගෙන දැන්වීම් මෙවලම් ලබාගන්න')}</button>)}
        {k.status==='scheduled'&&<p>{t('Sharing starts on the agreed date.|එකඟ වූ දිනයේ බෙදා ගැනීම ඇරඹේ.')}</p>}
        {k.status==='unavailable'&&<p>{t('Remove your old posts. This link is unavailable.|පරණ දැන්වීම් ඉවත් කරන්න. සබැඳිය භාවිත කළ නොහැකියි.')}</p>}
        {!k.assigned&&<details><summary>{t('Stop sharing|බෙදා ගැනීම නතර කරන්න')}</summary>
          <p>{t('The link and QR code will stop working. Remove any external posts separately.|සබැඳිය සහ QR කේතය නතර වේ. වෙනත් අඩවිවල දැන්වීම් ඉවත් කරන්න.')}</p>
          <button type="button" disabled={busy} data-stop-media onClick={()=>load({action:'stop',code:k.code})}>{t('Close this link|මෙම සබැඳිය නවත්වන්න')}</button>
        </details>}
      </article>)}
      {data&&owner&&(data.kits.length?<details>
        <summary>{t('Hand over another home|තවත් නිවසක් භාර දෙන්න')}</summary>
        <HandOver {...data} submit={load} busy={busy}/>
      </details>:<HandOver {...data} submit={load} busy={busy}/>)}
      {data&&!owner&&!data.kits.length&&<p>{t('When you accept a home, its link and photos appear here.|ඔබ නිවසක් භාරගත් පසු එහි සබැඳිය සහ ඡායාරූප මෙහි පෙනෙනවා.')}</p>}
      <button type="button" disabled={busy} onClick={()=>load()}>{t('Refresh|නැවත බලන්න')}</button>
    </div>
  </details></>;
}
