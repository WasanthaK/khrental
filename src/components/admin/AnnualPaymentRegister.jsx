import React,{useEffect,useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';

const root='/api/management-billing/admin/annual';
const field='mt-1 block min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-slate-950';
const action='min-h-11 rounded-lg bg-teal-900 px-4 py-2 font-semibold text-white disabled:opacity-50';
const box='space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6';
const names={LK:'Sri Lanka',BN:'Brunei'};
const currencies={LK:'LKR',BN:'BND'};
const money=(value,currency)=>new Intl.NumberFormat('en',{style:'currency',currency,currencyDisplay:'code'}).format(value/100);
const decimal=value=>{
  if(!/^\d+(\.\d{1,2})?$/.test(value)){throw new Error('Enter an amount with up to two decimal places.');}
  const [whole,frac='']=value.split('.');
  return Number(whole)*100+Number(frac.padEnd(2,'0'));
};
const input=(title,name,props={})=><label className="block font-medium">{title}<input required className={field} name={name} maxLength={160} {...props}/></label>;
const values=event=>Object.fromEntries(new FormData(event.currentTarget));

function AnnualPrice({market,request}) {
  const [price,setPrice]=useState(undefined),[edit,setEdit]=useState(false),[policy,setPolicy]=useState('');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const currency=currencies[market];
  useEffect(()=>{let active=true;
    request(root+'/prices/'+market).then(result=>{if(active){setPrice(result.price);setError('');}}).catch(e=>{if(active){setError(e.message);}});
    return ()=>{active=false;};
  },[market,request,reload]);
  const publish=async event=>{
    event.preventDefault();
    const data=values(event);
    setBusy(true);setError('');
    try{
      const saved=await request(root+'/prices',{method:'POST',body:{market,expectedVersion:price?.version??0,
        baseMinor:decimal(data.base),surcharge:policy,thresholdMinor:policy==='none'?null:decimal(data.threshold),
        rateBps:policy==='none'?0:decimal(data.rate),issuer:data.issuer,collector:data.collector,accountRef:data.accountRef}});
      setPrice(saved);setEdit(false);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  return <section className={box}><h3 className="text-lg font-semibold">{names[market]} annual price</h3>
    {error&&<p role="alert">{error} <button className="underline" onClick={()=>{setEdit(false);setReload(r=>r+1);}}>Reload price</button></p>}
    {price===undefined&&!error&&<p role="status">Loading annual price…</p>}
    {price!==undefined&&!edit&&<>
      {price?<><p className="text-2xl font-semibold">{money(price.baseMinor,currency)} <span className="text-sm font-normal">per dwelling per year</span></p>
        <p>{price.rateBps?`Annual surcharge: 12 months at ${price.rateBps/100}% of each dwelling’s monthly rent above ${money(price.thresholdMinor,currency)}.`:'No rent surcharge.'}</p>
        <p>Version {price.version} · {price.collector} · {price.accountRef}</p></>:<p>No annual price has been published.</p>}
      <button className={action} onClick={()=>{setPolicy(price?(price.rateBps?'rent_excess':'none'):'');setEdit(true);}}>{price?'Change annual price':'Set annual price'}</button>
    </>}
    {edit&&<form className="space-y-4" onSubmit={publish}>
      {input('Annual base fee per dwelling ('+currency+')','base',{inputMode:'decimal',defaultValue:price?(price.baseMinor/100).toFixed(2):''})}
      <label className="block font-medium">Rent surcharge<select required className={field} value={policy} onChange={e=>setPolicy(e.target.value)}>
        <option value="">Choose a rule</option><option value="none">No rent surcharge</option><option value="rent_excess">Percentage on rent above a threshold</option></select></label>
      {policy==='rent_excess'&&<><div className="grid gap-4 sm:grid-cols-2">
        {input('Monthly rent threshold ('+currency+')','threshold',{inputMode:'decimal',defaultValue:price?.rateBps?price.thresholdMinor/100:''})}
        {input('Rate above the threshold (%)','rate',{inputMode:'decimal',defaultValue:price?.rateBps?price.rateBps/100:''})}</div>
        <p>The invoice uses the agreed monthly rent for each dwelling when issued. The annual surcharge is 12 times the monthly surcharge. A vacant dwelling pays the base fee.</p></>}
      {input('Invoice issuer','issuer',{defaultValue:price?.issuer})}
      {input('Local collection agent','collector',{defaultValue:price?.collector})}
      <p className="text-sm">The receiving reference below is used until you configure <a href="/dashboard/payment-methods" className="underline">bank accounts and payment QR</a> for this market.</p>
      {input('Sandbox receiving account reference','accountRef',{defaultValue:price?.accountRef,maxLength:80,placeholder:'e.g. BN-TEST-ACCOUNT'})}
      <div className="flex flex-wrap gap-4"><button className={action} disabled={busy}>Publish annual sandbox price</button><button type="button" disabled={busy} onClick={()=>setEdit(false)}>Cancel</button></div>
    </form>}
  </section>;
}

function exportRegister(data,tenantId) {
  const headers=['Sandbox record','Workspace','Market','Currency','Issuer','Collector','Receiving account','Invoice','Invoice document','Service start','Service end (exclusive)','Receipt','Bank reference','Evidence','Invoice total (minor)','Receipt (minor)','Settled date','Recorded UTC','Recorded by','Owner proof ID'];
  const rows=[];
  for(const i of data.invoices){
    const base=[tenantId,i.market,i.currency,i.issuer,i.collector,i.accountRef,i.invoiceRef,i.documentRef,i.periodStart,i.periodEnd];
    rows.push(['Invoice',...base,'','','',i.totalMinor,'','',i.recordedAt,i.recordedBy,'']);
    for(const r of data.receipts.filter(row=>row.invoiceId===i.id)){
      rows.push(['Receipt',...base,r.id,r.bankRef,r.evidenceRef,'',r.amountMinor,r.settledOn,r.verifiedAt,r.verifiedBy,data.proofs?.find(p=>p.receiptId===r.id)?.id??'']);
    }
  }
  const cell=value=>{
    const str=String(value??'');
    return '"'+(/^[\s]*[=+@-]/.test(str)?"'":'')+str.replaceAll('"','""')+'"';
  };
  const csv=[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='sandbox-annual-payments-'+tenantId+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function WorkspaceRegister({tenantId,request,onDecision}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0),[requestId,setRequestId]=useState(()=>crypto.randomUUID());
  useEffect(()=>{let active=true;
    request(root+'/workspaces/'+tenantId).then(result=>{if(active){setData(result);setError('');}}).catch(e=>{if(active){setError(e.message);}});
    return ()=>{active=false;};
  },[request,tenantId,revision]);
  const reload=()=>{setData(null);setRevision(r=>r+1);};
  const download=async proof=>{
    setBusy(true);setError('');
    try{
      const blob=await request(root+'/proofs/'+proof.id+'/file',{responseType:'blob'});
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download='transfer-proof-'+proof.id+'.'+({'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'}[proof.mediaType]);
      link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const returnProof=async(event,proof)=>{
    event.preventDefault();const {reason}=values(event);
    setBusy(true);setError('');setNotice('');
    try{
      await request(root+'/proofs/'+proof.id+'/return',{method:'POST',body:{tenantId,reason}});
      setNotice('The owner can now see your reason and submit another proof.');reload();onDecision();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const submit=async(event,invoice)=>{
    event.preventDefault();const form=values(event);
    setBusy(true);setError('');setNotice('');
    try{
      if(invoice){
        await request(root+'/receipts',{method:'POST',body:{tenantId,invoiceId:invoice.id,proofId:pending?.id??null,
          invoiceRef:form.invoiceRef,accountRef:form.accountRef,currency:form.currency,bankRef:form.bankRef,
          amountMinor:decimal(form.amount),settledOn:form.settledOn,evidenceRef:form.evidenceRef}});
      }else{
        const {priceId,quantity,totalMinor,currency,periodStart,periodEnd,quoteHash}=data.quote;
        await request(root+'/invoices',{method:'POST',body:{tenantId,requestId,priceId,quantity,totalMinor,currency,periodStart,periodEnd,quoteHash,...form}});
        setRequestId(crypto.randomUUID());
      }
      setNotice(invoice?'Bank credit recorded.':'Annual invoice recorded.');reload();if(invoice){onDecision();}
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const open=data?.invoices.find(i=>i.totalMinor>i.receivedMinor);
  const quote=data?.quote;
  const pending=data?.proofs?.find(p=>p.status==='pending'&&p.invoiceId===open?.id);
  return <div className="space-y-4">
    {error&&<p role="alert">{error} <button className="underline" onClick={reload}>Reload register</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {!data&&!error&&<p>Loading register…</p>}
    {data?.message&&<p>{data.message}</p>}
    {data?.invoices.length>0&&<section className={box}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-semibold">Invoices and receipts</h3><button className="min-h-11 underline" onClick={()=>exportRegister(data,tenantId)}>Export sandbox CSV</button></div>
      {data.invoices.map(i=><div key={i.id} className="border-t pt-3"><p className="font-semibold">{i.invoiceRef} · {money(i.totalMinor,i.currency)}</p>
        <p>{i.periodStart} to {i.periodEnd} (end date exclusive)</p><p>Received {money(i.receivedMinor,i.currency)} · Balance {money(i.totalMinor-i.receivedMinor,i.currency)}</p>
        {data.proofs?.filter(p=>p.invoiceId===i.id).map(p=><div className="mt-2 border-l-2 border-teal-700 pl-3" key={p.id}>
          <p className="font-medium">Owner transfer proof · {{pending:'Awaiting review',matched:'Verified',returned:'Returned'}[p.status]}</p>
          <button type="button" disabled={busy} onClick={()=>download(p)} className="min-h-11 underline">Download proof</button>
          {p.reviewNote&&<p className="text-sm">{p.reviewNote}</p>}
          {p.status==='pending'&&<details><summary className="cursor-pointer">Request a correction</summary>
            <form className="space-y-2 py-2" onSubmit={event=>returnProof(event,p)}>
              {input('Reason shown to owner','reason',{maxLength:500})}<button disabled={busy} className={action}>Return to owner</button>
            </form></details>}
        </div>)}
        {data.receipts.filter(r=>r.invoiceId===i.id).map(r=><p className="break-words text-sm" key={r.id}>{r.settledOn} · {money(r.amountMinor,i.currency)} · Bank reference {r.bankRef}</p>)}</div>)}
    </section>}
    {open&&!data.message&&<form className={box} onSubmit={event=>submit(event,open)}><h3 className="text-lg font-semibold">Verify a settled bank credit</h3>
      <p>Match the sandbox bank statement to invoice <strong>{open.invoiceRef}</strong> for receiving account <strong>{open.accountRef}</strong>. Access starts once the full invoice is settled.</p>
      <div className="grid gap-4 sm:grid-cols-2">{input('Transfer reference on statement','invoiceRef',{maxLength:80})}{input('Receiving account on statement','accountRef',{maxLength:80})}
        {input('Bank transaction reference','bankRef',{maxLength:100})}{input('Settlement date','settledOn',{type:'date'})}
        {input('Settled amount','amount',{inputMode:'decimal'})}
        <label className="block font-medium">Statement currency<select required className={field} name="currency" defaultValue=""><option value="">Choose currency</option><option>LKR</option><option>BND</option></select></label></div>
      {input('Bank evidence record reference','evidenceRef',{maxLength:200})}
      <button className={action} disabled={busy}>{pending?'Match proof and record bank credit':'Confirm verified credit'}</button></form>}
    {quote&&<details className={box} open={!data.invoices.length}><summary className="cursor-pointer font-semibold">{data.invoices.length?'Prepare annual renewal':'Record an annual invoice'}</summary>
      <form className="space-y-4" onSubmit={event=>submit(event,null)}><p>Annual base {money(quote.baseMinor,quote.currency)} for {quote.quantity} dwelling(s) + rent surcharge {money(quote.surchargeMinor,quote.currency)}.</p>
        <p className="text-xl font-semibold">Invoice total {money(quote.totalMinor,quote.currency)}</p>
        <p>{quote.periodStart} to {quote.periodEnd} (end date exclusive) · Price version {quote.priceVersion}</p>
        <p>Issuer {quote.issuer} · Collection agent {quote.collector} · {quote.accountRef}</p>
        {input('Issued invoice / transfer reference','invoiceRef',{maxLength:80})}{input('Issued document record reference','documentRef',{maxLength:200})}
        <button className={action} disabled={busy}>Record issued invoice</button></form></details>}
  </div>;
}

export default function AnnualPaymentRegister({workspaces=[],market,request=requestMssqlApi}) {
  const [area,setArea]=useState('register'),[tenantId,setTenantId]=useState('');
  const [priceMarket,setPriceMarket]=useState(market);
  const [history,setHistory]=useState([]),[historyError,setHistoryError]=useState('');
  useEffect(()=>{let active=true;
    request(root+'/workspaces').then(rows=>{if(active){setHistory(rows);}}).catch(e=>{if(active){setHistoryError(e.message);}});
    return ()=>{active=false;};
  },[request]);
  const [queue,setQueue]=useState(null),[queueError,setQueueError]=useState(''),[revision,setRevision]=useState(0);
  const [opened,setOpened]=useState(0);
  const refreshQueue=()=>setRevision(r=>r+1);
  useEffect(()=>{let active=true;
    request(root+'/proofs').then(rows=>{if(active){setQueue(rows);setQueueError('');}}).catch(e=>{if(active){setQueueError(e.message);}});
    return ()=>{active=false;};
  },[request,revision]);
  const choices=new Map(workspaces.map(w=>[w.id.toLowerCase(),w]));
  for(const w of history){choices.set(w.id.toLowerCase(),w);}
  return <section className="space-y-5">
    <h2 className="text-2xl font-semibold">Annual bank transfers</h2>
    <p>Sandbox only. Use test invoices and bank statement references. No money should be transferred.</p>
    <a href="/dashboard/payment-methods" className="inline-block py-2 font-semibold text-teal-900 underline">Set up bank accounts and payment QR</a>
    <div className="flex gap-4">{[['register','Payment register'],['price','Annual price']].map(([id,title])=><button key={id} aria-pressed={area===id} className={'min-h-11 rounded-lg border px-4 '+(area===id?'bg-slate-900 text-white':'bg-white')} onClick={()=>setArea(id)}>{title}</button>)}</div>
    {area==='price'?<><label className="block font-medium">Pricing market<select className={field} value={priceMarket} onChange={e=>setPriceMarket(e.target.value)}><option value="LK">Sri Lanka · LKR</option><option value="BN">Brunei · BND</option></select></label><AnnualPrice key={priceMarket} market={priceMarket} request={request}/></>:<>
      <section className={box}><div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Owner proofs awaiting review</h3>
        <button className="min-h-11 underline" onClick={refreshQueue}>Refresh inbox</button></div>
        {queueError?<p role="alert">{queueError}</p>:queue===null?<p>Loading transfer proofs…</p>:queue.length?queue.map(item=><button type="button" key={item.id}
          className="block min-h-11 text-left font-semibold text-teal-900 underline" onClick={()=>{setTenantId(item.tenantId);setOpened(r=>r+1);}}>
          Review {item.invoiceRef} · {item.workspace}</button>):<p>No proofs awaiting review.</p>}
      </section>
      <label className="block font-medium">Test workspace<select className={field} value={tenantId} onChange={e=>setTenantId(e.target.value)}>
        <option value="">Choose a workspace</option>{[...choices.values()].map(w=><option key={w.id} value={w.id}>{w.name}{w.status==='inactive'?' (inactive)':''}</option>)}</select></label>
      {historyError&&<p role="alert">{historyError}</p>}
      {tenantId&&<WorkspaceRegister key={tenantId+':'+opened} tenantId={tenantId} request={request} onDecision={refreshQueue}/>}</>}
  </section>;
}
