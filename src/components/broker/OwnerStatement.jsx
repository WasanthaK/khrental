import {OwnerPlanPreview} from './OwnerPlanPreview.jsx';
import {useState} from 'react';
import {rupees} from './coordinationText.js';
import {translate} from './lettingText.js';
import {rentStatement,statementCsv} from './rentStatement.js';

const steps={
  check:'Owner, check this balance before collecting rent.|හිමිකරු, කුලිය අය කිරීමට පෙර ශේෂය බලන්න.',
  review:'Owner, check the payment proof before sending a reminder.|හිමිකරු, සිහිකැඳවීමක් යැවීමට පෙර ගෙවීමේ සාක්ෂිය බලන්න.',
  correct:'The renter needs to correct the payment proof.|කුලී නිවැසියා ගෙවීමේ සාක්ෂිය නිවැරදි කළ යුතුයි.',
  overdue:'Rent is overdue. The owner can send a reminder from the invoice.|කුලිය ගෙවිය යුතු දිනය පසු වී ඇත. හිමිකරුට ඉන්වොයිසියෙන් සිහිකැඳවීමක් යැවිය හැකියි.',
  draft:'Owner, review the draft before sending it.|හිමිකරු, යැවීමට පෙර කෙටුම්පත බලන්න.',
  due:'The renter pays the balance by the due date.|කුලී නිවැසියා නියමිත දිනයට ඉතිරි මුදල ගෙවයි.',
  settled:'Paid in full.|සම්පූර්ණයෙන් ගෙවා ඇත.'
};

function download(title,items,si){
  const url=URL.createObjectURL(new Blob([statementCsv(title,items,si)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download='Quixo-rent-statement.csv';
  try {link.click();} finally {setTimeout(()=>URL.revokeObjectURL(url),10000);}
}

export function OwnerStatement({v,si}){
  const t=pair=>translate(pair,si);
  const [failed,setFailed]=useState(false);
  const history=v.trial.status==='ended';
  const {items,credited,open,receipts,check}=rentStatement(history?v.records:v.statement,v.today);
  if(!items.length){
    return history?null:<p>{t('Owner, prepare your first draft. You can review it before sending.|හිමිකරු, පළමු කෙටුම්පත සකසන්න. යැවීමට පෙර එය බලන්න පුළුවන්.')}</p>;
  }
  return <section data-statement={history?'history':'active'}>
    <h3>{t(history?'Issued invoices|නිකුත් කළ ඉන්වොයිසි':'Rent statement|කුලී ගිණුම් වාර්තාව')}</h3>
    {!check&&items.length>1&&<dl className="lk-rent-comparison">
      <dt>{t('Verified payments|තහවුරු කළ ගෙවීම්')}</dt><dd>{rupees(credited)}</dd>
      <dt>{t('Receipts|රිසිට්පත්')}</dt><dd>{receipts}</dd>
      <dt>{t('Outstanding on issued invoices|නිකුත් කළ ඉන්වොයිසිවල ශේෂය')}</dt><dd>{rupees(open)}</dd>
    </dl>}
    {items.some(row=>row.task==='draft')&&<p>{t('Draft balances are excluded from the amount due.|ගෙවිය යුතු මුදලට කෙටුම්පත්වල ශේෂ ඇතුළත් නැහැ.')}</p>}
    {items.map(row=><section className="my-3 border-b pb-3" key={row.id||row.period} data-rent-period={row.period}>
      <strong>{row.period} · {t(row.task==='draft'?'Draft|කෙටුම්පත':'Invoice|ඉන්වොයිසිය')}</strong>
      <p>{t('Total|මුළු මුදල')} {rupees(row.total)} · {t('Paid|ගෙවූ මුදල')} {rupees(row.paid)}</p>
      <p><strong>{t('Balance|ශේෂය')} {rupees(row.balance)}</strong> · {t('Receipts|රිසිට්පත්')} {row.receipts}</p>
      {row.due&&row.balance>0&&<p>{t(row.task==='draft'?'Draft due date|කෙටුම්පතේ ගෙවිය යුතු දිනය':'Due date|ගෙවිය යුතු දිනය')} · <time dateTime={row.due}>{row.due}</time></p>}
      {!history&&<p className="lk-next">{t(steps[row.task])}</p>}
      {row.reminded&&<p>{t('Last reminder|අවසන් සිහිකැඳවීම')} · {row.reminded.slice(0,10)}</p>}
      {row.id&&<a className="underline inline-block py-2" href={'/dashboard/invoices/'+encodeURIComponent(row.id)}>
        {t(row.task==='draft'?'Open draft|කෙටුම්පත බලන්න':row.receipts?'View invoice and receipts|ඉන්වොයිසිය සහ රිසිට්පත් බලන්න':'Open invoice|ඉන්වොයිසිය බලන්න')} · {row.period}</a>}
    </section>)}
    <button type="button" data-statement-csv className="lk-secondary" onClick={()=>{
      try {download(v.title,items,si);setFailed(false);} catch {setFailed(true);}
    }}>{t('Download statement (CSV)|වාර්තාව බාගන්න (CSV)')}</button>
    {failed&&<p role="alert">{t('Download failed. Try again.|බාගත කිරීම අසාර්ථකයි. නැවත උත්සාහ කරන්න.')}</p>}
  </section>;
}

export function TrialChoice({v,send,si}){
  const t=pair=>translate(pair,si);
  const interest=v.actions.includes('expressInterest'),records=v.actions.includes('keepRecords');
  const choice=v.trialChoice?.value;
  return <section className="mt-4 border-t" data-trial-choice={choice||'none'}>
    <h3>{t('After the trial|අත්හදා බැලීමෙන් පසු')}</h3>
    <p>{t('Without a plan, you can still view the agreement, issued invoices and receipts. You won’t be able to create new rent invoices.|සැලසුමක් නැතත් ගිවිසුම, නිකුත් කළ ඉන්වොයිසි සහ රිසිට්පත් බලන්න පුළුවන්. අලුත් කුලී ඉන්වොයිසි හදන්න බැහැ.')}</p>
    {choice&&!v.planPreview&&<p role="status" className="lk-role">{t(choice==='interest'?
      'Interest saved. You have not subscribed.|ඔබේ කැමැත්ත සුරැකුණා. ගෙවන සැලසුමක් ආරම්භ වී නැහැ.':
      'Records only selected. Your trial runs to the end date.|වාර්තා පමණක් තෝරා ඇත. අත්හදා බැලීම අවසන් දිනය දක්වා පවතී.')}</p>}
    {v.planPreview&&<OwnerPlanPreview key={v.revision} v={v} si={si} send={send}/>}
    {(interest||records)&&<div className="lk-buttons">
      {!v.planPreview&&<span>{t('Optional. No subscription or charge.|තේරීම අනිවාර්ය නැහැ. සැලසුමක් ඇරඹෙන්නේ හෝ මුදල් අය වන්නේ නැහැ.')}</span>}
      {interest&&<button type="button" data-interest onClick={()=>send('expressInterest',{})}>{t('I’m interested in continuing|දිගටම භාවිත කිරීමට කැමතියි')}</button>}
      {records&&<button type="button" data-records-only onClick={()=>send('keepRecords',{})}>{t('Keep records only|වාර්තා පමණක් තබාගන්න')}</button>}
    </div>}
  </section>;
}
