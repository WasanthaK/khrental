import DOMPurify from 'dompurify';
import {hasMissingAgreementFields} from '../../utils/documentUtils.js';
import FirstRent from '../broker/FirstRent.jsx';
import LeaseCaseReview from '../agreements/LeaseCaseReview.jsx';
import {useCallback,useEffect,useId,useRef,useState} from 'react';
import {viewingLocalToUtc,viewingTimeLabel,viewingZone} from '../../utils/viewingTime.js';

// A template can contain formatting and user text. Keep its reading order
// without loading images, links or active markup in the approval screen.
function previewText(html) {
  const fragment=DOMPurify.sanitize(html,{RETURN_DOM_FRAGMENT:true,ALLOWED_ATTR:[],
    ALLOWED_TAGS:['p','div','li','td','th','tr','br','h1','h2','h3','h4','table','tbody','thead']});
  fragment.querySelectorAll('p,div,li,td,th,tr,br,h1,h2,h3,h4').forEach(node=>{
    node.after(node.matches('td,th')?'  ':'\n');
  });
  return fragment.textContent.trim();
}

// Practice alerts stay on the existing verified offer, including for a
// renter with no workspace membership. Never retain a previous case's inbox.
function PracticeEntry({owner,request,agreementId,practice,open}) {
  const {shared}=practice;
  const [item,setItem]=useState(null),[failed,setFailed]=useState(false),[saving,setSaving]=useState(false);
  const requests=useRef({serial:0}).current;
  const fetchNotice=useCallback(async id=>{
    const attempt=++requests.serial;
    setFailed(false);
    setSaving(Boolean(id));
    if (!id) {setItem(null);}
    try {
      const response=id?await request('markNoticeRead',{id}):await request('notices',{});
      if (requests.serial===attempt) {setItem(response.items[0] || null);}
    } catch {
      if (requests.serial===attempt) {setItem(null);setFailed(true);}
    } finally {if (requests.serial===attempt) {setSaving(false);}}
  },[request,requests]);
  useEffect(()=>{
    if (!shared) {return;}
    const refresh=()=>{if (!document.hidden) {void fetchNotice();}};
    refresh();
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      requests.serial++;
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[practice,shared,fetchNotice,requests]);
  return <section aria-label="Practice lease" className={owner?'practice-entry owner-entry':'practice-entry renter-entry'}>
    <div className="notice-heading"><strong>{owner?'Owner view':'Renter view'}</strong>
      {item && !item.read && <span>New alert</span>}</div>
    {item && <div className="lease-alert" role="status">
      <h4>Your turn · Version {item.version}</h4>
      <p>{item.message}</p>
    </div>}
    {failed && <p role="status">Couldn’t check your alerts. <button type="button" className="notice-link" onClick={()=>fetchNotice()}>Try again</button></p>}
    <div className="notice-actions">
      {owner?<a href={'/dashboard/agreements/'+agreementId}>Open practice lease</a>:
        shared?<button type="button" onClick={open}>Review my practice lease</button>:
          <p>Waiting for the owner to share the lease. Check back here to review it.</p>}
      {item && !item.read && <button type="button" className="notice-link" disabled={saving}
        onClick={()=>fetchNotice(item.id)}>Mark as read</button>}
    </div>
    {item && <details key={item.id}><summary>Preview email · not sent</summary>
      <article><strong>{item.email.subject}</strong><p>{item.email.text}</p></article></details>}
  </section>;
}

const PropertyOffer=({enquiry,owner=false,call})=>{
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [draft,setDraft]=useState({unitId:'',rent:'',deposit:'0',fees:'0',startDate:'',endDate:'',terms:'',offerUntil:'',holdUntil:''});
  const [consentedOffer,setConsentedOffer]=useState(null),[templateId,setTemplateId]=useState('');
  // A refresh can replace an offer while keeping this component mounted.
  // Derive consent during render so the new version is never briefly accepted.
  const consentKey=JSON.stringify([enquiry.id,data?.offer?.version,data?.offer?.firstRentBeforeKeys]);
  const consent=consentedOffer===consentKey;
  const si=document.documentElement.lang.startsWith('si');
  const alive=useRef(true),pending=useRef(null),field=useId();
  const [reading,setReading]=useState(false);
  const agreementId=data?.offer?.agreementId;
  const request=useCallback((action,details)=>call({path:'/'+enquiry.id+'/lease-review',method:'POST',
    body:{agreementId,action,data:details}}),[call,enquiry.id,agreementId]);
  const path='/'+enquiry.id+'/offer';
  const [rentRule,setRentRule]=useState(null);
  const receive=value=>setData(previous=>(previous?.offer?.version??0)>(value?.offer?.version??0)?previous:value);
  const refresh=async()=>{
    try{const value=await call({path});if(alive.current){receive(value);}}
    catch(err){if(alive.current){if(err.code==='RENTAL_OFFERS_UNAVAILABLE'){setData({unavailable:true});}else{setError(err.message||'Unable to load rental offer.');}}}
  };
  useEffect(()=>{alive.current=true;refresh();return()=>{alive.current=false;};
    // The parent keys this private component by identity/workspace and enquiry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[path]);
  const run=async action=>{
    if(busy||(action==='accept'&&!consent)){return;}setBusy(true);setError('');setNotice('');
    try{
      const body={action,version:data?.offer?.version??0,
        ...(action==='issue'?{...draft,...(enquiry.country==='LK'?{firstRentBeforeKeys:rentRule??data.offer?.firstRentBeforeKeys??false}:{}),unitId:draft.unitId||null,applicationVersion:data.applicationVersion,
          offerUntil:viewingLocalToUtc(draft.offerUntil,enquiry.country),holdUntil:viewingLocalToUtc(draft.holdUntil,enquiry.country)}:{}),
        ...(action==='accept'?{consent}:{}),...(action==='agreement'?data.preparation?{templateId:data.preparation.templateId,proposal:data.preparation.proposal}:{templateId}:{})};
      const key=JSON.stringify(body);
      if(pending.current?.key!==key){pending.current={key,id:crypto.randomUUID()};}
      const value=await call({path,method:'POST',body:{...body,requestId:pending.current.id}});
      if(!alive.current){return;}pending.current=null;receive(value);setConsentedOffer(null);setRentRule(null);
      // Exact retries return current state, which may have changed since the
      // original request. The receipt below, not the attempted action, is truth.
      setNotice('Your request was recorded. Check the current offer and agreement status below.');
    }catch(err){if(alive.current){setError(err.message||'Unable to update rental offer. Refresh or retry.');}}
    finally{if(alive.current){setBusy(false);}}
  };
  if(data?.unavailable){return null;}
  const offer=data?.offer,active=data?.agreement?.status==='active';
  const prep=data?.preparation;
  const incomplete=prep?.missing || hasMissingAgreementFields(prep?.preview);
  const canApprove=prep?.ready===true && !incomplete;
  const accepted=offer && ['accepted','agreement'].includes(offer.status);
  const zone=viewingZone(enquiry.country);
  const label=value=>zone?viewingTimeLabel(value,zone)+' ('+zone+')':new Date(value).toISOString();
  const update=(key,value)=>setDraft(old=>({...old,[key]:value}));
  const button='border rounded px-3 py-2 disabled:opacity-50';
  if (reading && !owner && data?.practice?.shared) {
    return <section aria-label="Practice lease review">
      <button type="button" className="lease-back renter-back" onClick={()=>setReading(false)}>Back to my offer</button>
      <LeaseCaseReview request={request} sessionKey={agreementId}/>
    </section>;
  }
  return <section aria-label={'Rental offer for '+enquiry.title} className="border-t pt-4 space-y-3">
    {data?.practice && <PracticeEntry key={agreementId+':'+data.practice.shared+':'+owner} owner={owner} request={request}
      agreementId={agreementId} practice={data.practice} open={()=>setReading(true)}/>}
    <h4 className="font-semibold">Rental offer and reservation</h4>
    {error&&<p role="alert" className="text-red-700">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!data&&!error&&<p role="status">Loading rental offer…</p>}
    {data&&!offer&&<p>No rental offer issued. An accepted application is required.</p>}
    {offer&&<div className="rounded bg-slate-50 p-3 space-y-2">
      <p>Offer version {offer.version} · <strong>{active?'Tenancy active':accepted?'Offer accepted':offer.status}</strong> · {offer.unitLabel||'Whole property'}</p>
      <p>Monthly rent: {offer.currency} {offer.rent} · Security deposit: {offer.currency} {offer.deposit} · Other fees: {offer.currency} {offer.fees}</p>
      <FirstRent value={offer.firstRentBeforeKeys}/>
      <p>Rental dates: {offer.startDate} to {offer.endDate} (property local dates)</p>
      <p className="whitespace-pre-wrap break-words">{offer.terms}</p>
      {!active && offer.status==='offered' && <p>Accept before {label(offer.offerUntil)}. If accepted, reservation ends {label(offer.holdUntil)}.</p>}
      {!active && accepted && <p>Reservation ends {label(offer.holdUntil)}.</p>}
      {!active && offer.status==='expired' && <p>{offer.agreementId || offer.acceptedAt?
        'Reservation ended '+label(offer.holdUntil):'Offer expired '+label(offer.offerUntil)}.</p>}
      {!active && (accepted || offer.status==='offered') && <p>Expiry or withdrawal releases the reservation. No automatic extension. Signature, deposit evidence, move-in checks and explicit activation are separate.</p>}
      {data.agreement&&<p>Agreement: {data.agreement.status} · Signature: {data.agreement.signatureStatus||'not recorded'}</p>}
      {active&&<p>Tenancy activated by the owner.</p>}
    </div>}
    {data?.actionsEnabled&&owner&&data.applicationAccepted&&!offer?.agreementId&&!['accepted','agreement'].includes(offer?.status)&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();run('issue');}}>
      <p>Issue exact terms for the accepted application. A replacement offer requires fresh seeker acceptance. All deadline times below use {zone}.</p>
      <label className="block" htmlFor={field+'-unit'}>Dwelling</label>
      <select id={field+'-unit'} disabled={busy} value={draft.unitId} onChange={e=>update('unitId',e.target.value)} className="border rounded p-2">
        <option value="">Whole property</option>{data.units?.map(u=><option key={u.id} value={u.id}>{u.label}</option>)}
      </select>
      {[['rent','Monthly rent','number'],['deposit','Security deposit','number'],['fees','Other fees (enter 0 if none)','number'],
        ['startDate','Rental start date','date'],['endDate','Rental end date','date'],['offerUntil','Offer acceptance deadline','datetime-local'],['holdUntil','Reservation deadline after acceptance','datetime-local']].map(([key,text,type])=><div key={key}>
        <label className="block" htmlFor={field+'-'+key}>{text}</label>
        <input id={field+'-'+key} type={type} required step={type==='number'?'0.01':undefined} min={type==='number'?'0':undefined}
          value={draft[key]} disabled={busy} onInput={type==='number'?undefined:e=>update(key,e.currentTarget.value)} onChange={e=>update(key,e.target.value)} className="border rounded p-2 w-full max-w-sm" />
      </div>)}
      {enquiry.country==='LK'&&<FirstRent disabled={busy} value={rentRule??offer?.firstRentBeforeKeys??false} onChange={setRentRule}/>}
      <label className="block" htmlFor={field+'-terms'}>Terms, fees and reservation expiry conditions</label>
      <textarea id={field+'-terms'} required maxLength={8000} value={draft.terms} disabled={busy} onChange={e=>update('terms',e.target.value)} className="border rounded p-2 w-full min-h-28" />
      <button disabled={busy} type="submit" className={button}>Issue rental offer</button>
    </form>}
    {data?.actionsEnabled&&!owner&&offer?.status==='offered'&&<div className="space-y-3">
      {consentedOffer&&!consent&&<p role="status" className="font-medium">{si?
        'යෝජනාව වෙනස් වී ඇත. නව කොන්දේසි පරීක්ෂා කර ඔබ එකඟ නම් නැවත සලකුණු කරන්න.':
        'The offer has changed. Review the new terms and tick the box again if you agree.'}</p>}
      <label className="flex gap-2"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsentedOffer(e.target.checked?consentKey:null)} />
        I accept these exact rental terms and deadlines. I agree that preparing the agreement will link my existing verified account to this owner workspace with renter access. I will review and sign the agreement separately.</label>
      <button className={button} disabled={busy||!consent} onClick={()=>run('accept')}>Accept offer and reserve</button>{' '}
      <button className={button} disabled={busy} onClick={()=>run('decline')}>Decline rental offer</button>
    </div>}
    {owner&&prep&&<section aria-label="Broker draft" className="space-y-2">
      {prep.otherOwner?<p>The owner who appointed the broker needs to review this draft.</p>:
        !prep.proposal?<p>Waiting for {prep.broker} to prepare the draft. Refresh this offer to check for updates.</p>:<>
        <h4 className="font-semibold">{canApprove?
          (si?prep.broker+' එවූ කෙටුම්පත පරීක්ෂා කරන්න':'Review the draft from '+prep.broker):
          (si?prep.broker+' නිවැරදි කළ කෙටුම්පත නැවත එවිය යුතුයි.':prep.broker+' needs to correct and resend the draft.')}</h4>
        {!canApprove&&<p role="status">{incomplete?
          (si?'අවශ්‍ය තොරතුරු කිහිපයක් පහත කෙටුම්පතේ නැහැ. එය තවම අනුමත කළ නොහැකියි.':
            'Required details are missing below. You can approve once the draft is complete.'):
          (si?'තැරැව්කරු මුදල් නැවත පරීක්ෂා කරයි.':'The broker is checking the amounts.')}</p>}
        <p>{prep.templateName} · {si?'කුලිය, දින සහ කොන්දේසි පිළිගත් යෝජනාව අනුවයි.':'The accepted offer above supplies the rent, dates and terms.'}</p>
        <details open><summary>{si?'කෙටුම්පත':'Draft wording'}</summary>
          <div className="whitespace-pre-wrap break-words">{previewText(prep.preview)}</div>
        </details>
        {canApprove&&<button type="button" className={button} disabled={busy||!data.actionsEnabled}
          onClick={()=>run('agreement')}>{si?'කෙටුම්පත අනුමත කර කුලීකරුගේ ගිණුම සම්බන්ධ කරන්න':'Approve draft and link renter account'}</button>}
      </>}
    </section>}
    {data?.actionsEnabled&&owner&&!prep&&(offer?.status==='accepted'||data.canReplaceAgreement)&&<div className="space-y-3">
      {data.canReplaceAgreement&&<p>The previous draft was cancelled before signing. Select a template to prepare its replacement with the same accepted terms and reservation deadline. The cancelled agreement remains in history.</p>}
      <label className="block" htmlFor={field+'-template'}>Agreement template</label>
      <select id={field+'-template'} value={templateId} disabled={busy} onChange={e=>setTemplateId(e.target.value)} className="border rounded p-2">
        <option value="">Select template</option>{data.templates?.map(t=><option key={t.id} value={t.id}>{t.name} (v{t.version})</option>)}
      </select>
      <button className={button} disabled={busy||!templateId} onClick={()=>run('agreement')}>{data.canReplaceAgreement?'Prepare replacement agreement':'Prepare agreement for existing account'}</button>
    </div>}
    {!data?.practice&&offer?.agreementId&&<div className="flex flex-wrap gap-4">
      {owner?<><a className="underline" href={'/dashboard/agreements/'+offer.agreementId}>Review agreement and arrange signing</a>
        <a className="underline" href={'/dashboard/agreements/'+offer.agreementId+'/onboarding'}>Deposit, move-in checks and activation</a></>:
        <a className="underline" href="/rentee/agreements">Open my agreements and signing status</a>}
    </div>}
    <div className="flex flex-wrap gap-4">
      {!data?.practice&&!active&&['offered','accepted','agreement'].includes(offer?.status)&&<button className={button} disabled={busy} onClick={()=>run('withdraw')}>Withdraw offer or reservation</button>}
      <button className="underline" disabled={busy} onClick={()=>{setError('');refresh();}}>Refresh rental offer</button>
    </div>
  </section>;
};
export default PropertyOffer;
