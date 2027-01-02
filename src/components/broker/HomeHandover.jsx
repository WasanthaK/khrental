import BankSlip from './BankSlip.jsx';
import {CustomerCase,Receipts} from './FeeCases.jsx';
import {TrialOffer} from './TrialOffer.jsx';
import {useState} from 'react';
import {translate} from './lettingText.js';
import {rupees,sriTime,roles} from './coordinationText.js';
import {requestMssqlApi} from '../../services/mssqlApiClient';

const si=()=>document.documentElement.lang.startsWith('si');
const t=pair=>translate(pair,si());
const date=at=>sriTime(at,si());
const labels={
  copy:'Check the signed paper copy before giving the keys|යතුරු දීමට පෙර අත්සන් කළ පිටපත බලන්න',
  checkCopy:'Check that your signed copy is complete|අත්සන් කළ පිටපත සම්පූර්ණදැයි බලන්න',
  give:'Give the renter the keys|කුලී නිවැසියාට යතුරු දෙන්න',
  correct:'The renter reported missing pages. Check the complete signed copy together.|පිටු අඩු බව කුලී නිවැසියා දන්වා ඇත. අත්සන් කළ පිටපත එකට පරීක්ෂා කරන්න.',
  receive:'Confirm you received the keys|යතුරු ලැබුණු බව තහවුරු කරන්න',
  confirm:'Finish the handover|යතුරු භාරදීම සම්පූර්ණ කරන්න',
  done:'Both of you confirmed the keys|දෙදෙනාම යතුරු භාරදීම තහවුරු කළා',
  blocked:'Check signing, payments and move-in details before giving the keys.|යතුරු දීමට පෙර අත්සන්, ගෙවීම් හා පදිංචි වීමේ විස්තර බලන්න.'
};

function KeySteps({v,send}) {
  const owner=v.role==='owner',mine=v.turn===v.role;
  if (v.closed) {return <h3>{t('Tenancy closed|කුලී කාලය අවසන්')}</h3>;}
  const waiting=v.step==='checkCopy'?'Wait for the renter to check the signed copy.|කුලී නිවැසියා අත්සන් කළ පිටපත පරීක්ෂා කරන තුරු ඉන්න.':owner?'Waiting for the renter to confirm receipt.|කුලී නිවැසියා යතුරු ලැබුණු බව තහවුරු කරන තුරු ඉන්න.':
    v.step==='confirm'?'You confirmed receipt. The owner finishes the handover.|ඔබ යතුරු ලැබුණු බව තහවුරු කළා. හිමිකරු භාරදීම සම්පූර්ණ කරයි.':
      'The owner will confirm when the keys are ready.|යතුරු සූදානම් වූ විට හිමිකරු තහවුරු කරයි.';
  return <>
    <div role="status" aria-atomic="true">
      <div className="lk-role">{t(roles[v.role])} · {t(v.handed?'Keys handed over|යතුරු භාර දුන්නා':mine?'Your turn|ඔබේ වාරය':'Please wait|රැඳී සිටින්න')}</div>
      {v.nextName&&<p><strong>{t(roles[v.turn])} · <bdi>{v.nextName}</bdi></strong></p>}
      <h3>{t(mine||v.handed?labels[v.step]:waiting)}</h3>
    </div>
    {v.handed&&<p>{date(v.handed)}</p>}
    {owner&&v.opening?<section data-opening-statement>
      <h3>{t('Received by key handover|යතුරු භාර දෙන විට ලැබුණු මුදල්')}</h3>
      <dl>
        <dt>{t('Deposit|තැන්පතුව')}</dt><dd>{rupees(v.opening.deposit)}</dd>
        <dt>{t('First rent|පළමු කුලිය')}</dt><dd>{rupees(v.opening.firstRent)}</dd>
      </dl>
      <p>{t(v.opening.firstRent>0?
        'First rent received. Do not collect it again.|පළමු කුලිය ලැබුණා. එය නැවත අය කරන්න එපා.':
        'The renter pays the first rent on the agreed date.|කුලී නිවැසියා එකඟ වූ දිනයේ පළමු කුලිය ගෙවයි.')}</p>
    </section>:<dl><dt>{t('Deposit|තැන්පතුව')}</dt><dd>{rupees(v.deposit)}</dd>
      <dt>{t('First rent|පළමු කුලිය')}</dt><dd>{rupees(v.rent)} · {t(v.step==='blocked'?'Check payment details|ගෙවීම් විස්තර බලන්න':v.firstRentBeforeKeys?'Confirmed|තහවුරු කළා':'Pay on the agreed date|එකඟ වූ දින ගෙවන්න')}</dd></dl>}
    {v.actions.includes('sendCopy')&&<form className="lk-form" key="copy" onSubmit={e=>{
      e.preventDefault();send('sendCopy',{complete:true,pages:Number(new FormData(e.currentTarget).get('pages'))});
    }}>
      {v.paper&&<label>{t('Pages in the signed paper copy|අත්සන් කළ පිටපතේ පිටු ගණන')}
        <input required type="number" min="1" max="999" name="pages"/></label>}
      <label className="lk-check"><input type="checkbox" required name="complete"/>
        {t('I checked both signatures and gave the renter the complete copy.|අත්සන් දෙක පරීක්ෂා කර සම්පූර්ණ පිටපත කුලී නිවැසියාට දුන්නා.')}</label>
      <button className="lk-primary" data-key="copy">{t('Ask the renter to check the copy|පිටපත පරීක්ෂා කරන ලෙස ඉල්ලන්න')}</button>
    </form>}
    {v.actions.includes('acceptCopy')&&<>
      <p>{t('Check all pages and both signatures. Pages|සියලු පිටු හා අත්සන් දෙකම බලන්න. පිටු ගණන')} · {v.pages}</p>
      <button className="lk-primary" data-key="accept" onClick={()=>send('acceptCopy',{pages:v.pages})}>
        {t('My signed copy is complete|අත්සන් කළ මගේ පිටපත සම්පූර්ණයි')}</button>
      <button className="mt-2" data-key="return" onClick={()=>send('returnCopy',{})}>{t('A page is missing|පිටුවක් අඩුයි')}</button>
    </>}
    {v.actions.includes('giveKeys')&&<form key="give" className="lk-form" onSubmit={e=>{
      e.preventDefault();send('giveKeys',{complete:true});
    }}>
      <label className="lk-check"><input type="checkbox" required name="complete"/>
        {t('I checked the signed agreement and required payments.|අත්සන් කළ ගිවිසුම සහ අවශ්‍ය ගෙවීම් පරීක්ෂා කළා.')}</label>
      <button className="lk-primary" data-key="give">{t('I gave the keys to the renter|මම යතුරු භාර දුන්නා')}</button>
    </form>}
    {v.actions.includes('receiveKeys')&&<button className="lk-primary" data-key="receive" onClick={()=>send('receiveKeys',{received:true})}>
      {t('I received the keys|මට යතුරු ලැබුණා')}</button>}
    {v.handed&&!v.firstRentBeforeKeys&&!owner&&<p>{t('On the agreed date, send your redacted bank slip with the first rent invoice.|එකඟ වූ දින පළමු කුලී ඉන්වොයිසිය සමඟ රහස් තොරතුරු වැසූ බැංකු පත්‍රිකාව යවන්න.')} <a className="underline" href="/rentee/invoices">{t('Open my invoices|මගේ ඉන්වොයිසි බලන්න')}</a></p>}
    {v.actions.includes('confirmHandover')&&<>
      {v.due&&<p className="lk-warning">{t('When you confirm, you owe the broker|තහවුරු කළ විට තැරැව්කරුට ගෙවිය යුතුයි')} · {v.broker} · {rupees(v.due)}</p>}
      <button className="lk-primary" data-key="finish" onClick={()=>send('confirmHandover',{fee:v.due??null})}>
        {t('Confirm handover|භාරදීම තහවුරු කරන්න')}</button>
    </>}
  </>;
}

const trialMessages={
  existing:'Your existing billing arrangements stay unchanged.|දැනට ඇති ගෙවීම් සැලැස්ම වෙනස් වන්නේ නැහැ.',
  missed:'The seven days to accept have passed.|පිළිගැනීමට තිබූ දින හත අවසන්.',
  used:'This home already had a trial.|මෙම නිවස සඳහා අත්හදා බැලීම දැනටමත් භාවිත කර ඇත.',
  declined:'You declined the trial.|ඔබ අත්හදා බැලීම ප්‍රතික්ෂේප කළා.',
  ended:'Your trial has ended.|අත්හදා බැලීම අවසන්.'
};

function Trial({v,send,refresh}) {
  const {trial,statement}=v;
  const [message,show]=useState(''),[working,setWorking]=useState(false);
  const draft=async e=>{
    e.preventDefault();setWorking(true);
    const billingPeriod=new FormData(e.currentTarget).get('period');
    const data=await requestMssqlApi('/api/billing/monthly-invoices',{method:'POST',
      body:{billingPeriod,agreementId:v.agreement}}).catch(()=>null);
    show(!data||data.errors?.length?'Check the dates, rent allocation or plan and try again.|දින, කුලී වෙන් කිරීම හෝ සැලැස්ම බලන්න.':
      data?.created?.length?'Draft ready. Review it in Invoices.|කෙටුම්පත සූදානම්. ඉන්වොයිසි බලන්න.':
        'Check the period or an existing draft.|කාලය හෝ පවතින කෙටුම්පත බලන්න.');
    setWorking(false);await refresh();
  };
  if (!trial) {return null;}
  return <section className="mt-5 border-t pt-4" data-trial={trial.status}>
    {trial.status==='offered'?<TrialOffer trial={trial} send={send} si={si()}/>:trial.status==='active'?<>
      <div className="lk-role">{t('Trial active until|නොමිලේ භාවිතය අවසන් වන්නේ')} {date(trial.end)}</div>
      <p>{t('Sri Lanka time. No automatic charge.|ශ්‍රී ලංකා වේලාව. ඉබේ අය කිරීමක් නැහැ.')}</p>
      <h3>{t('Rent for this home|මෙම නිවසේ කුලිය')}</h3>
      {!statement.length&&<p>{t('No invoices yet. Start with a draft. Nothing is sent.|තවම ඉන්වොයිසි නැහැ. කෙටුම්පතක් සකසන්න. කිසිවක් යවන්නේ නැහැ.')}</p>}
      {statement.some(row=>row.status==='draft')&&<p>{t('Owner, check the draft in Invoices before sending it.|හිමිකරු, යැවීමට පෙර ඉන්වොයිසි යටතේ කෙටුම්පත බලන්න.')}</p>}
      {statement.map(row=><div className="my-3 border-b pb-3" data-rent-period={row.period} key={row.period}>
        <strong>{row.period} · {row.status==='draft'?t('Draft|කෙටුම්පත'):t('Invoice|ඉන්වොයිසිය')}</strong>
        <p>{t('Total|මුළු මුදල')} {rupees(row.total)} · {t('Paid|ගෙවූ මුදල')} {rupees(row.paid)}</p>
        <p>{t('Balance|ශේෂය')} {rupees(Math.round((row.total-row.paid)*100)/100)} · {t('Receipts|රිසිට්පත්')} {row.receipts}</p>
        {row.due&&row.total>row.paid&&<p>{t(row.status==='draft'?'Draft due date|කෙටුම්පතේ ගෙවිය යුතු දිනය':'Due date|ගෙවිය යුතු දිනය')} · <time dateTime={row.due.slice(0,10)}>{row.due.slice(0,10)}</time></p>}
      </div>)}
      <form className="lk-form" onSubmit={draft}>
        <label>{t('Billing month|බිල් මාසය')}<input type="month" required name="period" defaultValue={v.firstPeriod} min={v.firstPeriod}/></label>
        <button data-make-draft className="lk-primary" disabled={working}>{t('Prepare rent invoice draft|කුලී ඉන්වොයිසි කෙටුම්පත සකසන්න')}</button>
      </form>
      {message&&<p role="status">{t(message)}</p>}
    </>:<p>{t(trialMessages[trial.status])} {trial.status!=='existing'&&t('No automatic charge. Keep access to your records.|ඉබේ අය කිරීමක් නැහැ. ඔබේ වාර්තා තවමත් බලන්න පුළුවන්.')}</p>}
    <a className="underline" href={'/dashboard/agreements/'+v.agreement}>{t('Agreement|ගිවිසුම')}</a> · <a className="underline" href="/dashboard/invoices">{t('Invoices and receipts|ඉන්වොයිසි සහ රිසිට්පත්')}</a>
  </section>;
}

function MovePayment({v,send}) {
  const p=v.payment,owner=v.role==='owner',mine=v.role===v.turn;
  const kind={deposit:'Deposit|තැන්පතුව',rent:'First rent|පළමු කුලිය',combined:'Deposit and first rent|තැන්පතුව හා පළමු කුලිය'};
  return <section data-move-payment={p.kind}>
    <div role="status">
      <strong className="lk-role">{t(roles[v.turn])}{v.nextName&&<> · <bdi>{v.nextName}</bdi></>} {mine&&<>· {t('Your turn|ඔබේ වාරය')}</>}</strong>
      <h3>{t(kind[p.kind])} · {rupees(p.amount)}</h3>
      {p.kind==='combined'&&<p>{t(kind.deposit)} {rupees(p.deposit)} + {t(kind.rent)} {rupees(p.rent)}</p>}
      {p.returned&&<p>{t('The slip did not match. Check the details together. Do not pay again.|පත්‍රිකාව ගැළපුණේ නැහැ. එක්ව විස්තර බලන්න. නැවත ගෙවන්න එපා.')}</p>}
      {!mine&&<p>{t(owner?'Wait for the renter’s bank slip before handing over keys.|යතුරු දීමට පෙර කුලී නිවැසියාගේ බැංකු පත්‍රිකාව ලැබෙන තුරු ඉන්න.':
        'Wait for the owner to check the credit. Do not pay again.|හිමිකරු බැරවීම පරීක්ෂා කරන තුරු ඉන්න. නැවත ගෙවන්න එපා.')}</p>}
    </div>
    {mine&&!owner&&<>
      <p>{t('Send the slip for this payment before collecting the keys. You do not need to enter your bank account number.|යතුරු ලබාගැනීමට පෙර මෙම ගෙවීමේ පත්‍රිකාව යවන්න. ඔබේ බැංකු ගිණුම් අංකය ඇතුළත් කිරීමට අවශ්‍ය නැහැ.')}</p>
      <BankSlip send={send} payment={p}/>
    </>}
    {mine&&owner&&<>
      <p>{t('Check this reference and amount in your bank account.|ඔබේ බැංකු ගිණුමේ මෙම යොමුව හා මුදල පරීක්ෂා කරන්න.')} · <bdi>{p.reference}</bdi>{p.sentAt&&<> · {t('Reported|වාර්තා කළේ')} {date(p.sentAt)}</>}</p>
      <button className="lk-primary" data-confirm-move onClick={()=>send('confirmMoveCredit',{received:true,amount:p.amount})}>
          {t('I checked the credit and it matches|බැර වූ මුදල පරීක්ෂා කළා. එය ගැළපෙනවා')}</button>
        <button data-return-move onClick={()=>send('returnMoveSlip',{})}>{t('Ask for corrected proof|නිවැරදි සාක්ෂිය ඉල්ලන්න')}</button>
    </>}
  </section>;
}

function Commission({v,send,loadSlip}) {
  const f=v.fee,broker=v.role==='broker';
  const inReview=f.dispute?.needsDelivery||['waiting','review','appeal'].includes(f.dispute?.stage);
  return <section data-fee={f.status} className="border-t mt-5 pt-4">
    <h3>{t('Broker fee|තැරැව්කරුගේ ගාස්තුව')} · {rupees(f.amount)}</h3>
    <p>{broker?v.title:f.broker}</p>
    {f.original>f.amount&&<p>{t('Original fee|මුල් ගාස්තුව')} · {rupees(f.original)} · {t('Fee reduced by|ගාස්තු අඩුවීම')} {rupees(f.original-f.amount)}</p>}
    <p>{t('Confirmed|තහවුරු කළ මුදල')} · {rupees(f.paid)}<br/>
      <strong>{t('Still due|ගෙවීමට ඉතිරි මුදල')} · {rupees(f.remaining)}</strong></p>
    <Receipts entries={f.credits}/>
    {f.unpaid&&!f.dispute&&<p role="status">{t('The broker reported an unpaid balance. Check with each other before paying again.|ගෙවීමට ඉතිරි මුදලක් ඇති බව තැරැව්කරු දන්වා ඇත. නැවත ගෙවීමට පෙර අනෙක් පාර්ශ්වයෙන් විමසන්න.')}</p>}
    {f.verified&&<p role="status">{t(broker?'Payment complete · Receipt issued|ගෙවීම අවසන් · රිසිට්පත නිකුත් විය':'Payment complete · Your proof matched|ගෙවීම අවසන් · සාක්ෂිය ගැළපුණා')}</p>}
    {f.status==='mismatch'&&<p role="status">{t('The credit did not match. The owner should check the payment and send the correct slip.|ගිණුමට බැර වූ මුදල නොගැළපේ. හිමිකරු ගෙවීම පරීක්ෂා කර නිවැරදි පත්‍රිකාව යවන්න.')}</p>}
    {v.actions.includes('sendSlip')&&<>
      <p className="lk-role">{t(inReview?'Check the case below. If you already paid, send proof. Do not pay twice.|පහත පැමිණිල්ල බලන්න. දැනටමත් ගෙවා ඇත්නම් සාක්ෂි යවන්න. දෙවරක් ගෙවන්න එපා.':
        f.status==='mismatch'?'Send corrected proof. Do not pay twice.|නිවැරදි සාක්ෂිය යවන්න. දෙවරක් ගෙවන්න එපා.':'Your turn. Pay the broker by bank and send proof.|ඔබේ වාරය. බැංකුව හරහා තැරැව්කරුට ගෙවා සාක්ෂිය යවන්න.')}</p>
      <details data-slip-form>
        <summary>{t('Add a bank slip|බැංකු පත්‍රිකාවක් එක් කරන්න')}</summary>
        <BankSlip send={send} remaining={f.remaining}/>
      </details>
    </>}
    {broker&&!f.pending&&f.remaining>0&&!f.dispute&&<p>{t('Waiting for the owner to send proof.|හිමිකරු සාක්ෂි යවන තෙක් රැඳී සිටින්න.')}</p>}
    {f.reference&&<p>{t('Bank reference|බැංකු යොමුව')} · {f.reference}</p>}
    {f.status==='checking'&&!broker&&<p>{t('Waiting for the broker to check the bank credit. Do not pay again.|තැරැව්කරු බැංකු බැරවීම බලන තුරු ඉන්න. නැවත ගෙවන්න එපා.')}</p>}
    {v.actions.includes('matchCredit')&&<>
      <p className="lk-role">{t('Your turn. Check your bank credit.|ඔබේ වාරය. ගිණුමට බැර වූ මුදල බලන්න.')} · {rupees(f.submitted)}
        {f.sentAt&&<> · {t('Reported|වාර්තා කළේ')} {date(f.sentAt)}</>}</p>
      <details data-bank-credit><summary>{t('I received this payment|මෙම ගෙවීම මට ලැබුණා')}</summary>
        <BankSlip send={send} operation="matchCredit" credit={{amount:f.submitted,reference:f.reference}}/>
      </details>
      <button data-mismatch onClick={()=>send('reportMismatch',{})}>{t('The credit does not match|බැරවීම නොගැළපේ')}</button>
    </>}
    <CustomerCase key={[f.dispute?.id,f.dispute?.stage==='appeal',v.role].join('-')} v={v} send={send} loadSlip={loadSlip} PhotoForm={BankSlip}/>
  </section>;
}

function ServiceRating({v,send}){
  const broker=v.role==='broker',scores=v.fee?.scores;
  return <section data-service-rating className="mt-4 border-t pt-3">
    {v.actions.includes('rateService')&&<p>{t('Rate the service by|සේවාව ඇගයිය යුතු දිනය')} · {date(v.rating.until)}</p>}
    {v.rating.submitted&&<p role="status">{t('Your rating is saved.|ඔබේ ඇගයීම සුරැකුණා.')}</p>}
    {v.actions.includes('rateService')&&<form className="lk-form" onSubmit={e=>{
      e.preventDefault();send('rateService',{score:Number(new FormData(e.currentTarget).get('score'))});
    }}>
      <label>{t(broker?'Rate the owner (optional)|හිමිකරු ඇගයීම (අනිවාර්ය නැත)':'Rate the broker (optional)|තැරැව්කරු ඇගයීම (අනිවාර්ය නැත)')}
        <select name="score" required defaultValue=""><option value="">{t('Choose|තෝරන්න')}</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label>
      <button data-rate>{t('Save rating|ඇගයීම සුරකින්න')}</button>
    </form>}
    {!scores&&v.actions.includes('rateService')&&<p>{t(v.role==='renter'?'Your rating stays private for 14 days. Only combined ratings are shown.|ඔබේ ඇගයීම දින 14ක් රහසිගතයි. පෙන්වන්නේ සමස්ත ඇගයීම් පමණයි.':'Scores stay hidden until both people rate or 14 days pass. Payment is separate.|දෙදෙනාම ඇගයූ පසු හෝ දින 14කට පසු පෙන්වයි. ගෙවීම වෙනමයි.')}</p>}
    {scores?.owner&&<p>{t('Broker|තැරැව්කරු')} {scores.owner}/5</p>}
    {scores?.broker&&<p>{t('Owner|හිමිකරු')} {scores.broker}/5</p>}
  </section>;
}

export default function HomeHandover({view:v,busy,warning,send,refresh,loadSlip}) {
  return <section className="lk-flow" data-role={v.role} data-stage="keys" data-keys={v.step}>
    <fieldset disabled={busy} className="lk-body min-w-0">
      {warning&&<p role="alert">{warning}</p>}
      {v.role!=='broker'&&<h2><bdi>{v.title}</bdi>{v.renterName&&<> · <bdi>{v.renterName}</bdi></>}</h2>}
      {v.payment?<MovePayment key={v.payment.pending||'new'} v={v} send={send}/>:
        v.role!=='broker'&&<KeySteps v={v} send={send}/>}
      {v.review&&<p className="lk-warning">{t('Quixo support needs to review this broker fee. Wait before paying.|මෙම තැරැව් ගාස්තුව ක්වික්සෝ සහාය අංශය පරීක්ෂා කළ යුතුයි. ගෙවීමට පෙර රැඳී සිටින්න.')}
        {v.caseId&&<> <a className="underline" href={'mailto:support@quixo.online?subject=Broker%20fee%20'+v.caseId}>{t('Contact support about case|සහාය අංශයට දන්වන්න')} · {v.caseId}</a></>}</p>}
      {/* Keep a redacted draft through trial and rating changes. Reset it when the payment changes. */}
      {v.fee&&<Commission key={`${v.fee.pending??'new'}:${v.fee.remaining}:${v.fee.status}`} v={v} send={send} loadSlip={loadSlip}/>}
      {v.rating&&(v.rating.submitted||v.fee?.scores||v.actions.includes('rateService'))&&<ServiceRating v={v} send={send}/>}
      {v.trial&&<Trial v={v} send={send} refresh={refresh}/>}
      <button type="button" className="mt-4" data-refresh onClick={refresh}>{t('Refresh progress|ප්‍රගතිය නැවත බලන්න')}</button>
    </fieldset>
  </section>;
}
