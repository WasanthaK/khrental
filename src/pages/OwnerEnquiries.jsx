import IntroductionCases from '../components/broker/IntroductionCases.jsx';
import {selectionKey} from '../utils/brokerSelection.js';
import {brokerEntry} from '../utils/brokerEntry.js';
import MediaKit,{kitsEnabled} from '../components/broker/MediaKit.jsx';
import {Coordination} from '../components/broker/Coordination.jsx';
import BrokerPractice from '../components/broker/BrokerPractice.jsx';
import PropertyOffer from '../components/properties/PropertyOffer';
import PropertyApplication from '../components/properties/PropertyApplication';
import PropertyViewing from '../components/properties/PropertyViewing';
import {useCallback,useEffect,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAuth} from '../hooks/useAuth';
import {requestMssqlApi} from '../services/mssqlApiClient';

const viewingCall=async({path,method='GET',body})=>{
  const result=await requestMssqlApi('/api/owner-enquiries'+path,{method,body});
  // The shared transport preserves an envelope when its data is null.
  return result?.data===null?null:result;
};
const nextStep={
  first:['Owner prepares the first draft','හිමිකරු පළමු කෙටුම්පත සකසන්න'],
  review:['Owner checks payment proof','හිමිකරු ගෙවීමේ සාක්ෂිය බලන්න'],
  check:['Owner checks the balance','හිමිකරු ශේෂය බලන්න'],
  correct:['Renter corrects the proof','කුලී නිවැසියා සාක්ෂිය නිවැරදි කරන්න'],
  draft:['Owner reviews the draft','හිමිකරු කෙටුම්පත බලන්න'],
  overdue:['Owner can send a reminder','හිමිකරුට සිහිකැඳවීමක් යැවිය හැකියි'],
  due:['Waiting for the renter','කුලී නිවැසියා ගෙවන තුරු ඉන්න'],
  settled:['Paid in full','සම්පූර්ණයෙන් ගෙවා ඇත']
};

function HomesOnPage({items,summary,si}){
  const homes=items.filter(item=>summary[item.id]);
  if(homes.length<2){return null;}
  return <section data-trial-homes className="rounded-xl bg-white border p-4">
    <h2 className="text-xl font-semibold">{si?'මෙම පිටුවේ නිවාසවල කුලී තත්ත්වය':'Rent for trial homes on this page'}</h2>
    {homes.map(item=>{
      const {task,open,check}=summary[item.id];
      return <Link className="block py-3 border-b" key={item.id} to={'/dashboard/enquiries?handover='+item.id}>
        <strong className="underline break-words">{item.title}</strong>
        {!check&&<> · {si?'ගෙවීමට ඉතිරි':'Outstanding'} Rs. {open.toLocaleString('en-LK')}</>}
        <span className="block text-emerald-800">{nextStep[task][si?1:0]}</span>
      </Link>;
    })}
  </section>;
}

const OwnerEnquiries=()=>{
  const {activeTenantId,user}=useAuth();
  const search=useLocation().search;
  const entry=brokerEntry(search);
  const find=entry?.find;
  const target=new URLSearchParams(search).get('handover');
  const focused=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(target||'');
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState('');
  const [drafts,setDrafts]=useState({}),[busy,setBusy]=useState(false),[offset,setOffset]=useState(0);
  const [notice,setNotice]=useState('');
  // Reuse the authorized handover reads already on this page. Keep no money in browser storage.
  const scope=JSON.stringify([user?.id,activeTenantId,offset]);
  const [overview,update]=useState(null);
  const onTrial=useCallback((id,row)=>update(previous=>{
    if(!row&&previous?.scope!==scope){return previous;}
    const homes=previous?.scope===scope?{...previous.homes}:{};
    if(row){homes[id]=row;}else{delete homes[id];}
    return {scope,homes};
  }),[scope]);
  useEffect(()=>{setOffset(0);setDrafts({});setNotice('');},[activeTenantId]);
  useEffect(()=>{
    if (focused||find) {return undefined;}
    let active=true;setSnapshot(null);setError('');setDrafts({});
    requestMssqlApi('/api/owner-enquiries?offset='+offset)
      .then(data=>{if(active){setSnapshot({tenantId:activeTenantId,...data});}})
      .catch(err=>{if(active){setError(err.message||'Unable to load enquiries.');}});
    return ()=>{active=false;};
  },[activeTenantId,offset,focused,find]);
  const save=async(item,status)=>{
    const tenantAtStart=activeTenantId;
    setBusy(true);setError('');setNotice('');
    try {
      await requestMssqlApi('/api/owner-enquiries/'+item.id,{method:'PATCH',body:{
        status,response:drafts[item.id]??item.response??'',version:item.version
      }});
      const data=await requestMssqlApi('/api/owner-enquiries?offset='+offset);
      setSnapshot({tenantId:tenantAtStart,...data});
      setNotice('Enquiry updated. The seeker can read the response in their enquiries. No email was sent.');
    } catch(err) {setError(err.message||'Unable to update enquiry.');}
    finally {setBusy(false);}
  };
  // A response for a previous workspace must never be painted in the new one.
  const si=document.documentElement.lang.startsWith('si');
  if (focused) {
    return <section className="max-w-2xl mx-auto p-4 space-y-4">
      <h1 className="text-xl font-semibold">{si?'යතුරු භාරදීම':'Key handover'}</h1>
      {user?.id&&<Coordination key={user.id+':'+activeTenantId+':'+target} id={target} call={viewingCall} focused/>}
      <a className="underline" href="/dashboard/enquiries">{si?'සියලු විමසීම්':'All enquiries'}</a>
    </section>;
  }
  if(find){return <section lang={entry.si?'si':'en'} className="max-w-3xl mx-auto p-4 space-y-4">
    <h1 className="text-2xl font-semibold">{entry.title}</h1>
    {user?.id&&activeTenantId?<MediaKit owner entry={entry} storageKey={selectionKey(user.id,activeTenantId)} key={user.id+':'+activeTenantId} call={viewingCall}/>:
      <p role="status">{entry.si?'හිමිකරු ලෙස පිවිසෙන්න.':'Select your owner workspace to continue.'}</p>}
    <Link className="underline" to="/dashboard/enquiries">{entry.si?'සියලු විමසීම්':'All property enquiries'}</Link>
  </section>;}
  const current=snapshot?.tenantId===activeTenantId?snapshot:null;
  return <section className="max-w-4xl mx-auto p-4 space-y-5">
    {current&&user?.id&&<BrokerPractice key={activeTenantId+':'+user.id} call={viewingCall} owner/>}
    <h1 className="text-3xl font-semibold">{si?'නිවාස පිළිබඳ විමසීම්':'Property enquiries'}</h1>
    <p>{si?'මෙහි එක් එක් විමසීම බලා මීළඟට කටයුතු කළ යුත්තේ කවුදැයි දැනගන්න.':'Follow each enquiry here and see who acts next.'}</p>
    {current&&overview?.scope===scope&&<HomesOnPage items={current.items} summary={overview.homes} si={si}/>}
    {kitsEnabled&&current&&user?.id&&<Link className="inline-block py-2 text-blue-700 underline" to={si?'/dashboard/enquiries?broker=find-si':'/dashboard/enquiries?broker=find'}>{si?'තැරැව්කරුවෙකු සොයන්න':'Find a Broker'}</Link>}
    {current&&user?.id&&window._env_?.VITE_LK_BROKER_COORDINATION==='true'&&<IntroductionCases key={'intro:'+user.id+':'+activeTenantId} call={viewingCall} owner/>}
    {current&&user?.id&&<MediaKit key={'media:'+user.id+':'+activeTenantId} call={viewingCall} owner/>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!current&&!error&&<p role="status">Loading enquiries…</p>}
    {current?.items.length===0&&<p>{si?'මෙම පිටුවේ විමසීම් නැහැ.':'No enquiries on this page.'}</p>}
    {current?.items.map(item=><article key={item.id} className="rounded-xl bg-white border p-5 space-y-3">
      <h2 className="text-xl font-semibold"><Link to={'/dashboard/properties/'+item.propertyId} className="underline">{item.title}</Link></h2>
      <p>{item.seekerName} · {item.seekerEmail}</p><p>Status: {item.status}</p>
      <p className="whitespace-pre-wrap">{item.message}</p>
      <p className="text-sm text-slate-600">Submitted {new Date(item.createdAt).toLocaleString()}</p>
      {['pending','responded'].includes(item.status)?<>
        <label className="block">Response
          <textarea maxLength={2000} disabled={busy} className="block border rounded p-3 w-full min-h-24 mt-1"
            value={drafts[item.id]??item.response??''} onChange={e=>setDrafts(old=>({...old,[item.id]:e.target.value}))} />
        </label>
        <div className="flex gap-4"><button disabled={busy||!(drafts[item.id]??item.response??'').trim()} onClick={()=>save(item,'responded')} className="bg-blue-900 text-white rounded px-4 py-2 disabled:opacity-50">Save response</button>
          <button disabled={busy} onClick={()=>save(item,'closed')} className="border rounded px-4 py-2">Close enquiry</button></div>
      </>:item.response&&<p className="whitespace-pre-wrap">{item.response}</p>}
      {user?.id&&item.country==='LK'&&<Coordination key={user.id+':'+activeTenantId+':'+item.id} id={item.id} call={viewingCall} renterName={item.seekerName} onTrial={onTrial}/>}
      <PropertyViewing key={activeTenantId+':'+item.id} enquiry={item} owner call={viewingCall} />
      <PropertyApplication key={'application:'+activeTenantId+':'+item.id} enquiry={item} owner call={viewingCall} />
      <PropertyOffer key={'offer:'+activeTenantId+':'+item.id} enquiry={item} owner call={viewingCall} />
    </article>)}
    {(offset>0||current?.hasMore)&&<div className="flex gap-4"><button disabled={offset===0||busy} onClick={()=>setOffset(n=>Math.max(0,n-50))}>{si?'පෙර':'Previous'}</button>
      <button disabled={!current?.hasMore||busy} onClick={()=>setOffset(n=>n+50)}>{si?'ඊළඟ':'Next'}</button></div>}
  </section>;
};
export default OwnerEnquiries;
