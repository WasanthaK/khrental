import React,{useState} from 'react';
import AnnualRateTerms from './AnnualRateTerms';

const markets={LK:'Sri Lanka',BN:'Brunei'};
const plans={monthly_card:'Monthly by card',annual_transfer:'Annual by bank transfer or QR'};
const lkr=new Intl.NumberFormat('en-LK',{style:'currency',currency:'LKR',currencyDisplay:'code',maximumFractionDigits:0});
const primary='min-h-11 rounded-lg bg-teal-900 whitespace-nowrap !px-4 py-2 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';

export default function OwnerEnrollment({enrollment,dwellings,busy,onSave,annualEntry,reviewing=false}){
  const saved=enrollment?.choice;
  const suggestedMarket=Object.hasOwn(markets,enrollment?.suggestedMarket)?enrollment.suggestedMarket:'';
  const [editing,setEditing]=useState(annualEntry);
  const [market,setMarket]=useState(saved?.market||suggestedMarket);
  const [plan,setPlan]=useState(annualEntry?'annual_transfer':saved?.plan||'');
  const [error,setError]=useState('');
  const start=()=>{
    setMarket(saved?.market||suggestedMarket);
    setPlan(annualEntry?'annual_transfer':saved?.plan||'');
    setError('');setEditing(true);
  };
  const submit=async e=>{
    e.preventDefault();setError('');
    try{await onSave({market,plan,expectedVersion:saved?.version??0});setEditing(false);}
    catch(e){setError(e.message);}
  };
  return <section aria-labelledby="enrollment-title" className="space-y-4 rounded-2xl border border-teal-200 bg-white !p-4 sm:!p-6">
    <h2 id="enrollment-title" className="text-xl font-semibold text-slate-950">{saved?'Your enrollment preference':'Enroll in property management'}</h2>
    {!enrollment?<p role="status">Enrollment preferences are temporarily unavailable. Try again later.</p>:<>
      {saved&&!reviewing&&<p role="status"><strong>Pending activation</strong> · {markets[saved.market]} · {plans[saved.plan]}</p>}
      <p className="text-sm text-slate-700">{saved?'Your choice is saved. Nothing has been charged. You can change it here.':'Choose how you’d like to pay for this workspace.'} {enrollment.lkMonthlyAvailable?'Monthly card checkout is available for eligible Sri Lanka dwellings. Other plans are awaiting activation.':'Paid enrollment is on hold.'} You’ll review and confirm payment before billing starts.</p>
      {!editing&&saved?.plan==='annual_transfer'&&<AnnualRateTerms rate={enrollment.annualRates?.find(row=>row.market===saved.market)} showTotal/>}
      {editing?<form className="space-y-4" onSubmit={submit}>
        <label className="block text-sm font-semibold">Billing country
          <select required value={market} disabled={busy} onChange={e=>setMarket(e.target.value)} className="mt-1 block min-h-11 w-full max-w-sm rounded-lg border border-slate-400 bg-white px-3">
            <option value="">Choose a country</option>{Object.entries(markets).filter(([code])=>code==='LK'||code===saved?.market||code===suggestedMarket).map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <fieldset disabled={busy} className="space-y-2"><legend className="mb-2 font-semibold">Payment preference</legend>
          {Object.entries(plans).map(([value,label])=><label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-300 px-3 py-2">
            <input type="radio" name="enrollment-plan" required value={value} checked={plan===value} onChange={()=>setPlan(value)}/>{label}
          </label>)}
        </fieldset>
        <details><summary className="cursor-pointer py-1 font-semibold">{dwellings.length} managed {dwellings.length===1?'dwelling':'dwellings'}</summary>
          {dwellings.length>0?<ul className="mt-1 list-disc pl-6">{dwellings.map(item=><li key={item.key}>{item.label}</li>)}</ul>:<p>Your workspace has no managed dwellings yet.</p>}
        </details>
        {market&&plan&&<div aria-live="polite" className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
          {plan==='monthly_card'&&market==='LK'?<>
            <p><strong>Monthly base for this workspace · {lkr.format(enrollment.lkMonthlyBaseMinor*dwellings.length/100)}</strong></p>
            <p>{lkr.format(enrollment.lkMonthlyBaseMinor/100)} per dwelling per month. At renewal, add 2% of the portion of each dwelling’s agreed monthly rent above LKR 25,000.</p>
          </>:plan==='annual_transfer'?<AnnualRateTerms rate={enrollment.annualRates?.find(row=>row.market===market)} showTotal/>:<p>The monthly price in {market==='LK'?'LKR':'BND'} will be confirmed before payment.</p>}
          {plan==='annual_transfer'&&<p>Once an invoice is issued, open Bank transfer &amp; payment proof for payment instructions and to upload your receipt.</p>}
        </div>}
        {error&&<p role="alert" className="text-red-800">{error}</p>}
        <div className="flex flex-wrap gap-3"><button className={primary} disabled={busy||!market||!plan}>{busy?'Saving…':'Save preference'}</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-4 font-semibold" onClick={()=>setEditing(false)}>Cancel</button></div>
      </form>:<button type="button" className={primary} onClick={start}>{saved?'Change preference':'Start enrollment'}</button>}
    </>}
  </section>;
}
