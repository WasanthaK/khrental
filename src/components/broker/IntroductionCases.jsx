import {useState} from 'react';
import {choose} from './lettingText.js';
import {sriTime} from './coordinationText.js';

const words={
  report:'Ask Quixo to check|ක්වික්සෝ වෙතින් පරීක්ෂාවක් ඉල්ලන්න',
  reply:'Send a private reply|පෞද්ගලික පිළිතුරක් යවන්න',
  take:'Take this case|පැමිණිල්ල භාරගන්න',
  release:'Return to queue|නැවත ලැයිස්තුවට යවන්න',
  close:'Share the outcome and close|තීරණය දන්වා අවසන් කරන්න',
  broker:'Broker|තැරැව්කරු',owner:'Owner|හිමිකරු'
};
export default function IntroductionCases({call,owner=false,review=false}){
  const si=document.documentElement.lang.startsWith('si');
  const t=x=>choose(x,si);
  const [page,setPage]=useState(null),[error,warn]=useState(false),[busy,setBusy]=useState(false);
  const path=review?'/introduction-reviews':'/introductions';
  async function load(offset=0,body){
    setBusy(true);warn(false);
    try{
      if(body){await call({path,method:'POST',body});}
      setPage({...await call({path:path+'?offset='+offset}),offset});
    }catch(e){if([401,403,404].includes(e.status)){setPage(null);}warn(true);}
    finally{setBusy(false);}
  }
  return <fieldset className="lk-form my-3 min-w-0" disabled={busy}>
    <button type="button" data-introductions onClick={()=>load()}>{t(review?'Review missing handovers|වාර්තා නොවූ භාරදීම් බලන්න':
      owner?'Reported handovers|දන්වා ඇති භාරදීම්':'Missing a handover or commission?|භාරදීම හෝ කොමිස් ගාස්තුව සටහන් වී නැද්ද?')}</button>
    {error&&<p role="alert">{t('Check the latest case and try again.|නවතම පැමිණිල්ල බලා නැවත උත්සාහ කරන්න.')}</p>}
    {page&&<>
      <p>{t('Quixo checks the introduction privately. A report does not confirm keys, create a fee or affect ratings.|හඳුන්වාදීම පෞද්ගලිකව පරීක්ෂා කරමු. වාර්තාවෙන් යතුරු භාරදීම තහවුරු වීමක්, ගාස්තුවක් හෝ ඇගයීමක් සිදු නොවේ.')}</p>
      {!page.items.length&&<p>{t('No matching introductions.|අදාළ හඳුන්වාදීම් නැත.')}</p>}
      {page.items.map(row=><details className="break-words" key={row.id+':'+row.revision} open={!!row.caseId}>
        <summary>{row.title} · {sriTime(Date.parse(row.at),si)} · {row.caseId||row.id.slice(0,8)}</summary>
        {row.messages.map((m,i)=><p key={i} className="whitespace-pre-wrap">{t(words[m.role])} · {m.source} · {m.text}</p>)}
        {row.caseId&&<p role="status">{row.outcome||row.assigned||t('Waiting for a Quixo reviewer.|පරීක්ෂකයෙකු බලාපොරොත්තුවෙන්.')}</p>}
        {row.actions.map(action=><form className="lk-form" key={action} onSubmit={e=>{
          e.preventDefault();const value=new FormData(e.currentTarget).get('text');
          load(page.offset,{id:row.id,revision:row.revision,action,data:value?{text:value.trim()}:{}});
        }}>
          {['report','reply','close'].includes(action)&&<label>{t(action==='close'?'Outcome for both parties. Omit private details.|දෙපාර්ශ්වයටම තීරණය. රහස් විස්තර ලියන්න එපා.':
            'Tell the reviewer what happened and when. Give an evidence reference. Omit bank details.|සිදු වූ දේ සහ දිනය පරීක්ෂකයාට කියන්න. සාක්ෂි යොමුව දෙන්න. බැංකු විස්තර ලියන්න එපා.')}
            <textarea name="text" minLength={4} maxLength={500} required/></label>}
          <button data-intro-action={action}>{t(words[action])}</button>
        </form>)}
      </details>)}
      {page.offset>0&&<button onClick={()=>load(page.offset-10)}>{t('Previous|පෙර')}</button>}
      {page.more&&<button onClick={()=>load(page.offset+10)}>{t('Next|ඊළඟ')}</button>}
      <button type="button" onClick={()=>setPage(null)}>{t('Close|වසන්න')}</button>
    </>}
  </fieldset>;
}
