import React, {useEffect, useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';

const empty = {payee:'', bankName:'', accountNumber:'', accountRef:'', qrImage:null};
const fieldClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-slate-950';
const submitClass = 'min-h-11 rounded-lg bg-teal-900 px-4 font-semibold text-white disabled:opacity-50';

function BankForm({market,request}) {
  const [saved,setSaved] = useState(undefined);
  const [form,setForm] = useState(empty);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const [reading,setReading] = useState(false);
  const [reload,setReload] = useState(0);
  const path = '/api/management-billing/admin/annual/destinations/'+market;
  useEffect(()=>{
    let active = true;
    request(path).then(({destination})=>{
      if (active) {setSaved(destination);setForm(destination?.enabled ? destination : empty);setError('');}
    }).catch(e=>{if (active) {setError(e.message);}});
    return ()=>{active=false;};
  },[path,request,reload]);

  const update = event => {
    const {name,value} = event.target;
    setForm(previous=>({...previous,[name]:value}));setNotice('');
  };
  const upload = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) {return;}
    setError('');setNotice('');
    if (!['image/png','image/jpeg'].includes(file.type) || file.size>1048576) {
      setError('Choose a PNG or JPEG up to 1 MB.');return;
    }
    setReading(true);
    const reader = new FileReader();
    reader.onload = ()=>{setForm(previous=>({...previous,qrImage:reader.result}));setReading(false);};
    reader.onerror = ()=>{setError('The image could not be read. Choose it again.');setReading(false);};
    reader.readAsDataURL(file);
  };
  const save = async event => {
    event.preventDefault();setBusy(true);setError('');setNotice('');
    try {
      const {payee,bankName,accountNumber,accountRef,qrImage} = form;
      const destination = await request(path,{method:'PUT',body:{payee,bankName:bankName || '',accountNumber:accountNumber || '',
        accountRef,qrImage,expectedVersion:saved?.version || 0}});
      setSaved(destination);setForm(destination);setNotice('Payment instructions saved for new annual invoices.');
    } catch(e) {setError(e.message);} finally {setBusy(false);}
  };
  const withdraw = async () => {
    setBusy(true);setError('');setNotice('');
    try {
      const destination = await request(path+'/withdraw',{method:'POST',body:{expectedVersion:saved.version}});
      setSaved(destination);setForm(empty);setNotice('Instructions withdrawn for new invoices. Issued invoices keep their saved instructions.');
    } catch(e) {setError(e.message);} finally {setBusy(false);}
  };
  const input = (label,name,maxLength,required=false) => <label className="block font-medium">{label}
    <input name={name} required={required} className={fieldClass} value={form[name] || ''} maxLength={maxLength} onChange={update}/>
  </label>;
  return <>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">{error} <button type="button" className="underline" onClick={()=>{setSaved(undefined);setError('');setReload(n=>n+1);}}>Reload saved details</button></p>}
    {saved===undefined ? !error&&<p role="status">Loading payment instructions…</p> :
      <form className="space-y-5" onSubmit={save}><fieldset disabled={busy||reading} className="space-y-5">
        <p className="text-sm text-slate-600">{saved?.enabled?'Saved version '+saved.version:'No payment instructions saved for this market.'}</p>
        {input('Account holder or QR payee','payee',160,true)}
        {input('Receiving account reference for the payment register','accountRef',80,true)}
        <fieldset className="space-y-3 rounded-xl border border-slate-300 p-4"><legend className="px-1 font-semibold">Bank transfer</legend>
          {input('Bank name','bankName',160,Boolean(form.accountNumber))}{input('Account number','accountNumber',80,Boolean(form.bankName))}
        </fieldset>
        <fieldset className="space-y-3 rounded-xl border border-slate-300 p-4"><legend className="px-1 font-semibold">Payment QR</legend>
          <label className="block font-medium">Upload the bank-issued QR image
            <input type="file" accept="image/png,image/jpeg" className="mt-2 block w-full text-sm" onChange={upload}/>
          </label>
          <p className="text-sm text-slate-600">PNG or JPEG, up to 1 MB. Use a test QR for this sandbox.</p>
          {form.qrImage&&<><img src={form.qrImage} alt="Payment QR preview" className="h-auto max-h-56 max-w-full object-contain"/>
            <button type="button" className="min-h-11 underline" onClick={()=>{setForm(previous=>({...previous,qrImage:null}));setNotice('');}}>Remove QR from new instructions</button></>}
        </fieldset>
        <button className={submitClass} disabled={busy||reading||(!form.qrImage&&!form.accountNumber)}>Save payment instructions</button>
        {saved?.enabled&&<button type="button" className="block min-h-11 underline" onClick={withdraw}>Withdraw instructions for new invoices</button>}
      </fieldset></form>}
    {notice&&<p role="status" className="rounded-lg bg-teal-50 p-3 text-teal-950">{notice}</p>}
  </>;
}

export default function AnnualBankSetup({request=requestMssqlApi,initialMarket='LK'}) {
  const [market,setMarket] = useState(initialMarket);
  return <section className="mx-auto max-w-2xl space-y-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-7">
    <h2 className="text-2xl font-semibold">Bank accounts and payment QR</h2>
    <p>Choose the account, QR, or both that owners see on new annual invoices. Use sandbox payment details only.</p>
    <label className="block font-medium">Payment market<select className={fieldClass} value={market} onChange={e=>setMarket(e.target.value)}>
      <option value="LK">Sri Lanka · LKR</option><option value="BN">Brunei · BND</option>
    </select></label>
    <BankForm key={market} market={market} request={request}/>
  </section>;
}
