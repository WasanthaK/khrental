import {useState} from 'react';
import {rupees,sriTime} from './coordinationText.js';
import {translate} from './lettingText.js';

export function OwnerPlanPreview({v,si,send}) {
  const t=pair=>translate(pair,si);
  const [acknowledged,setAcknowledged]=useState(false);
  const {homes,monthly,first,additional,trialEnd,selected}=v.planPreview;
  return <section data-owner-preview={selected?'saved':'review'} className="my-4">
    <h4>{t('Monthly rent management plan|මාසික කුලී කළමනාකරණ සැලසුම')}</h4>
    <p className="lk-role" role="status">{t(selected?
      'Choice saved. You’ll need to confirm payment separately to start the plan.|තේරීම සුරැකුණා. සැලසුම අරඹන්න ඔබ ගෙවීම වෙනම තහවුරු කළ යුතුයි.':
      'Saving your choice won’t start a subscription or charge you.|තේරීම සුරැකීමෙන් සැලසුමක් ඇරඹෙන්නේ හෝ මුදල් අය වන්නේ නැහැ.')}</p>
    <strong>{v.title}</strong>
    <p>{t('Your free trial ends on|නොමිලේ භාවිතය අවසන් වන්නේ')} <time className="whitespace-nowrap" dateTime={new Date(trialEnd).toISOString()}>{sriTime(trialEnd,si)}</time> · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p>
    <dl className="lk-rent-comparison">
      <dt>{t('Selected rentals including this home|මේ නිවස ඇතුළුව තෝරාගත් නිවාස ගණන')}</dt><dd>{homes}</dd>
      <dt>{t('Due today|අද ගෙවිය යුතු මුදල')}</dt><dd>{rupees(0)}</dd>
      <dt>{t('Estimated monthly total after trials|නොමිලේ කාලයෙන් පසු ඇස්තමේන්තුගත මාසික එකතුව')}</dt><dd>{rupees(monthly)}</dd>
    </dl>
    <p>{t('First rental|පළමු නිවස')} {rupees(first)} · {t('Each additional rental|එක් එක් අමතර නිවස')} +{rupees(additional)}</p>
    <p>{t('Create invoices and track rent. Once you subscribe, the plan renews monthly. Cancel before the next bill to stop future charges.|කුලී ඉන්වොයිසි සකසා ගෙවීම් බලන්න. ඔබ දායක වූ පසු සැලසුම මාසිකව අලුත් වෙනවා. ඉදිරි ගාස්තු නවත්වන්න ඊළඟ බිලට පෙර අවලංගු කරන්න.')}</p>
    {!selected&&v.actions.includes('saveOwnerPlan')&&<div className="lk-buttons">
      <label className="lk-check"><input type="checkbox" checked={acknowledged} onChange={e=>setAcknowledged(e.target.checked)}/>
        {t('I’ve checked this home and the monthly price.|මම මේ නිවස සහ මාසික ගාස්තුව පරීක්ෂා කළා.')}</label>
      <button type="button" className="lk-primary" disabled={!acknowledged} data-confirm-preview onClick={()=>send('saveOwnerPlan',{acknowledged})}>
        {t('Save my choice|මගේ තේරීම සුරකින්න')}</button>
    </div>}
  </section>;
}
