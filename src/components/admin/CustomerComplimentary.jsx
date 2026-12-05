import React,{useEffect,useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';

const path='/api/management-billing/admin/customer-complimentary';
const inputStyle='mt-1 block w-full rounded-lg border border-slate-400 bg-white p-3';
const dateText=value=>new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(value))+' UTC';

export default function CustomerComplimentary({request=requestMssqlApi}) {
  const [customers,setCustomers]=useState(null);
  const [id,setId]=useState('');
  const [mode,setMode]=useState('fixed');
  const [expiry,setExpiry]=useState('');
  const [note,setNote]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const customer=customers?.find(item=>item.id===id);
  useEffect(()=>{
    let current=true;
    request(path).then(rows=>{if(current){setCustomers(rows);}}).catch(e=>{if(current){setError(e.message);}});
    return ()=>{current=false;};
  },[reload,request]);
  function select(value){
    setId(value);setMode('fixed');setExpiry('');setNote('');setError('');setNotice('');
  }
  function refresh(){
    select('');setCustomers(null);setReload(n=>n+1);
  }
  async function save(event){
    event.preventDefault();
    if(!customer||busy){return;}
    setBusy(true);setError('');setNotice('');
    try{
      const result=await request(path+'/'+customer.id,{method:'POST',body:{mode,
        expiresAt:mode==='fixed'?new Date(expiry+':00Z').toISOString():null,
        reason:note.trim(),expectedVersion:customer.version??1}});
      setCustomers(rows=>rows.map(row=>row.id===customer.id?{...row,...result}:row));
      setNotice(mode==='revoke'?'Complimentary access ended for '+customer.name+'.':'Complimentary access saved for '+customer.name+'.');
      setNote('');setExpiry('');setMode('fixed');
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <main className="mx-auto max-w-2xl space-y-5 p-5 sm:p-8">
    <header><h1 className="text-3xl font-semibold">Complimentary customers</h1>
      <p className="mt-2 text-slate-700">Give an owner’s workspace free property management. No card is required. Billing never starts automatically.</p></header>
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      {error&&<div role="alert">{error} <button type="button" className="font-semibold underline" onClick={refresh} disabled={busy}>Refresh customer list</button></div>}
      {notice&&<p role="status" className="font-semibold text-teal-800">{notice}</p>}
      {customers===null?!error&&<p role="status">Loading customer workspaces…</p>:!customers.length?<p>No eligible workspaces. The owner needs an active workspace without a billing account or an open paid checkout.</p>:
        <label className="block font-medium">Customer workspace<select className={inputStyle} value={id} onChange={e=>select(e.target.value)} disabled={busy}>
          <option value="">Choose a workspace</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name} ({c.slug})</option>)}
        </select></label>}
      {customer&&<form className="space-y-4" onSubmit={save}>
        <p>Current access · <strong>{customer.active?(customer.mode==='fixed'?'Complimentary until '+dateText(customer.expiresAt):'Complimentary until revoked'):customer.version?'Complimentary access ended':'No complimentary grant'}</strong></p>
        <label className="block font-medium">Access change<select className={inputStyle} value={mode} onChange={e=>setMode(e.target.value)} disabled={busy}>
          <option value="fixed">Grant until an expiry date</option><option value="ongoing">Grant until revoked</option>
          {Boolean(customer.active)&&<option value="revoke">End complimentary access</option>}
        </select></label>
        {mode==='fixed'&&<label className="block font-medium">Expiry (UTC)<input className={inputStyle} required type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)} disabled={busy}/></label>}
        {mode==='revoke'&&<p>Ending access makes management read-only immediately. The owner can still view existing records.</p>}
        <label className="block font-medium">Reason for this change<textarea className={inputStyle} required minLength={10} maxLength={1000} rows={2} value={note} onChange={e=>setNote(e.target.value)} disabled={busy}/></label>
        <button className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={busy}>{busy?'Saving…':mode==='revoke'?'End complimentary access':'Save complimentary access'}</button>
      </form>}
    </div>
  </main>;
}
