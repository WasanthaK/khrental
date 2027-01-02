import BankSlip from './BankSlip.jsx';
import {useState} from 'react';
import {choose} from './lettingText.js';
import {rupees,sriTime} from './coordinationText.js';

const si=()=>document.documentElement.lang.startsWith('si');
const when=at=>sriTime(at,si());
const t=text=>choose(text,si());
const words={
  shortfall:'Statement submitted|බැංකු ප්‍රකාශය යොමු කළා',
  adjusted:'Fee corrected|ගාස්තුව නිවැරදි කළා',
  adjustFee:'Correct or waive the fee|ගාස්තුව නිවැරදි කරන්න හෝ අත්හරින්න',
  recordFindingDelivery:'Record delivery of the decision|තීරණය භාරදුන් බව සටහන් කරන්න',
  acknowledgeFinding:'Decision received|තීරණය ලැබුණා',
  owner:'Owner|හිමිකරු',broker:'Broker|තැරැව්කරු',reviewer:'Quixo reviewer|ක්වික්සෝ පරීක්ෂක',
  unpaid:'Unpaid balance|නොගෙවූ ශේෂය',reference:'Payment not matched|ගෙවීම නොගැළපේ',
  terms:'I disagree with the fee|ගාස්තුවට එකඟ නැහැ',reversal:'Bank reversed a credit|බැංකුව මුදල් ආපසු හරවා ඇත',
  waiting:'Waiting for a reply|පිළිතුරක් බලාපොරොත්තුවෙන්',review:'Under review|පරීක්ෂා කරමින්',
  plan:'Payment plan agreed|ගෙවීමේ සැලැස්මට එකඟයි',appeal:'Appeal for a different reviewer|වෙනත් පරීක්ෂකයකු වෙත අභියාචනය',
  confirmed:'Balance confirmed|ශේෂය තහවුරු විය',dismissed:'Case closed without a restriction|සීමාවක් නැතිව පැමිණිල්ල අවසන් කළා',
  paused:'New advertising and appointments paused|නව දැන්වීම් හා පත්වීම් නවතා ඇත',
  settled:'Paid in full|මුළු මුදලම ගෙවා ඇත',open:'Case opened|පැමිණිල්ල ලැබුණා',seen:'Notice received|දැනුම්දීම ලැබුණා',
  evidence:'Evidence|සාක්ෂි',credit:'Credit confirmed|බැරවීම තහවුරු කළා',slip:'Bank slip sent|බැංකු පත්‍රිකාව යැව්වා',
  mismatch:'Proof returned|සාක්ෂිය ආපසු යැව්වා',proposal:'Proposed payment date|යෝජිත ගෙවීමේ දිනය',
  recordDelivery:'Record confirmed delivery (give a date and reference)|භාර දුන් බව සටහන් කරන්න (දිනය හා යොමුව දෙන්න)',
  claim:'Take this case|පරීක්ෂාව භාරගන්න',release:'Return to queue|වෙනත් අයෙකුට භාර දෙන්න',
  requestProof:'Ask for missing proof|අඩු සාක්ෂි ඉල්ලන්න',confirm:'Confirm balance due|ගෙවිය යුතු ශේෂය තහවුරු කරන්න',
  dismiss:'Close without restriction|සීමා නොපනවා අවසන් කරන්න',verifyCredit:'Confirm independently checked credit|ස්වාධීනව පරීක්ෂා කළ බැරවීම තහවුරු කරන්න',
  restoreCredit:'Restore reversed credit|ආපසු හැරවූ බැරවීම නැවත සටහන් කරන්න',
  reverseCredit:'Record a bank reversal|බැංකු ගෙවීම ආපසු හැරවීම සටහන් කරන්න',
  returnProof:'Return incorrect slip|වැරදි පත්‍රිකාව ආපසු යවන්න',
  pause:'Pause new advertising and appointments|නව දැන්වීම් හා පත්වීම් නවතන්න',
  restore:'Remove this restriction|මෙම සීමාව ඉවත් කරන්න'
};
const label=key=>t(words[key]||'Case update|පැමිණිල්ලේ නව තොරතුරු');

function EvidencePhoto({load}){
  const [photo,show]=useState(null);
  return photo?<><img className="max-w-full" alt={t('Private proof|පෞද්ගලික සාක්ෂිය')} src={'data:image/jpeg;base64,'+photo}/>
    <button type="button" onClick={()=>show(null)}>{t('Hide|සඟවන්න')}</button></>:
    <button type="button" data-case-image onClick={async()=>{
      try{show((await load()).image);}catch{show(false);}
    }}>{photo===false?t('Could not load. Refresh.|පෙන්විය නොහැක. නැවත බලන්න.'):t('View private proof|පෞද්ගලික සාක්ෂිය බලන්න')}</button>;
}

export function Receipts({entries=[]}){
  return entries.length>0&&<details><summary>{t('Payment receipts|ගෙවීම් රිසිට්පත්')} ({entries.length})</summary>
    {entries.map(r=><p key={r.id} className="break-words">{r.reversed&&<strong>{t('Reversed|ආපසු හැරවූවා')} · </strong>}
      {rupees(r.amount)} · {r.reference} · {when(r.at)} {r.creditedOn&&<>· {t('Credited|බැර වූ දිනය')} {r.creditedOn}</>}<br/>{r.id}</p>)}</details>;
}

function CaseStatus({c,load}){
  const due=c.stage==='plan'?c.plan.until:c.stage==='waiting'?c.replyBy||c.notifyBy:
    ['review','appeal'].includes(c.stage)?c.decideBy:c.appealBy;
  return <div className="break-words space-y-2" data-case-stage={c.stage}>
    <h4>{t('Private case|පෞද්ගලික පැමිණිල්ල')} · {c.id}</h4>
    <p>{label(c.reason)} · <strong>{label(c.stage)}</strong></p>
    {c.needsDelivery&&<p>{t('The seven days start after both parties receive the decision. Confirming receipt does not mean you agree.|දෙපාර්ශ්වයටම තීරණය ලැබුණු පසු දින හත ආරම්භ වේ. ලැබුණු බව සනාථ කිරීම එකඟ වීමක් නොවේ.')}</p>}
    {c.turn&&<p role="status">{t('Next|මීළඟට')} · {label(c.turn)} {c.turn==='reviewer'&&c.assigned}
      {due&&<> · {when(due)}</>}</p>}
    {c.reminder&&<p role="alert">{t('Please reply today. Less than a day remains.|කරුණාකර අද පිළිතුරු දෙන්න. ඉතිරිව ඇත්තේ දිනකට අඩු කාලයකි.')}</p>}
    {c.late&&<p role="alert">{t('Overdue. Quixo needs to review this now.|කාලය අවසන්. ක්වික්සෝ දැන් පරීක්ෂා කළ යුතුයි.')}</p>}
    {c.stage==='paused'&&<p>{t('Existing rentals are still available. Settle the balance or agree a plan to lift this pause.|පවතින කුලී ගිවිසුම් භාවිත කළ හැක. මෙම සීමාව ඉවත් කිරීමට ශේෂය ගෙවන්න හෝ ගෙවීමේ සැලැස්මකට එකඟ වන්න.')}</p>}
    {c.assigned&&<p>{label('reviewer')} · {c.assigned}</p>}
    {c.updateBy&&['review','appeal','waiting'].includes(c.stage)&&<p>{t('Update by|තොරතුරු ලබා දිය යුතු දිනය')} {when(c.updateBy)} · {t('Decision by|තීරණය ලබා දිය යුතු දිනය')} {when(c.decideBy)}</p>}
    {c.history?.at(-1)?.text&&<p><strong>{t('Latest update|නවතම තොරතුරු')}</strong> · {c.history.at(-1).text}</p>}
    {c.history?.length>0&&<details><summary>{t('Replies and decisions|පිළිතුරු සහ තීරණ')}</summary>
      <ol>{c.history.map((h,i)=><li key={i} className="py-2 border-b">
        <strong>{h.name||label(h.role)}</strong> · {when(h.at)}<br/>{label(h.kind)}
        {h.amount!==undefined&&<> · {rupees(h.amount)}</>}{h.until&&<> · {when(h.until)}</>}
            {h.recipient&&<> · {label(h.recipient)}</>}
        {h.newFee!==undefined&&<> · {rupees(h.previousFee)} → {rupees(h.newFee)}</>}
        {h.text&&<p className="whitespace-pre-wrap">{h.text}</p>}
        {h.photo&&<EvidencePhoto load={()=>load(h.photo)}/>}
      </li>)}</ol>
    </details>}
  </div>;
}

export function CustomerCase({v,send,loadSlip,PhotoForm}){
  const c=v.fee.dispute,can=a=>v.actions.includes(a);
  const ownReplies=c?.history.filter(h=>h.role===v.role&&h.kind==='evidence').length;
  const message=(action,title)=><form key={action+ownReplies} className="lk-form" onSubmit={e=>{
    e.preventDefault();send(action,{text:e.currentTarget.elements.note.value.trim()});
  }}>
    <label>{title}<textarea name="note" required minLength={4} maxLength={500}/></label>
    <button type="submit" data-case-send={action}>{title}</button>
  </form>;
  return <>
    {can('reportUnpaid')&&<details data-claim-form>
      <summary>{t('Report unpaid balance|නොගෙවූ ශේෂය දන්වන්න')}</summary>
      <PhotoForm evidence operation="reportUnpaid" send={send}/>
    </details>}
    {can('openDispute')&&<details data-open-dispute><summary>{t('Disagree with the fee or payment?|ගාස්තුව හෝ ගෙවීම ගැන එකඟ නැද්ද?')}</summary>
      <form className="lk-form" onSubmit={e=>{
        e.preventDefault();send('openDispute',{reason:e.currentTarget.elements.reason.value});
      }}>
        <label>{t('What happened?|සිදු වූයේ කුමක්ද?')}<select name="reason" defaultValue={v.fee.reference?'reference':'terms'}>
          {[...(v.fee.reference?['reference']:[]),'terms',...(v.fee.paid?['reversal']:[])].map(k=><option key={k} value={k}>{label(k)}</option>)}
        </select></label>
        <button>{t('Open a private case|පෞද්ගලික පැමිණිල්ලක් යොමු කරන්න')}</button>
      </form></details>}
    {c&&<section className="border-t mt-4 pt-3 space-y-3">
      <CaseStatus c={c} load={photo=>loadSlip('caseImage',{photo})}/>
      {can('acknowledgeFinding')&&<button className="lk-primary" data-finding onClick={()=>send('acknowledgeFinding',{})}>
        {t('I received the decision|මට තීරණය ලැබුණා')}</button>}
      {can('acknowledgeCase')&&<button className="lk-primary" data-ack onClick={()=>send('acknowledgeCase',{})}>
        {t('I received this notice. I have 72 hours to reply.|දැනුම්දීම ලැබුණා. පිළිතුරු දීමට පැය 72ක් තියෙනවා.')}</button>}
      {can('addEvidence')&&<>
        <p>{t('The owner, broker and assigned reviewer can see your reply. Hide account details. If nothing arrived, attach a redacted bank statement showing the period.|හිමිකරු, තැරැව්කරු හා පරීක්ෂකයාට ඔබේ පිළිතුර පෙනේ. ගිණුම් විස්තර සඟවන්න. මුදල් නොලැබුණේ නම් අදාළ කාලය පෙන්වන බැංකු ප්‍රකාශය එක් කරන්න.')}</p>
        <details><summary>{t('Reply or explain a disagreement|පිළිතුරු දෙන්න හෝ විරෝධය දන්වන්න')}</summary>
          {message('addEvidence',t('Send reply|පිළිතුර යවන්න'))}</details>
        {v.fee.canAttach&&<details><summary>{t('Attach bank evidence|බැංකු සාක්ෂි එක් කරන්න')}</summary>
          <PhotoForm evidence send={send}/></details>}
      </>}
      {c.plan&&!c.plan.accepted&&v.role==='owner'&&<p>{t('The broker needs to agree to your proposed date.|යෝජිත දිනයට තැරැව්කරු එකඟ විය යුතුයි.')} · {when(c.plan.until)}</p>}
      {can('proposePlan')&&<details><summary>{t('Ask for time to pay|ගෙවීමට කල් ඉල්ලන්න')}</summary>
        {[7,14,30].map(days=><button key={days} onClick={()=>send('proposePlan',{days})}>{days} {t('days|දින')}</button>)}</details>}
      {can('acceptPlan')&&<button onClick={()=>send('acceptPlan',{})}>
        {t('Accept payment by|ගෙවීම සඳහා එකඟ වන දිනය')} {when(c.plan.until)} · {rupees(c.plan.amount)}</button>}
      {can('appealCase')&&<details><summary>{c.appealBy?<>{t('Appeal by|අභියාචනා කළ යුතු දිනය')} {when(c.appealBy)}</>:t('Appeal this decision|තීරණයට අභියාචනා කරන්න')}</summary>
        {message('appealCase',t('Ask a different reviewer to check|වෙනත් පරීක්ෂකයෙකුගෙන් විමසන්න'))}</details>}
    </section>}
  </>;
}

export function FeeReviewQueue({call}){
  const [list,setList]=useState(null),[item,setItem]=useState(null),[action,pick]=useState('');
  const [busy,setBusy]=useState(false),[status,say]=useState('');
  const post=(action,data={},id=item?.id,revision=item?.revision)=>call({path:'/fee-reviews',method:'POST',body:{id,action,revision,data}});
  async function load(offset=0,id,decision){
    setBusy(true);say('');if(!decision){setItem(null);pick('');}
    try{
      if(decision){await post(action,decision);setItem(null);pick('');say(t('Decision recorded. Both parties can see the update.|තීරණය සටහන් විය. දෙපාර්ශ්වයටම පෙන්වයි.'));}
      if(id){setItem(await post('inspect',{},id,0));}
      else{setList({...await call({path:'/fee-reviews?offset='+offset}),offset});}
    }catch(error){
      if([401,403,404].includes(error.status)){setItem(null);setList(null);pick('');}
      say(t('Reopen the queue and check access, evidence and the latest balance.|ලැයිස්තුව නැවත විවෘත කර අවසර, සාක්ෂි හා ශේෂය බලන්න.'));}
    finally{setBusy(false);}
  }
  return <fieldset className="min-w-0 space-y-3 mb-5" disabled={busy} data-fee-reviews>
    <button onClick={()=>load()}>{t('Review broker payment cases|තැරැව් ගෙවීම් පැමිණිලි බලන්න')}</button>
    {status&&<p role="status">{status}</p>}
    {list&&!item&&<>
      {!list.items.length&&<p>{t('No open cases.|විවෘත පැමිණිලි නැත.')}</p>}
      {list.items.map(r=><button className="break-all" data-inspect key={r.id} onClick={()=>load(list.offset,r.id)}>
        {label(r.stage)} · {when(Number(r.opened))} · {r.assigned||label('reviewer')} · {r.id}</button>)}
      {list.offset>0&&<button onClick={()=>load(list.offset-10)}>{t('Previous|පෙර')}</button>}
      {list.more&&<button onClick={()=>load(list.offset+10)}>{t('Next|ඊළඟ')}</button>}
    </>}
    {item&&<>
      <CaseStatus c={item.details} load={photo=>post('image',{photo})}/>
      {item.credits&&<>
        <p>{t('Fee|ගාස්තුව')} {rupees(item.amount)} · {t('Balance|ශේෂය')} {rupees(item.remaining)}</p>
        <Receipts entries={item.credits}/>
        {[item.pending,item.returned,...item.credits.flatMap(r=>[r.proof,r.bankProof])].filter(Boolean).map(photo=>
          <div key={photo}>{item.credits.find(r=>r.bankProof===photo)?t('Bank credit|බැරවීම'):t('Payment slip|ගෙවීම් පත්‍රිකාව')} · {item.credits.find(r=>r.proof===photo||r.bankProof===photo)?.reference||item.reference} · {photo}
            <EvidencePhoto load={()=>post('image',{photo})}/></div>)}
      </>}
      <form key={item.revision} className="lk-form" onSubmit={e=>{
        e.preventDefault();
        const values=new FormData(e.currentTarget);
        if(!action||action==='verifyCredit'){return;}
        const data=action==='claim'?{}:{text:values.get('text').trim()};
        if(action==='adjustFee'){data.newFee=Number(values.get('newFee'));}
        if(action==='recordFindingDelivery'){data.recipient=values.get('recipient');}
        if(['reverseCredit','restoreCredit'].includes(action)){data.receipt=values.get('receipt');}
        load(0,null,data);
      }}>
        {item.actions.length>0&&<label>{t('Next action|ඊළඟ පියවර')}<select name="decision" required value={action} onChange={e=>pick(e.target.value)}>
          <option value="">{t('Choose|තෝරන්න')}</option>
          {item.actions.map(a=><option key={a} value={a}>{label(a)}</option>)}
        </select></label>}
        {action&&action!=='claim'&&action!=='verifyCredit'&&<label>{t('Give both parties a reason and next step. Omit bank details.|හේතුව හා ඊළඟ පියවර දෙපාර්ශ්වයට දන්වන්න. බැංකු විස්තර ලියන්න එපා.')}
          <textarea name="text" required minLength={4} maxLength={500}/></label>}
        {action==='adjustFee'&&<label>{t('Correct total fee in rupees. Enter 0 for a full waiver. Keep confirmed payments.|නිවැරදි මුළු ගාස්තුව රුපියල්වලින්. අත්හැරීමට 0 යොදන්න. ලැබුණු මුදල් එලෙසම තබන්න.')}
          <input name="newFee" type="number" min={item.amount-item.remaining} max={item.original} required/></label>}
        {action==='recordFindingDelivery'&&<label>{t('Who received the decision? Include delivery date and reference in your reason.|තීරණය ලැබුණේ කාටද? භාරදුන් දිනය සහ යොමුව හේතුවට එක් කරන්න.')}
          <select name="recipient" required defaultValue=""><option value="">{t('Choose|තෝරන්න')}</option>
            {['owner','broker'].filter(r=>!item.details.delivered?.[r]).map(r=><option key={r} value={r}>{label(r)}</option>)}
          </select></label>}
        {['reverseCredit','restoreCredit'].includes(action)&&<label>{t('Reversed receipt|ආපසු හැරවූ රිසිට්පත')}<select name="receipt" required defaultValue="">
          <option value="">{t('Choose|තෝරන්න')}</option>
          {item.credits.filter(r=>action==='restoreCredit'?r.reversed:!r.reversed).map(r=><option key={r.id} value={r.id}>{r.reference} · {rupees(r.amount)}</option>)}
        </select></label>}
        {action&&action!=='verifyCredit'&&<button className="lk-primary" type="submit">{label(action)}</button>}
      </form>
      {action==='verifyCredit'&&<BankSlip operation="verifyCredit" credit={{amount:item.submitted,reference:item.reference}}
        send={(_,data)=>load(0,null,data)}/>}
    </>}
    {list&&<button onClick={()=>{setList(null);setItem(null);}}>{t('Close cases|ලැයිස්තුව වසන්න')}</button>}
  </fieldset>;
}
