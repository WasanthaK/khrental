import {useEffect,useRef,useState} from 'react';
import {sriTime} from './coordinationText.js';
import {choose,translate} from './lettingText.js';

// The parent owns the command transport. This choice has no billing or navigation API.
export function TrialOffer({trial,send,si,busy=false,practice=false}) {
  const t=pair=>translate(pair,si);
  const [shownDate]=useState(trial.endDate);
  return <>
      {practice?<h3>{choose('{owner}, would you like to try managing this home for 45 days?|{owner}, මේ නිවස කළමනාකරණය කිරීම දින 45ක් අත්හදා බලන්න කැමතිද?',si)}</h3>:<h3>{t('Try rent management free for 45 days|දින 45ක් නොමිලේ කුලී කළමනාකරණය අත්හදා බලන්න')}</h3>}
      {!practice&&<p>{t('Prepare invoices and track rent for this home. No card or automatic charge.|මෙම නිවසට ඉන්වොයිසි සකසා කුලී ගෙවීම් බලන්න. කාඩ්පතක් හෝ ස්වයංක්‍රීය අය කිරීමක් නැහැ.')}</p>}
      <p>{t(practice?'Choose in this test before|මෙම පරීක්ෂණයේ තේරීම කළ යුතු අවසන් වේලාව':'Accept before|පිළිගත හැකි අවසන් වේලාව')} <strong><time dateTime={new Date(trial.until).toISOString()}>{sriTime(trial.until,si)}</time></strong> · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p>
      <p>{t('If you start now, your 45 days end on|දැන් ඇරඹුවොත් දින 45 අවසන් වන දිනය')} <strong className="whitespace-nowrap">{si?trial.endDate:new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'Asia/Colombo'}).format(new Date(trial.endDate))}</strong></p>
      {shownDate!==trial.endDate&&<p role="status" data-trial-changed>{t('It is a new day in Sri Lanka. Check the new end date before you choose.|ශ්‍රී ලංකාවේ නව දිනයක් උදා වී ඇත. තෝරා ගැනීමට පෙර නව අවසන් දිනය බලන්න.')}</p>}
      <button type="button" disabled={busy} data-trial-start className="lk-primary" onClick={()=>send('startTrial',{endDate:trial.endDate})}>{t(practice?'Start the practice trial|පුහුණුව සඳහා අරඹන්න':'Start my free trial|නොමිලේ අරඹන්න')}</button>
      <button type="button" disabled={busy} data-trial-decline className="my-2" onClick={()=>send('declineTrial',{})}>{t('Decline trial|අත්හදා බැලීම ප්‍රතික්ෂේප කරන්න')}</button>
  </>;
}

export function PrivateTrial({management,expiresAt,si,busy,send}) {
  const {trial,revision}=management;
  const t=pair=>translate(pair,si);
  const offer=trial.status==='offered';
  const pending=useRef(null),result=useRef(null);
  useEffect(()=>{
    if (!busy&&pending.current===trial.status) {
      pending.current=null;
      result.current?.focus();
    }
  },[busy,trial.status]);
  const expires=new Date(expiresAt).getTime();
  const deadline=Math.min(trial.until??expires,expires);
  return <section className="my-4 border-y py-3" data-role="owner" data-private-trial={trial.status}>
    <strong className="lk-role">{t('Owner · Practice only|හිමිකාරිය · පුහුණුවට පමණි')}</strong>
    <p>{t('Optional. Your choice leaves the broker fee unchanged. No subscription or charge.|මෙය අනිවාර්ය නැහැ. ඔබේ තේරීමෙන් තැරැව්කරුගේ ගාස්තුව වෙනස් වෙන්නේ නැහැ. ගෙවීම් සැලැස්මක් හෝ මුදල් අය කිරීමක් නැහැ.')}</p>
    {offer&&<TrialOffer trial={{...trial,until:deadline}} si={si} busy={busy} practice
      send={(decision,data)=>{
        pending.current=decision==='startTrial'?'active':'declined';
        send('trial',{decision,revision,data});
      }}/>}
    {!offer&&<div ref={result} tabIndex={-1} data-trial-result
      role={['missed','ended'].includes(trial.status)?'status':undefined}>
      {trial.status==='active'&&<p>{t('Practice trial active until|ආදර්ශ අත්හදා බැලීම අවසන් වන්නේ')} <strong>{sriTime(trial.end,si)}</strong></p>}
      {trial.status==='declined'&&<p>{t('You declined the practice trial.|ඔබ ආදර්ශ අත්හදා බැලීම ප්‍රතික්ෂේප කළා.')}</p>}
      {trial.status==='missed'&&<p>{t('The seven days to accept have passed.|පිළිගැනීමට තිබූ දින හත අවසන්.')}</p>}
      {trial.status==='ended'&&<p>{t('The practice trial has ended.|ආදර්ශ අත්හදා බැලීම අවසන්.')}</p>}
    </div>}
    {!offer&&<p>{t('Private test access ends on|පෞද්ගලික පරීක්ෂණයට ප්‍රවේශය අවසන් වන්නේ')} {sriTime(expires,si)} · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p>}
  </section>;
}
