import React,{useEffect,useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';
import AnnualRateTerms from '../billing/AnnualRateTerms';

const endpoint='/api/management-billing/admin/commercial-annual-rates';
const field='mt-1 block min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3';
const action='min-h-11 rounded-lg bg-teal-900 px-4 font-semibold text-white disabled:opacity-50';
const markets={LK:'Sri Lanka',BN:'Brunei'};
function hundredths(input){
  if(!/^\d+(\.\d{1,2})?$/.test(input)){throw new Error('Enter numbers with up to two decimal places.');}
  const [whole,fraction='']=input.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}

export default function CommercialAnnualPricing({initialMarket}){
  const [market,setMarket]=useState(initialMarket);
  const [rates,setRates]=useState(null);
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [loadId,setLoadId]=useState(0);
  useEffect(()=>{
    let active=true;
    requestMssqlApi(endpoint).then(rows=>{if(active){setRates(rows);}}).catch(e=>{if(active){setError(e.message);}});
    return ()=>{active=false;};
  },[loadId]);
  const current=rates?.find(rate=>rate.market===market);
  const currency=market==='LK'?'LKR':'BND';
  const reload=()=>{setRates(null);setDraft(null);setError('');setNotice('');setLoadId(i=>i+1);};
  const publish=async event=>{
    event.preventDefault();
    setError('');setNotice('');setBusy(true);
    try{
      const body={expectedVersion:current.version,baseMinor:hundredths(draft.base),
        thresholdMinor:hundredths(draft.threshold),rateBps:hundredths(draft.percent)};
      const latest=await requestMssqlApi(endpoint+'/'+market,{method:'PUT',body});
      setRates(previous=>previous.map(row=>row.market===market?latest:row));
      setDraft(null);setNotice('Owners can now see this annual price when they review enrollment.');
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="annual-market-prices">
    <h2 id="annual-market-prices" className="text-xl font-semibold">Annual enrollment prices</h2>
    <p>Owners see these fees when they choose annual bank transfer or QR. Publishing a price updates their estimate. It creates no invoice or charge.</p>
    <label className="block max-w-sm font-semibold">Billing country
      <select className={field} value={market} disabled={busy} onChange={e=>{setMarket(e.target.value);setDraft(null);setNotice('');setError('');}}>
        {Object.entries(markets).map(([code,name])=><option key={code} value={code}>{name}</option>)}
      </select>
    </label>
    {error&&<p role="alert">{error} <button type="button" className="underline" onClick={reload}>Reload prices</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {!current&&!error&&<p role="status">{rates?'Annual pricing is awaiting setup.':'Loading annual prices…'}</p>}
    {current&&<><div className="space-y-2 rounded-lg bg-slate-50 p-4">
      <p className="text-sm font-semibold">{markets[market]} · Published version {current.version}</p>
      <AnnualRateTerms rate={current}/>
    </div>
    {draft?<form className="max-w-xl space-y-4" onSubmit={publish}>
      {[[ 'base','Annual base per dwelling ('+currency+')','0.01','21474836.47'],
        ['threshold','Agreed monthly rent threshold ('+currency+')','0','21474836.47'],
        ['percent','Fee on rent above the threshold (%)','0','100']].map(([key,label,min,max])=><label key={key} className="block font-semibold">{label}
          <input className={field} type="number" step="0.01" min={min} max={max} required disabled={busy} value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/>
        </label>)}
      <div className="flex flex-wrap gap-3"><button className={action} disabled={busy}>{busy?'Publishing…':'Publish price for enrollment'}</button>
        <button className="min-h-11 rounded-lg border px-4" type="button" disabled={busy} onClick={()=>{setDraft(null);setError('');}}>Cancel</button></div>
    </form>:<button className={action} onClick={()=>{setNotice('');setDraft({base:String(current.baseMinor/100),threshold:String(current.thresholdMinor/100),percent:String(current.rateBps/100)});}}>Edit annual price</button>}</>}
  </section>;
}
