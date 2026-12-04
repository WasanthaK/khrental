import React,{useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';

export default function AnnualTransferProof({invoice,tenantId,proofs,onReload,request=requestMssqlApi}){
  const [file,setFile]=useState(null),[id,setId]=useState(''),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[sent,setSent]=useState(null);
  const pending=proofs.find(p=>p.status==='pending');
  const waiting=pending||(sent&&!proofs.some(p=>p.id.toLowerCase()===sent.toLowerCase()));
  const choose=event=>{
    const next=event.target.files[0];setError('');setFile(null);
    if(!next){return;}
    if(!['application/pdf','image/png','image/jpeg'].includes(next.type)||!next.size||next.size>5*1024*1024){
      setError('Choose a PDF, PNG or JPEG up to 5 MB.');event.target.value='';return;
    }
    setFile(next);setId(crypto.randomUUID());
  };
  const submit=async event=>{
    event.preventDefault();if(!file||busy){return;}
    setBusy(true);setError('');
    try{
      const result=await request('/api/management-billing/annual/invoices/'+invoice.id+'/proofs/'+id,
        {method:'PUT',headers:{'x-tenant-id':tenantId},body:file});
      setSent(result.id);setFile(null);await onReload?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  return <div className="space-y-3 border-t border-slate-200 pt-4">
    <h3 className="font-semibold text-slate-950">Proof of bank transfer</h3>
    {proofs.some(p=>p.status==='matched')&&<p className="text-sm">Verified against a bank credit.</p>}
    {!waiting && proofs[0]?.status==='returned' && invoice.receivedMinor<invoice.totalMinor &&
      <p className="break-words rounded-lg bg-amber-50 p-3 text-sm">Global Admin requested a correction: {proofs[0].reviewNote}</p>}
    {waiting?<p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">Proof sent to Global Admin. Awaiting bank verification.</p>:
      invoice.receivedMinor<invoice.totalMinor&&<form onSubmit={submit} className="space-y-3">
        <label className="block text-sm font-semibold">Upload your transfer receipt <span className="font-normal">(PDF, PNG or JPEG, up to 5 MB)</span>
          <input type="file" accept="application/pdf,image/png,image/jpeg" required onChange={choose} disabled={busy} className="mt-2 block w-full min-w-0 text-sm"/></label>
        <p className="text-sm">Global Admin will check the bank credit. Full payment enables management for the dwellings on this invoice.</p>
        <button disabled={busy||!file} className="min-h-11 rounded-lg bg-teal-900 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy?'Sending…':'Send proof to Global Admin'}</button>
      </form>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </div>;
}
