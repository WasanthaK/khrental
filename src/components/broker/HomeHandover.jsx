import {useRef,useState} from 'react';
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
    <dl><dt>{t('Deposit|තැන්පතුව')}</dt><dd>{rupees(v.deposit)}</dd>
      <dt>{t('First rent|පළමු කුලිය')}</dt><dd>{rupees(v.rent)} · {t(v.step==='blocked'?'Check payment details|ගෙවීම් විස්තර බලන්න':v.firstRentBeforeKeys?'Confirmed|තහවුරු කළා':'Pay on the agreed date|එකඟ වූ දින ගෙවන්න')}</dd></dl>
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
    {trial.status==='offered'?<>
      <h3>{t('Try rent management free for 45 days|දින 45ක් නොමිලේ කුලී කළමනාකරණය අත්හදා බලන්න')}</h3>
      <p>{t('Prepare invoices and track rent for this home. No card or automatic charge.|මෙම නිවසට ඉන්වොයිසි සකසා කුලී ගෙවීම් බලන්න. කාඩ්පතක් හෝ ස්වයංක්‍රීය අය කිරීමක් නැහැ.')}</p>
      <p>{t('Accept before|පිළිගත හැකි අවසන් වේලාව')} <strong>{date(trial.until)}</strong> · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p>
      <p>{t('If you start now, your 45 days end on|දැන් ඇරඹුවොත් දින 45 අවසන් වන දිනය')} <strong className="whitespace-nowrap">{si()?trial.endDate:new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'Asia/Colombo'}).format(new Date(trial.endDate))}</strong></p>
      <button data-trial-start className="lk-primary" onClick={()=>send('startTrial',{endDate:trial.endDate})}>{t('Start my free trial|නොමිලේ අරඹන්න')}</button>
      <button data-trial-decline className="my-2" onClick={()=>send('declineTrial',{})}>{t('Decline trial|අත්හදා බැලීම ප්‍රතික්ෂේප කරන්න')}</button>
    </>:trial.status==='active'?<>
      <div className="lk-role">{t('Trial active until|නොමිලේ භාවිතය අවසන් වන්නේ')} {date(trial.end)}</div>
      <p>{t('Sri Lanka time. No automatic charge.|ශ්‍රී ලංකා වේලාව. ඉබේ අය කිරීමක් නැහැ.')}</p>
      <h3>{t('Rent for this home|මෙම නිවසේ කුලිය')}</h3>
      {!statement.length&&<p>{t('No invoices yet. Start with a draft. Nothing is sent.|තවම ඉන්වොයිසි නැහැ. කෙටුම්පතක් සකසන්න. කිසිවක් යවන්නේ නැහැ.')}</p>}
      {statement.map(row=><div className="my-3 border-b pb-3" key={row.period}>
        <strong>{row.period} · {row.status==='draft'?t('Draft|කෙටුම්පත'):t('Invoice|ඉන්වොයිසිය')}</strong>
        <p>{t('Total|මුළු මුදල')} {rupees(row.total)} · {t('Paid|ගෙවූ මුදල')} {rupees(row.paid)}</p>
        <p>{t('Balance|ශේෂය')} {rupees(Math.round((row.total-row.paid)*100)/100)} · {t('Receipts|රිසිට්පත්')} {row.receipts}</p>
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

function BankSlip({send,payment}) {
  const canvas=useRef(),anchor=useRef(),serial=useRef(0);
  const [ready,setReady]=useState(false),[problem,setProblem]=useState(false);
  const select=async e=>{
    const file=e.target.files?.[0],ticket=++serial.current;
    setReady(false);setProblem(false);
    try {
      if (!file||file.size>10000000||!['image/jpeg','image/png'].includes(file.type)) {throw Error();}
      const photo=await createImageBitmap(file);
      if (ticket!==serial.current||!canvas.current) {photo.close();return;}
      const scale=Math.min(1,1150/Math.max(photo.width,photo.height));
      const c=canvas.current;
      c.width=Math.round(photo.width*scale);c.height=Math.round(photo.height*scale);
      const ctx=c.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(photo,0,0,c.width,c.height);photo.close();
      if (c.width<120||c.height<80) {throw Error();}
      setReady(true);
    } catch {if(ticket===serial.current){setProblem(true);}}
  };
  const point=e=>{
    const c=canvas.current,r=c.getBoundingClientRect();
    return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height];
  };
  const submit=e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    let image=canvas.current.toDataURL('image/jpeg',0.76).split(',')[1];
    if (image.length>220000) {image=canvas.current.toDataURL('image/jpeg',0.54).split(',')[1];}
    if (image.length>220000) {setProblem(true);return;}
    send(payment?'sendMoveSlip':'sendSlip',{...(payment?{amount:payment.amount,kind:payment.kind}:{}),method:data.get('method'),reference:data.get('reference').trim(),image});
  };
  return <form className="lk-form" onSubmit={submit}>
    <label>{t('How did you pay?|ගෙවූ ආකාරය')}<select name="method">
      <option value="transfer">{t('Bank transfer|බැංකු හුවමාරුව')}</option>
      <option value="deposit">{t('Bank deposit|බැංකු තැන්පතුව')}</option>
    </select></label>
    <label>{t('Bank reference|බැංකු යොමුව')}<input name="reference" required minLength={payment?1:4} maxLength={payment?255:64} pattern={payment?undefined:"[a-zA-Z0-9][a-zA-Z0-9._\\/\\-]{3,63}"}/></label>
    <label>{t('Transfer or deposit slip (JPG or PNG)|බැංකු ගෙවීම් පත්‍රිකාව (JPG හෝ PNG)')}
      <input type="file" accept="image/jpeg,image/png" onChange={select} required/></label>
    <p>{t(payment?'Hide private details by dragging over them or use an edited photo. Leave the amount, date and reference visible. Only the owner receives this copy.|රහස් තොරතුරු මත ඇඟිල්ල ඇද වසන්න හෝ සංස්කරණය කළ ඡායාරූපයක් තෝරන්න. මුදල, දිනය හා යොමුව පෙනෙන්න තබන්න. පිටපත ලැබෙන්නේ හිමිකරුට පමණයි.':'Hide private details before sending. Drag over them on the photo or choose an edited photo. Only your broker receives this copy.|යැවීමට පෙර රහස් තොරතුරු වසන්න. ඡායාරූපයේ ඒ මත ඇඟිල්ල ඇදගෙන යන්න හෝ සංස්කරණය කළ ඡායාරූපයක් තෝරන්න. මෙම පිටපත ලැබෙන්නේ ඔබේ තැරැව්කරුට පමණයි.')}</p>
    <canvas aria-label={t('Slip preview|පත්‍රිකාව බලන්න')} ref={canvas} hidden={!ready} className="max-w-full touch-none"
      onPointerDown={e=>{anchor.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerCancel={()=>{anchor.current=null;}}
      onPointerUp={e=>{
        if (!anchor.current) {return;}
        const [x,y]=anchor.current,[a,b]=point(e),ctx=canvas.current.getContext('2d');
        ctx.fillStyle='black';ctx.fillRect(x,y,a-x,b-y);anchor.current=null;
      }}/>
    {problem&&<p role="alert">{t('Choose a clear, smaller JPG or PNG.|කුඩා පැහැදිලි JPG හෝ PNG ගොනුවක් තෝරන්න.')}</p>}
    <button type="reset" onClick={()=>{
      serial.current++;anchor.current=null;canvas.current.width=0;setReady(false);setProblem(false);
    }}>{t('Clear photo and details|ඡායාරූපය හා විස්තර මකන්න')}</button>
    <button data-send-slip className="lk-primary" disabled={!ready}>{t(payment?'Send proof to the owner|හිමිකරුට සාක්ෂිය යවන්න':'Send this copy to the broker|මෙම පිටපත තැරැව්කරුට යවන්න')}</button>
  </form>;
}

function MovePayment({v,send,loadSlip}) {
  const p=v.payment,owner=v.role==='owner',mine=v.role===v.turn;
  const [photo,setPhoto]=useState(''),[failed,fail]=useState(false);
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
      <p>{t('Compare the slip with your bank statement.|පත්‍රිකාව බැංකු ප්‍රකාශය සමඟ සසඳන්න.')} · <bdi>{p.reference}</bdi></p>
      {!photo&&<button data-view-move onClick={async()=>{
        try {setPhoto((await loadSlip('showMoveSlip')).image);fail(false);} catch {fail(true);}
      }}>{t('Check payment slip|ගෙවීම් පත්‍රිකාව බලන්න')}</button>}
      {failed&&<p role="alert">{t('Refresh and retry.|යාවත්කාලීන කර නැවත උත්සාහ කරන්න.')}</p>}
      {photo&&<>
        <img className="max-w-full" src={'data:image/jpeg;base64,'+photo} alt={t('Private bank slip|පෞද්ගලික බැංකු පත්‍රිකාව')}/>
        <button className="lk-primary" data-confirm-move onClick={()=>send('confirmMoveCredit',{received:true,amount:p.amount})}>
          {t('I checked the credit and it matches|බැර වූ මුදල පරීක්ෂා කළා. එය ගැළපෙනවා')}</button>
        <button data-return-move onClick={()=>send('returnMoveSlip',{})}>{t('Ask for corrected proof|නිවැරදි සාක්ෂිය ඉල්ලන්න')}</button>
      </>}
    </>}
  </section>;
}

function Commission({v,send,loadSlip}) {
  const [photo,setPhoto]=useState(''),[failed,fail]=useState(false);
  const f=v.fee,broker=v.role==='broker';
  const view=async()=>{
    try {setPhoto((await loadSlip()).image);fail(false);} catch {fail(true);}
  };
  return <section data-fee={f.status} className="border-t mt-5 pt-4">
    <h3>{t('Broker fee|තැරැව්කරුගේ ගාස්තුව')} · {rupees(f.amount)}</h3>
    <p>{broker?v.title:f.broker}</p>
    {f.unpaid&&<p role="status">{t('Broker reported no payment. Check with each other before paying again.|ගෙවීම ලැබී නැති බව තැරැව්කරු දන්වා ඇත. නැවත ගෙවීමට පෙර අනෙක් පාර්ශ්වයෙන් විමසන්න.')}</p>}
    {f.status==='mismatch'&&<p role="status">{t('The credit did not match. The owner should check the payment and send the correct slip.|ගිණුමට බැර වූ මුදල නොගැළපේ. හිමිකරු ගෙවීම පරීක්ෂා කර නිවැරදි පත්‍රිකාව යවන්න.')}</p>}
    {v.actions.includes('sendSlip')&&<>
      <p className="lk-role">{t(f.status==='mismatch'?'Send corrected proof. Do not pay twice.|නිවැරදි සාක්ෂිය යවන්න. දෙවරක් ගෙවන්න එපා.':'Your turn. Pay the broker by bank and send proof.|ඔබේ වාරය. බැංකුව හරහා තැරැව්කරුට ගෙවා සාක්ෂිය යවන්න.')}</p>
      <details data-slip-form>
        <summary>{t('Add a bank slip|බැංකු පත්‍රිකාවක් එක් කරන්න')}</summary>
        <BankSlip send={send}/>
      </details>
    </>}
    {v.actions.includes('reportUnpaid')&&<>
      <p>{t('Waiting for the owner to send proof.|හිමිකරු ගෙවීම් සාක්ෂිය යවන තුරු ඉන්න.')}</p>
      <button onClick={()=>send('reportUnpaid',{})}>{t('Tell the owner I have not been paid|මුදල් ලැබී නැති බව හිමිකරුට දන්වන්න')}</button>
    </>}
    {f.reference&&<p>{t('Bank reference|බැංකු යොමුව')} · {f.reference}</p>}
    {f.status==='checking'&&!broker&&<p>{t('Waiting for the broker to check the bank credit. Do not pay again.|තැරැව්කරු බැංකු බැරවීම බලන තුරු ඉන්න. නැවත ගෙවන්න එපා.')}</p>}
    {v.actions.includes('matchCredit')&&<>
      <p className="lk-role">{t('Your turn. Compare the slip with your bank statement.|ඔබේ වාරය. බැංකු ප්‍රකාශය හා පත්‍රිකාව සසඳන්න.')}</p>
      {!photo&&<button data-view-slip onClick={view}>{t('Check the slip|පත්‍රිකාව බලන්න')}</button>}
      {failed&&<p role="alert">{t('Refresh and retry.|යාවත්කාලීන කර නැවත උත්සාහ කරන්න.')}</p>}
      {photo&&<>
        <img className="max-w-full" src={'data:image/jpeg;base64,'+photo} alt={t('Private bank slip|පෞද්ගලික බැංකු පත්‍රිකාව')}/>
        <button className="lk-primary" data-credit onClick={()=>send('matchCredit',{received:true,amount:f.amount})}>
          {t('I received the full amount. Issue receipt|සම්පූර්ණ මුදල ලැබුණා. රිසිට්පත නිකුත් කරන්න')}</button>
        <button data-mismatch onClick={()=>send('reportMismatch',{})}>{t('The credit does not match|බැර වූ මුදල නොගැළපේ')}</button>
      </>}
    </>}
    {f.receipt&&<p className="lk-role">{t('Paid · Receipt|ගෙවා ඇත · රිසිට්පත')} {f.receipt.id} · {date(f.receipt.at)}</p>}
    {v.actions.includes('rateService')&&<form className="lk-form" onSubmit={e=>{
      e.preventDefault();send('rateService',{score:Number(new FormData(e.currentTarget).get('score'))});
    }}>
      <label>{t(broker?'Rate the owner (optional)|හිමිකරු ඇගයීම (අනිවාර්ය නැත)':'Rate the broker (optional)|තැරැව්කරු ඇගයීම (අනිවාර්ය නැත)')}
        <select name="score" required defaultValue=""><option value="">{t('Choose|තෝරන්න')}</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label>
      <button data-rate>{t('Save rating|ඇගයීම සුරකින්න')}</button>
    </form>}
    {f.receipt&&!f.scores&&<p>{t('Scores stay hidden until both have rated.|දෙදෙනාම ඇගයූ පසු පමණක් ලකුණු පෙන්වයි.')}</p>}
    {f.scores&&<p>{t('Broker|තැරැව්කරු')} {f.scores.owner}/5 · {t('Owner|හිමිකරු')} {f.scores.broker}/5</p>}
  </section>;
}

export default function HomeHandover({view:v,busy,warning,send,refresh,loadSlip}) {
  return <section className="lk-flow" data-role={v.role} data-stage="keys" data-keys={v.step}>
    <fieldset disabled={busy} className="lk-body min-w-0">
      {warning&&<p role="alert">{warning}</p>}
      {v.role!=='broker'&&<h2><bdi>{v.title}</bdi>{v.renterName&&<> · <bdi>{v.renterName}</bdi></>}</h2>}
      {v.payment?<MovePayment key={v.payment.pending||'new'} v={v} send={send} loadSlip={loadSlip}/>:
        v.role!=='broker'&&<KeySteps v={v} send={send}/>}
      {v.review&&<p className="lk-warning">{t('Quixo support needs to review this broker fee. Wait before paying.|මෙම තැරැව් ගාස්තුව ක්වික්සෝ සහාය අංශය පරීක්ෂා කළ යුතුයි. ගෙවීමට පෙර රැඳී සිටින්න.')}
        {v.caseId&&<> <a className="underline" href={'mailto:support@quixo.online?subject=Broker%20fee%20'+v.caseId}>{t('Contact support about case|සහාය අංශයට දන්වන්න')} · {v.caseId}</a></>}</p>}
      {v.fee&&<Commission key={v.fee.pending||'fee'} v={v} send={send} loadSlip={loadSlip}/>}
      {v.trial&&<Trial v={v} send={send} refresh={refresh}/>}
      <button type="button" className="mt-4" data-refresh onClick={refresh}>{t('Refresh progress|ප්‍රගතිය නැවත බලන්න')}</button>
    </fieldset>
  </section>;
}
