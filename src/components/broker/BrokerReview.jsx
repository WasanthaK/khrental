import {FeeReviewQueue} from './FeeCases.jsx';
import {useState} from 'react';
import {choose} from './lettingText.js';

const t=text=>choose(text,document.documentElement.lang.startsWith('si'));
const groups={
  pending:'Waiting for review|පරීක්ෂාව සඳහා බලා සිටින',
  approved:'Approved|අනුමත කළ',
  paused:'Paused|තාවකාලිකව නතර කළ'
};
const decisions={
  approve:'Approve profile|විස්තර අනුමත කරන්න',
  return:'Return for correction|නිවැරදි කිරීමට ආපසු යවන්න',
  pause:'Pause and end access|අවසරය නතර කරන්න'
};

function ReviewCard({item,save,busy}) {
  const [action,select]=useState('');
  if (item.privateOnly) {return <p>{item.name} · {t('Private test only. Public approval is disabled.|පෞද්ගලික පරීක්ෂණයක් පමණි. ප්‍රසිද්ධ අනුමැතිය ලබා දිය නොහැක.')}</p>;}
  const approved=item.status==='approved';
  return <article className="lk-form" data-profile-review>
    <h3>{item.name} · {item.district}</h3>
    <p>{t('Private account details|පෞද්ගලික ගිණුමේ විස්තර')} · {item.account} · {item.email}</p>
    <p>{item.verified?t('Email confirmed|ඊමේල් ලිපිනය තහවුරු කර ඇත'):t('Account verification missing. Approval is unavailable.|ගිණුම තහවුරු කර නැති නිසා අනුමත කළ නොහැක.')}</p>
    {!action?(approved?['pause']:item.verified?['approve','return']:['return']).map(key=>
      <button key={key} type="button" disabled={busy} data-decision={key} onClick={()=>select(key)}>{t(decisions[key])}</button>):
      <form className="lk-form" onSubmit={e=>{
        e.preventDefault();
        const f=new FormData(e.currentTarget);
        save({action,id:item.id,revision:item.revision,identityChecked:f.has('identity'),districtChecked:f.has('district')});
      }}>
        {action==='approve'?<>
          <p>{t('Check the person and their service area separately. Approval lists the profile for owners. It does not appoint a broker.|පුද්ගලයා සහ සේවා ප්‍රදේශය වෙන වෙනම පරීක්ෂා කරන්න. අනුමත කළ විට හිමිකරුවන්ට විස්තර පෙනෙනවා. මෙයින් පත්වීමක් ලැබෙන්නේ නැහැ.')}</p>
          <label className="lk-check"><input type="checkbox" name="identity" required/>{t('I checked this person’s identity and public name.|මම අනන්‍යතාව සහ පෙන්වන නම පරීක්ෂා කළා.')}</label>
          <label className="lk-check"><input type="checkbox" name="district" required/>{t('I confirmed the district they serve.|මම සේවා දිස්ත්‍රික්කය තහවුරු කළා.')}</label>
        </>:<p>{action==='pause'?t('This removes the listing and ends access to all current cases. Each owner must invite the broker again.|ලැයිස්තුවෙන් ඉවත් කර දැනට ඇති සියලු අවසර නතර වේ. එක් එක් හිමිකරු නැවත ආරාධනා කළ යුතුයි.'):t('The broker must check their name and district and submit again.|තැරැව්කරු නම සහ දිස්ත්‍රික්කය පරීක්ෂා කර නැවත ඉදිරිපත් කළ යුතුයි.')}</p>}
        <button disabled={busy} type="submit" className="lk-primary">{t(decisions[action])}</button>
        <button disabled={busy} type="button" onClick={()=>select('')}>{t('Cancel|අවලංගු කරන්න')}</button>
      </form>}
  </article>;
}

export default function BrokerReview({call}) {
  const [queue,setQueue]=useState(null),[busy,setBusy]=useState(false),[message,notify]=useState('');
  async function load(status='pending',offset=0,body) {
    setBusy(true);notify('');
    try {
      if (body) {await call({path:'/broker-reviews',method:'POST',body});}
      const data=await call({path:'/broker-reviews?status='+status+'&offset='+offset});
      setQueue({status,offset,...data});
      if (body) {notify(t('Decision saved.|තීරණය සුරැකුවා.'));}
    } catch {
      setQueue(null);
      notify(t('Reopen the list and check the latest status before trying again.|නැවත උත්සාහ කිරීමට පෙර ලැයිස්තුව විවෘත කර නව තත්ත්වය බලන්න.'));
    } finally {setBusy(false);}
  }
  return <section className="lk-flow" data-role="reviewer" data-broker-review>
    <div className="lk-body">
      <FeeReviewQueue call={call}/>
      <h2>{t('Broker profiles|තැරැව්කරුවන්ගේ විස්තර')}</h2>
      <p>{t('Global Admin · Review requests privately.|ප්‍රධාන පරිපාලක · ඉල්ලීම් පෞද්ගලිකව පරීක්ෂා කරන්න.')}</p>
      <div className="lk-buttons">{Object.entries(groups).map(([key,label])=>
        <button type="button" data-group={key} disabled={busy} key={key} aria-pressed={queue?.status===key}
          className={queue?.status===key?'lk-primary':''} onClick={()=>load(key)}>{t(label)}</button>)}</div>
      <p role="status">{message}</p>
      {queue&&<>
        {queue.items.map(item=><ReviewCard key={item.revision} item={item} busy={busy}
          save={body=>load(queue.status,queue.items.length===1?Math.max(0,queue.offset-10):queue.offset,body)}/>)}
        {!queue.items.length&&<p>{t('No profiles here.|මෙහි විස්තර නැහැ.')}</p>}
        <div className="lk-buttons">
          {queue.offset>0&&<button disabled={busy} onClick={()=>load(queue.status,queue.offset-10)}>{t('Previous|පෙර')}</button>}
          {queue.more&&<button disabled={busy} onClick={()=>load(queue.status,queue.offset+10)}>{t('Next|ඊළඟ')}</button>}
          <button disabled={busy} onClick={()=>{setQueue(null);notify('');}}>{t('Close list|ලැයිස්තුව වසන්න')}</button>
        </div>
      </>}
    </div>
  </section>;
}
