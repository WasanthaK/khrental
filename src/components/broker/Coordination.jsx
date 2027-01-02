import {rentStatement} from './rentStatement.js';
import IntroductionCases from './IntroductionCases.jsx';
import HomeHandover from './HomeHandover.jsx';
import BrokerChoice from './BrokerChoice.jsx';
import FirstRent from './FirstRent.jsx';
import PrivateBrokerTest from './PrivateBrokerTest.jsx';
import MediaKit,{kitsEnabled} from './MediaKit.jsx';
import BrokerReview from './BrokerReview.jsx';
import {useCallback,useEffect,useRef,useState} from 'react';
import PropertyViewing from '../properties/PropertyViewing.jsx';
import {translate,progressNotes} from './lettingText.js';
import {guidance,labels,outcomes,timeline,fields,sriTime,toInput,fromInput,rupees} from './coordinationText.js';
import './letting.css';

const enabled=globalThis.window?._env_?.VITE_LK_BROKER_COORDINATION==='true';
const t=text=>translate(text,document.documentElement.lang.startsWith('si'));
const day=86400000;
const places={
  other:'Agree on a place separately|ස්ථානය වෙනම එකඟ කරගන්න',
  home:'Rental property|කුලියට දෙන දේපළ',
  notary:'Notary’s office|නොතාරිස් කාර්යාලය'
};
const describe=event=>t(progressNotes[event.note]||outcomes[event.result||event.checklist||event.action]);

const actionTitle=(key,view)=>t(key==='proposeDraft'&&view.phase==='correctDraft'?
  'Correct and resend draft|කෙටුම්පත නිවැරදි කර නැවත යවන්න':key==='schedule'&&view.meeting?
  'Change signing plan|අත්සන් කිරීමේ සැලැස්ම වෙනස් කරන්න':labels[key]);

function Action({action,view,busy,close,send}) {
  const appoint=['invite','replace'].includes(action);
  const field=fields[action];
  const [district,filter]=useState('');
  const directory=(view.directory||[]).filter(p=>!district||p.district===district);
  const submit=e=>{
    e.preventDefault();
    const values=new FormData(e.currentTarget);
    const data={};
    if (appoint) {
      Object.assign(data,{broker:values.get('broker'),start:values.get('start')?fromInput(values.get('start')):null,
        end:fromInput(values.get('end')),fee:Number(values.get('fee'))});
    }
    if (appoint || action==='acceptWork') {data.agree=values.has('agree');}
    if (action==='schedule') {
      data.at=fromInput(values.get('at'));
      data.place=values.get('place');
    }
    if (action==='counter') {data.rent=Number(values.get('rent'));}
    if (action==='proposeDraft') {data.templateId=values.get('templateId');}
    if (field) {data[field.key]=values.get(field.key);}
    send(action,data);
  };
  return <form className="lk-form" onSubmit={submit}>
    <h4>{actionTitle(action,view)}</h4>
    {appoint&&<>
      <label>{t('District|දිස්ත්‍රික්කය')}
        <select value={district} onChange={e=>filter(e.target.value)}>
          <option value="">{t('All districts|සියලු දිස්ත්‍රික්ක')}</option>
          {[...new Set(view.directory.map(p=>p.district))].map(d=><option key={d}>{d}</option>)}
        </select>
      </label>
      <label>{t('Approved broker|අනුමත තැරැව්කරු')}
        <select key={district} name="broker" required defaultValue="">
          <option value="">{t('Choose a broker|තැරැව්කරුවෙකු තෝරන්න')}</option>
          {directory.map(p=><option key={p.id} value={p.id}>{p.name} · {p.district}</option>)}
        </select>
      </label>
      {!directory.length&&<p>{t('No matching broker. You can continue yourself.|ගැළපෙන තැරැව්කරුවෙකු නැහැ. ඔබටම ඉදිරියට යා හැකියි.')}</p>}
      <label>{t('Start in Sri Lanka time · leave blank for now|ආරම්භය · දැන් නම් හිස්ව තබන්න')}<input type="datetime-local" name="start"/></label>
      <label>{t('End in Sri Lanka time|අවසන් වේලාව')}<input type="datetime-local" name="end" required defaultValue={toInput(Date.now()+30*day)}/></label>
      <label>{t('Agreed fee in rupees|එකඟ වූ ගාස්තුව රුපියල්වලින්')}<input type="number" name="fee" required min="1" max="99999999"/></label>
    </>}
    {(appoint||action==='acceptWork')&&<>
      <p>{t('This appointment covers this enquiry through signing. Only the owner issues offers. Both parties sign for themselves.|මෙම විමසීමේ වැඩ අත්සන් කරන තෙක් පමණයි. යෝජනා යවන්නේ හිමිකරු පමණයි. දෙදෙනාම තමන් වෙනුවෙන් අත්සන් කරනවා.')}</p>
      {kitsEnabled&&<p>{t('The broker can share the public listing, rent and photos while the home is available.|නිවස කුලියට දීමට තිබෙන විට තැරැව්කරුට පොදු දැන්වීම, කුලිය සහ ඡායාරූප බෙදා ගන්න පුළුවන්.')}</p>}
      <label className="lk-check"><input type="checkbox" required name="agree"/>{t('I agree to one fee after both confirm key handover. Pay by bank transfer or deposit and provide proof.|දෙදෙනාම යතුරු භාරදීම තහවුරු කළ පසු එක් ගාස්තුවකට එකඟයි. බැංකු මාරුවකින් හෝ තැන්පතුවකින් ගෙවා සාක්ෂි දෙන්න.')}</label>
    </>}
    {['replace','takeOver'].includes(action)&&<p>{t('Current access ends immediately. The original fee history stays on file.|දැනට ඇති අවසරය වහාම අවසන් වෙනවා. මුල් ගාස්තු වාර්තාව ඉතිරි වෙනවා.')}</p>}
    {field&&<label>{t('Choose the update|දැනුම්දීම තෝරන්න')}<select required name={field.key} defaultValue="">
      <option value="">{t('Choose one|එකක් තෝරන්න')}</option>
      {field.choices.map(c=><option key={c} value={c}>{t(outcomes[c]||progressNotes[c])}</option>)}
    </select></label>}
    {action==='proposeDraft'&&<>
      <p>{view.dates?.join(' – ')} · {t('Other fees|වෙනත් ගාස්තු')} {rupees(view.fees)}</p>
      <label>{t('Agreement template|ගිවිසුම් ආකෘතිය')}
        <select required name="templateId" defaultValue="">
          <option value="">{t('Select a template|ආකෘතියක් තෝරන්න')}</option>
          {view.templates.map(item=><option key={item.id} value={item.id}>{item.name} (v{item.version})</option>)}
        </select></label>
      {view.draftMissing&&view.templates.length>0&&<p>{t('If none fits, ask the owner to update the template.|සුදුසු ආකෘතියක් නැත්නම් එය යාවත්කාලීන කරන ලෙස හිමිකරුට කියන්න.')}</p>}
      {!view.templates.length&&<p>{t('Ask the owner to add an agreement template.|ගිවිසුම් ආකෘතියක් එක් කරන ලෙස හිමිකරුට කියන්න.')}</p>}
    </>}
    {action==='schedule'&&<>
      <label>{t('Signing date and time in Sri Lanka|අත්සන් කරන දිනය සහ ශ්‍රී ලංකා වේලාව')}
        <input name="at" type="datetime-local" required defaultValue={view.meeting?toInput(view.meeting):''}/></label>
      <label>{t('Suggested meeting place|යෝජිත ස්ථානය')}
        <select name="place" defaultValue={view.meetingPlace||'other'}>
          {Object.entries(places).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
        </select></label>
      <p>{t('This is a suggestion. Confirm the details directly with everyone attending.|මෙය යෝජනාවක් පමණි. පැමිණෙන සියලු දෙනා සමඟ විස්තර තහවුරු කරගන්න.')}</p>
    </>}
    {action==='counter'&&<label>{t('Monthly rent requested in rupees|ඉල්ලන මාසික කුලිය රුපියල්වලින්')}<input name="rent" type="number" min="1" max="99999999" required/></label>}
    <button className="lk-primary" type="submit" disabled={busy}>{t('Confirm|තහවුරු කරන්න')}</button>
    <button type="button" onClick={close} disabled={busy}>{t('Cancel|අවලංගු කරන්න')}</button>
  </form>;
}

export function Coordination({id,call,renterName,focused=false,onTrial}) {
  const [view,setView]=useState(null),[busy,setBusy]=useState(false),[action,select]=useState(null);
  const [warning,warn]=useState('');
  const seq=useRef(0),writing=useRef(false);
  const path='/'+id+'/coordination';
  const refresh=useCallback(async()=>{
    if (writing.current) {return;}
    const ticket=++seq.current;
    try {
      const result=await call({path});
      if (ticket===seq.current) {setView(result.view);}
    } catch (error) {
      if (ticket===seq.current) {if ([401,403,404].includes(error.status)) {setView(null);select(null);}
        warn(error.status===404?(focused?t('This handover is unavailable in this account.|මෙම ගිණුමෙන් මෙම භාරදීම බලන්න බැහැ.'):''):t('Unable to check access. Refresh to try again.|අවසරය බලන්න බැහැ. නැවත උත්සාහ කරන්න.'));}
    }
  },[call,path,focused]);
  const invalidate=useCallback(()=>{seq.current++;},[]);
  useEffect(()=>{
    if (!enabled) {return undefined;}
    refresh();
    const resume=()=>{if (!document.hidden) {refresh();}};
    document.addEventListener('visibilitychange',resume);
    const timer=setInterval(resume,15000);
    return ()=>{invalidate();clearInterval(timer);document.removeEventListener('visibilitychange',resume);};
  },[refresh,invalidate]);
  useEffect(()=>{
    if (!onTrial||view?.role!=='owner'||view.trial?.status!=='active') {return;}
    const {items,open,check}=rentStatement(view.statement,view.today);
    onTrial(id,{open,check,task:items[0]?.task||'first'});
    return ()=>onTrial(id,null);
  },[onTrial,id,view]);
  if (!enabled || (!view&&!warning)) {return null;}
  if (!view) {return <p role="status">{warning}</p>;}
  const send=async (key,data)=>{
    if (writing.current) {return null;}
    writing.current=true;setBusy(true);warn('');
    const ticket=++seq.current;
    try {
      const updated=await call({path:['addEvidence','reportUnpaid','matchCredit'].includes(key)?'/'+id+'/fee-evidence':key==='sendMoveSlip'?'/'+id+'/move-slip':key==='sendSlip'?'/'+id+'/fee-slip':path,method:'POST',body:{action:key,data,revision:view.revision}});
      if (ticket===seq.current) {setView(updated.view);select(null);}
      if (kitsEnabled&&['acceptWork','takeOver','replace'].includes(key)) {
        window.dispatchEvent(new Event('quixo-broker-media-change'));
      }
      return updated.view;
    } catch (error) {
      if (ticket===seq.current) {
        select(null);
        const slip=['sendSlip','sendMoveSlip'].includes(key);
        const reply=['addEvidence','reportUnpaid','appealCase','matchCredit'].includes(key);
        if ((!slip&&!reply)||[401,403,404].includes(error.status)) {setView(null);}
        warn(reply&&![401,403,404].includes(error.status)?
          t('Check the amount, reference, date and attachment if present. Use 4–500 characters for a reply. Check for an update before retrying.|අදාළ මුදල, යොමුව, දිනය සහ ඇමුණුම පරීක්ෂා කරන්න. පිළිතුරට අකුරු 4–500 යොදන්න. නැවත උත්සාහ කිරීමට පෙර අලුත් තොරතුරු බලන්න.'):slip?error.status===409?t('Check the bank reference and use a new, clearer photo for a correction. Do not pay again.|බැංකු යොමුව බලන්න. නිවැරදි කිරීමට අලුත් පැහැදිලි ඡායාරූපයක් තෝරන්න. නැවත ගෙවන්න එපා.'):
          t('Check the reference and choose a smaller, clear JPG or PNG, then try again.|යොමුව බලන්න. කුඩා පැහැදිලි JPG හෝ PNG එකක් තෝරා නැවත උත්සාහ කරන්න.'):error.status===400?t('Check the values and dates.|අගයන් හා දින නැවත බලන්න.'):t('Access or task changed. Review the latest step.|අවසරය හෝ වැඩය වෙනස් වී ඇත. අලුත්ම පියවර බලන්න.'));
        writing.current=false;await refresh();
      }
      return null;
    } finally {writing.current=false;setBusy(false);}
  };
  const viewing=async opts=>{
    if (opts.method!=='POST') {return view.viewing;}
    const next=await send('viewing',opts.body);
    if (!next) {throw new Error(t('Check the latest appointment.|අලුත්ම වේලාව බලන්න.'));}
    return next.viewing;
  };
  if (view.phase==='keys') {
    return <HomeHandover key={id+':'+view.role} view={view} busy={busy} warning={warning} send={send} refresh={refresh}
      loadSlip={(action='showSlip',data={})=>call({path,method:'POST',body:{action,data,revision:view.revision}})}/>;
  }
  const {heading,detail,primary}=guidance(view,renterName);
  const current=action?.revision===view.revision?action.key:null;
  return <section className="lk-flow" data-role={view.role} data-stage={view.phase}>
    <div className="lk-body">
      {view.role==='broker'&&<h3>{view.title} · {t('Enquiry|විමසීම')} {id.slice(-6).toUpperCase()}</h3>}
      <div role="status" aria-atomic="true">
        <div className="lk-role">{t(heading)}</div>
        <h3>{t(detail)}</h3>
        {view.reminder&&<p>{t('Your broker has sent a reminder.|තැරැව්කරු මතක් කිරීමක් එවා ඇත.')}</p>}
        {view.latest&&!view.draftMissing&&<p>{describe(view.latest)} · {sriTime(view.latest.at)}</p>}
      </div>
      {view.onboardingId&&<a className="lk-primary lk-draft" href={'/dashboard/agreements/'+view.onboardingId+'/onboarding'}>
        {t('Check payments and activate the tenancy|ගෙවීම් පරීක්ෂා කර කුලී ගිවිසුම සක්‍රිය කරන්න')}</a>}
      {view.role==='owner'&&view.draftId&&<a className="lk-primary lk-draft" href={'/dashboard/agreements/'+view.draftId}>
        {t('Open the draft|කෙටුම්පත විවෘත කරන්න')}</a>}
      {view.broker&&view.lead==='broker'&&<p>{t('Broker|තැරැව්කරු')} · {view.broker}</p>}
      {view.question&&<p>{t('Owner requested a progress update.|හිමිකරු ප්‍රගතිය විමසුවා.')}</p>}
      {view.replyBy&&<p className={view.late?'lk-warning':''}>{view.late?
        t('Reply overdue. No automatic approval.|පිළිතුර ප්‍රමාදයි. ඉබේ අනුමැතිය ලැබෙන්නේ නැහැ.'):
        t('Next update expected|ඊළඟ දැනුම්දීම බලාපොරොත්තු වන්නේ')} · {sriTime(view.replyBy)}</p>}
      {view.fee&&<details open={view.phase==='invitation'}><summary>{t('Appointment and fee|පත්වීම හා ගාස්තුව')}</summary>
        <p>{view.broker} · {rupees(view.fee)}</p>
        <p>{sriTime(view.start)} – {sriTime(view.end)} · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p></details>}
      {view.rent&&<p>{t('Rent|කුලිය')} {rupees(view.rent)} · {t('Deposit|තැන්පතුව')} {rupees(view.deposit)}</p>}
      <FirstRent value={view.firstRentBeforeKeys}/>
      {view.requested&&<p>{t('Requested rent|ඉල්ලූ කුලිය')} · {rupees(view.requested)}</p>}
      {view.deadline&&<p>{t('Current deadline|අවසන් වේලාව')} · {sriTime(view.deadline)}</p>}
      {view.visit&&<p>{t('Viewing|නිවස බලන වේලාව')} · {sriTime(view.visit)}</p>}
      {view.meeting&&<div data-signing-plan>
        <p>{t('Suggested signing|අත්සන් කිරීමට යෝජිත දිනය')} · {sriTime(view.meeting,document.documentElement.lang.startsWith('si'))} · {t('Sri Lanka time|ශ්‍රී ලංකා වේලාව')}</p>
        <p>{t(places[view.meetingPlace]||places.other)}</p>
        {view.meetingPlace==='notary'&&<p>{t('Confirm the time and address with the notary. Quixo has not booked an appointment.|වේලාව සහ ලිපිනය නොතාරිස්වරයා සමඟ තහවුරු කරගන්න. Quixo හමුවක් වෙන් කර නැහැ.')}</p>}
      </div>}
      {warning&&<p role="alert">{warning}</p>}
      {action&&!current&&<p role="status">{t('The task changed. Review it before continuing.|වැඩය වෙනස් වී ඇත. නැවත බලන්න.')}</p>}
      {view.phase==='brokerConsent'&&view.role==='renter'?
        <BrokerChoice key={view.revision} broker={view.broker} t={t} busy={busy} choices={view.actions}
          send={send} refresh={()=>{warn('');refresh();}}/>:current?<Action action={current} busy={busy} view={view} close={()=>select(null)} send={send}/>:
        <div className="lk-buttons">{view.actions.filter(k=>k!=='viewing').map(key=>
          <button type="button" key={key} data-task={key} className={key===primary?'lk-primary':'lk-secondary'}
            disabled={busy} onClick={()=>select({key,revision:view.revision})}>{actionTitle(key,view)}</button>)}
          <button type="button" disabled={busy} data-refresh onClick={()=>{warn('');refresh();}}>{t('Refresh|නැවත බලන්න')}</button>
        </div>}
      {view.history?.length>0&&<details data-history><summary>{t('Recent activity|මෑත කටයුතු')}</summary>
        <ol>{view.history.map((event,index)=><li key={index}>
          {t(timeline[event.kind]||'Status changed|තත්ත්වය වෙනස් වුණා')} · {sriTime(event.at)}
        </li>)}</ol></details>}
      {view.actions.includes('viewing')&&<PropertyViewing key={view.revision} owner call={viewing} enquiry={{id,country:'LK',status:'pending'}}/>}
    </div>
  </section>;
}

// Schedule from the SQL timestamp. Only a fresh desk response can extend
// access, change the offer dates or remove an expired offer.
function usePracticeClock(test,load) {
  useEffect(()=>{
    if (!test?.role) {return;}
    const now=test.serverNow;
    const expiry=Date.parse(test.expiresAt);
    if (!Number.isFinite(now)||!Number.isFinite(expiry)) {return;}
    let at=expiry;
    for (const route of Object.values(test.routes)) {
      for (const flow of Object.values(route)) {
        const trial=flow.management?.trial;
        if (trial?.status==='offered') {
          const midnight=new Date(now+19800000).setUTCHours(24,0,0,0)-19800000;
          at=Math.min(at,trial.until,midnight);
        }
      }
    }
    const timer=setTimeout(()=>load(),Math.max(0,at-now));
    const resume=()=>{if (!document.hidden) {load();}};
    const restore=event=>{if (event.persisted) {resume();}};
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('pageshow',restore);
    return ()=>{
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pageshow',restore);
    };
  },[test,load]);
}

export function BrokerDesk({call,onPracticeRole,entry,accountRecovery}) {
  const [si,setSi]=useState(()=>entry?.si??document.documentElement.lang.startsWith('si'));
  const copy=text=>translate(text,si);
  const joining=!!entry;
  const [accountError,setAccountError]=useState(null);
  const practice=useRef(false),request=useRef(false);
  const [desk,setDesk]=useState(null),[warning,warn]=useState(''),[busy,setBusy]=useState(false);
  const load=useCallback(async (body,offset=0)=>{
    if (request.current) {return;}
    request.current=true;
    setBusy(true);
    try {
      const next=await call({path:offset?'/broker-desk?offset='+offset:'/broker-desk',...(body?{method:'POST',body}:{})});
      // An expired test can return the ordinary broker desk on the next GET.
      // Never switch someone into live work while recovering a practice step.
      if (practice.current&&!next.privateTest?.role) {
        setDesk(null);
        warn('Private practice access has ended. You can no longer make changes here.|පෞද්ගලික පුහුණුවට ප්‍රවේශය අවසන්. මෙහි තවදුරටත් වෙනස්කම් කළ නොහැක.');
        return;
      }
      if (next.privateTest?.role) {practice.current=true;}
      setDesk(next);setAccountError(null);warn('');
    } catch (e) {
      if(joining&&!practice.current&&[401,403].includes(e.status)){
        setDesk(null);setAccountError(e.status);warn('');return;
      }
      setAccountError(null);
      if(!joining||!body||practice.current){setDesk(null);}
      if (practice.current) {
        warn(e.status===409?
          'The details changed. Refresh and check them before you choose again.|විස්තර වෙනස් වී ඇත. නැවත තෝරා ගැනීමට පෙර අලුත් විස්තර බලන්න.':
          'We could not confirm your practice progress. Refresh to see the latest step.|පුහුණුවේ ප්‍රගතිය තහවුරු කළ නොහැක. නවතම පියවර නැවත බලන්න.');
      } else if(joining){
        warn(e.status===400?'Check your name and district. Use at least two letters for each.|නම සහ දිස්ත්‍රික්කය සඳහා අවම වශයෙන් අකුරු දෙකක් බැගින් යොදන්න.':
          'We couldn’t confirm your profile. Refresh to try again.|විස්තර තහවුරු කළ නොහැක. යළි උත්සාහ කරන්න.');
      } else {warn(e.status===404?'':t('Check your broker details and try again.|තැරැව්කරුගේ විස්තර නැවත බලන්න.'));}
    }
    finally {request.current=false;setBusy(false);}
  },[call,joining]);
  useEffect(()=>{if (enabled) {load();}},[load]);
  usePracticeClock(desk?.privateTest,load);
  // The header follows the signed-in participant, never the person whose turn is next.
  const role=desk?.privateTest?.role;
  useEffect(()=>{
    onPracticeRole?.(role);
    return ()=>onPracticeRole?.(undefined);
  },[onPracticeRole,role]);
  if(entry&&!enabled){return <p role="status">{copy('Broker registration is currently unavailable.|තැරැව්කරුවන් ලියාපදිංචිය දැනට ලබා ගත නොහැක.')}</p>;}
  if(entry&&accountError&&accountRecovery){return accountRecovery(accountError);}
  if(entry&&!desk&&!warning){return <p role="status">{copy('Checking your profile…|ඔබේ විස්තර පරීක්ෂා කරමින්…')}</p>;}
  if (!enabled||(!desk&&!warning)) {return null;}
  if (practice.current&&!desk&&warning) {return <section className="lk-flow" lang={si?'si':'en'} data-practice-recovery><div className="lk-body">
    <p role="alert">{translate(warning,si)}</p>
    <button type="button" disabled={busy} onClick={()=>load()}>{translate('Refresh progress|ප්‍රගතිය නැවත බලන්න',si)}</button>
  </div></section>;}
  if (desk?.privateTest) {return <PrivateBrokerTest test={desk.privateTest} busy={busy} load={load} si={si} setSi={setSi}/>;}
  if(entry&&desk?.profile?.status==='approved'){return <p role="status">
    {copy('Your broker profile is approved. Owners can find you now. Open your rental journey for invitations.|ඔබේ විස්තර අනුමතයි. හිමිකරුවන්ට දැන් ඔබව සොයාගත හැකියි. ආරාධනා සඳහා මගේ කුලී කටයුතු බලන්න.')}
  </p>;}
  const correction=desk?.profile?.status==='rejected';
  return <>
    {!entry&&desk?.canReview&&<IntroductionCases call={call} review/>}
    {!entry&&desk?.profile?.status==='approved'&&!desk.privateTest&&<IntroductionCases call={call}/>}
    {!entry&&desk?.canReview&&<BrokerReview call={call}/>}
    {desk?.profile?.status==='approved'&&<MediaKit call={call}/>}
    {!entry&&desk&&!desk.profile&&<a className="inline-block underline py-2" href={si?'/rental-journey?broker=join-si':'/rental-journey?broker=join'}>{copy('Join as a Broker|තැරැව්කරුවෙකු ලෙස එක්වන්න')}</a>}
    <details className="lk-flow" data-role="broker" open={joining||!!desk?.profile}>
    <summary>{entry?copy('Broker profile|තැරැව්කරුගේ විස්තර'):copy('Broker work|තැරැව්කරුගේ වැඩ')}</summary>
    <div className="lk-body">
      {warning&&<p role="alert">{entry?copy(warning):warning}</p>}
      {desk&&(!desk.profile||correction)&&<form className="lk-form" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        load({displayName:f.get('name'),district:f.get('district'),consent:f.has('agree')});
      }}>
        {entry&&!correction?<p>{copy('Enter the name and district owners should see. Quixo will review your request.|හිමිකරුවන්ට පෙන්වන නම සහ දිස්ත්‍රික්කය ඇතුළත් කරන්න. Quixo ඔබේ ඉල්ලීම පරීක්ෂා කරයි.')}</p>:<h3>{correction?copy('Check your name and district and submit again.|නම සහ දිස්ත්‍රික්කය පරීක්ෂා කර නැවත ඉදිරිපත් කරන්න.'):copy('Join as a broker|තැරැව්කරුවෙකු ලෙස එක්වන්න')}</h3>}
        <label>{copy('Public name|පෙන්වන නම')}<input required minLength={2} name="name" defaultValue={desk.profile?.name} maxLength="80"/></label>
        <label>{copy('District|දිස්ත්‍රික්කය')}<input required minLength={2} name="district" defaultValue={desk.profile?.district} maxLength="60"/></label>
        <label className="lk-check"><input name="agree" type="checkbox" required/>{copy('Show my name and district to owners after review.|පරීක්ෂාවෙන් පසු හිමිකරුවන්ට මගේ නම සහ දිස්ත්‍රික්කය පෙන්වන්න.')}</label>
        <button className="lk-primary" disabled={busy}>{copy('Request review|පරීක්ෂාව ඉල්ලන්න')}</button>
      </form>}
      {desk?.profile&&!correction&&desk.profile.status!=='approved'&&<p role="status">{desk.profile.status==='pending'?copy('Quixo is reviewing your profile. You don’t need to submit it again.|විස්තර පරීක්ෂා කරන තුරු ඉන්න.'):copy('Profile unavailable. Contact support.|විස්තර ලබාගත නොහැක. සහාය අමතන්න.')}</p>}
      {desk?.items.map(item=><Coordination key={item.id} id={item.id} call={call}/>)}
      {(desk?.hasMore||desk?.offset>0)&&<nav className="flex flex-wrap gap-3">
        {desk.offset>0&&<button type="button" disabled={busy} onClick={()=>load(null,desk.offset-50)}>{copy('Previous cases|පෙර කටයුතු')}</button>}
        {desk.hasMore&&<button type="button" disabled={busy} onClick={()=>load(null,desk.offset+50)}>{copy('More cases|තවත් කටයුතු')}</button>}
      </nav>}
      <button type="button" disabled={busy} onClick={()=>load()}>{entry?copy('Refresh profile|විස්තර යළි බලන්න'):copy('Refresh my work|මගේ වැඩ නැවත බලන්න')}</button>
    </div>
    </details>
  </>;
}
