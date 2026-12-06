import {useSearchParams} from 'react-router-dom';
import OwnerEnrollment from '../components/billing/OwnerEnrollment';
import AnnualPaymentInstructions from '../components/invoices/AnnualPaymentInstructions';
import AnnualTransferProof from '../components/invoices/AnnualTransferProof';
import React,{useEffect,useRef,useState} from 'react';
import StockImportForm from '../components/properties/StockImportForm';
import {buildRequestContextHeaders} from '../services/requestContext';
import {useAuth} from '../hooks/useAuth';
import {requestMssqlApi} from '../services/mssqlApiClient';

const button='rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-40';
const formatMinor=(amount,currency,currencyDisplay='symbol')=>{
  const formatter=new Intl.NumberFormat('en',{style:'currency',currency,currencyDisplay});
  // Stripe represents ISK and UGX in hundredths for API compatibility.
  const digits=['isk','ugx'].includes(currency.toLowerCase())?2:formatter.resolvedOptions().maximumFractionDigits;
  return formatter.format(amount/10**digits);
};
const PreparedStockForm=({busy,onAction,draft,onChange})=>{
  const {id,name,country,type}=draft;
  return <form className="space-y-3" onSubmit={async event=>{
    event.preventDefault();
    const result=await onAction('stock/prepare',{records:[{kind:'property',payload:{id,name,
      propertytype:type,country_code:country,rentalvalues:{listingCategory:'residential'}}}],
      reason:'Organization administrator prepared a dwelling for billing review.'});
    if(result){onChange({id:crypto.randomUUID(),name:'',country:'LK',type:'house'});}
  }}>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">Property name<input className="mt-1 w-full rounded-lg border p-2" disabled={busy} required maxLength={255} value={name} onChange={e=>onChange({...draft,name:e.target.value})}/></label>
      <label className="text-sm">Country<select className="mt-1 w-full rounded-lg border p-2" disabled={busy} value={country} onChange={e=>onChange({...draft,country:e.target.value})}><option value="LK">Sri Lanka</option><option value="BN">Brunei</option></select></label>
      <label className="text-sm">Property type<select className="mt-1 w-full rounded-lg border p-2" disabled={busy} value={type} onChange={e=>onChange({...draft,type:e.target.value})}><option value="house">House</option><option value="condo">Condominium</option></select></label>
    </div>
    <button className={button} disabled={busy||!name.trim()}>Prepare dwelling</button>
  </form>;
};
const SplitForm=({item,busy,onAction})=>{
  const [open,setOpen]=useState(false),[review,setReview]=useState(null),[reason,setReason]=useState('');
  const [units,setUnits]=useState(()=>[1,2].map(n=>({id:crypto.randomUUID(),propertyid:item.propertyId,unitnumber:`Unit ${n}`})));
  if(!open){return <button className={button} disabled={busy} onClick={()=>setOpen(true)}>Split into units</button>;}
  return <form aria-label={`Split ${item.label}`} className="w-full space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-4" onSubmit={async e=>{
    e.preventDefault();const result=await onAction('stock/split-preview',{propertyId:item.propertyId,units});if(result){setReview(result);}
  }}>
    <h3 className="font-semibold">Split: {item.label}</h3>
    <p>Keep the original property and rental history. Units become managed together after confirmation. An existing whole-property tenancy must close before any unit can be offered or let.</p>
    {units.map((unit,index)=><label key={unit.id} className="block">Unit {index+1} name<input required maxLength={100} className="mt-1 w-full rounded-lg border p-2" value={unit.unitnumber} disabled={busy||Boolean(review)} onChange={e=>setUnits(units.map(u=>u.id===unit.id?{...u,unitnumber:e.target.value}:u))}/></label>)}
    {!review?<div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy||units.length>=100} onClick={()=>setUnits([...units,{id:crypto.randomUUID(),propertyid:item.propertyId,unitnumber:`Unit ${units.length+1}`}])}>Add another unit</button><button className={button} disabled={busy}>Review split</button><button type="button" className={button} disabled={busy} onClick={()=>setOpen(false)}>Cancel</button></div>:<>
      <p>{review.to} managed dwellings after this split. {review.mode==='complimentary'?'Complimentary access keeps its existing expiry. Subscription obligations remain unchanged.':`Billed quantity remains ${review.from} this period and becomes ${review.to} at renewal. No immediate charge or proration. Existing unpaid invoices and grace expiry remain unchanged.`}</p>
      <label className="block">Reason for splitting<textarea className="mt-1 w-full rounded-lg border p-2" maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy||reason.trim().length<10} onClick={async()=>{const result=await onAction('stock/split',{propertyId:item.propertyId,units,inventoryHash:review.inventoryHash,reason});if(result){setOpen(false);setReview(null);}}}>Confirm split</button><button type="button" className={button} disabled={busy} onClick={()=>setReview(null)}>Edit units</button></div>
    </>}
  </form>;
};
const lkBillingDate=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Colombo',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});

function LiveRenewal({renewal,paidThrough,busy,onAction}) {
  const [confirming,setConfirming]=useState(false);
  if (renewal.state==='ended') {return <p>Your previous subscription has ended.</p>;}
  if (renewal.state==='unavailable') {
    return <p role="status">We couldn’t confirm your renewal with Stripe. Refresh billing status or <a className="underline" href="mailto:support@quixo.online">contact billing support</a>.</p>;
  }
  const ending=renewal.state==='ending';
  const endsAt=(ending?renewal.endsAt:renewal.periodEnd)*1000;
  const date=lkBillingDate.format(endsAt);
  return <section aria-labelledby="live-renewal-heading" className="space-y-3 rounded-xl border border-slate-300 bg-white p-4">
    <h2 id="live-renewal-heading" className="text-lg font-semibold">Monthly renewal</h2>
    {ending?<p role="status">Renewal is off. Your subscription ends on <strong>{date}</strong> (Sri Lanka time).</p>:
      <p>Next renewal on <strong>{date}</strong> (Sri Lanka time).</p>}
    {paidThrough&&<p>{new Date(paidThrough).getTime()===endsAt?'You keep paid management access until then.':
      'Paid management access through '+lkBillingDate.format(new Date(paidThrough))+' (Sri Lanka time).'}</p>}
    {!ending&&(confirming?<div className="space-y-3">
      <p>Stop this renewal? Existing invoices remain payable.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={button+' min-h-11'} disabled={busy} onClick={()=>setConfirming(false)}>Keep monthly renewal</button>
        <button type="button" className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50"
          disabled={busy} onClick={()=>onAction('cancel-renewal',{orderId:renewal.orderId,periodEnd:renewal.periodEnd})}>Confirm cancellation</button>
      </div></div>:
      <button type="button" className={button+' min-h-11'} disabled={busy} onClick={()=>setConfirming(true)}>Cancel at end of billing period</button>)}
  </section>;
}

function OwnerCheckoutReview({data,sandbox=false,busy,error,notice,onAction,onReload,onSaveEnrollment,annualEntry}) {
  const canReview=data.checkoutOpen&&(data.status==='pending'||data.resumeCheckout);
  const scheduledToEnd=data.renewal?.state==='ending';
  return <div className="mx-auto max-w-3xl space-y-4 p-5">
      <h1 className="text-3xl font-semibold">Management subscription</h1>
      {sandbox&&<p role="note" className="font-semibold text-amber-900">Sandbox test · No live charging</p>}
      <p>Issued by Quixo Inc. · Sri Lanka</p>
      <dl className="grid gap-4 rounded-xl border border-slate-300 bg-white p-4 text-slate-950 sm:grid-cols-2">
        {canReview&&<div>
          <dt className="font-semibold">Due today</dt>
          <dd className="text-2xl font-bold">{formatMinor(data.firstTotalMinor,'LKR')}</dd>
          {data.discountMinor>0&&<dd>First invoice includes a one-time discount of {formatMinor(data.discountMinor,'LKR')}.</dd>}
        </div>}
        <div>
          <dt className="font-semibold">{scheduledToEnd?'Monthly base fee':'Monthly base from renewal'}</dt>
          <dd className="text-2xl font-bold">{formatMinor(data.baseMinor*data.inventoryQuantity,'LKR')}</dd>
          <dd>{formatMinor(data.baseMinor,'LKR')} per dwelling per month · {data.inventoryQuantity} managed {data.inventoryQuantity===1?'dwelling':'dwellings'}</dd>
        </div>
      </dl>
      {!scheduledToEnd&&<p>Renewals include {data.excessRateBasisPoints/100}% of each dwelling’s agreed monthly rent above {formatMinor(data.includedRentMinor,'LKR')}. {sandbox?'Sandbox pricing applies.':'The current fee carries no VAT or withholding.'}</p>}
      <p>Removing a dwelling takes effect at renewal. The current month is payable in full. Existing owners receive at least 30 days’ notice of a renewal price change.</p>
      <p>Subscription status: {data.renewal?.state==='ended'?'ended':data.status.replaceAll('_',' ')}.</p>
      {!sandbox&&data.renewal&&<LiveRenewal key={data.renewal.orderId+':'+data.renewal.periodEnd}
        renewal={data.renewal} paidThrough={data.status==='active'?data.paidThrough:null} busy={busy} onAction={onAction}/>}
      {canReview?
        <button className="min-h-12 w-full rounded-lg border-2 px-5 py-3 text-lg font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 border-teal-900 bg-teal-900 text-white" disabled={busy||!data.inventoryQuantity} onClick={()=>onAction(data.marketCheckout?'live/checkout':'checkout',{inventoryHash:data.inventoryHash})}>{data.resumeCheckout?'Resume payment in Stripe':'Review payment in Stripe'}</button>:
        !data.checkoutOpen&&!sandbox&&data.status==='pending'&&<p>New paid subscriptions are on hold.</p>}
      {data.enrollment&&<details open={annualEntry||undefined}><summary className="min-h-11 cursor-pointer py-2 font-semibold">Payment preference</summary>
        <OwnerEnrollment reviewing enrollment={data.enrollment} dwellings={data.inventory} busy={busy} onSave={onSaveEnrollment} annualEntry={annualEntry}/>
      </details>}
      {(error||notice)&&<p role="status">{error||notice}</p>}
      {data.invoices.map(row=><p key={row.invoice_id}>Paid {formatMinor(Number(row.paid_minor),'LKR')} · {row.invoice_id}</p>)}
      <button className="min-h-12 w-full rounded-lg border-2 px-5 py-3 text-lg font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 border-slate-600 bg-white text-slate-950" onClick={onReload} disabled={busy}>Refresh billing status</button>
    </div>;
}

function BruneiCheckoutReview({data,busy,error,notice,onAction,onReload}) {
  const quote=data.checkoutQuote?.currency==='BND'?data.checkoutQuote:null;
  const pending=data.pendingOperation;
  const canContinue=!pending||(pending.kind==='checkout'&&pending.payload.inventoryHash===data.inventoryHash);
  return <section aria-labelledby="brunei-review-title" className="mx-auto max-w-2xl px-4 pb-2 pt-6 sm:px-6 sm:pt-10">
    <h1 id="brunei-review-title" className="text-3xl font-semibold text-slate-950">Management subscription</h1>
    <p className="mt-2 text-sm text-slate-600">Brunei · Monthly billing</p>
    <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
      <p className="mb-5 border-l-4 border-amber-500 pl-3 text-sm font-semibold text-amber-950">Sandbox test · No live charging</p>
      {quote ? <>
        <dl className="text-slate-950">
          <div className="space-y-1">
            <dt className="font-semibold">Subscription fee</dt>
            <dd>{formatMinor(quote.perDwellingMinor,quote.currency,'code')} per dwelling per month</dd>
          </div>
          <div className="mt-5 border-t border-slate-200 pt-4">
            <dt className="font-semibold">Total due today</dt>
            <dd className="mt-1 text-3xl font-bold">{formatMinor(quote.totalMinor,quote.currency,'code')}</dd>
            <dd className="mt-1 text-sm text-slate-600">First month for {quote.quantity} managed {quote.quantity===1?'dwelling':'dwellings'}</dd>
          </div>
        </dl>
        {quote.quantity===0&&<p className="mt-4 text-sm font-semibold">Add a managed dwelling to continue.</p>}
        {!canContinue&&<p className="mt-4 text-sm">An earlier billing change needs review. Open workspace billing tools to check its status.</p>}
        {quote.quantity>0&&canContinue&&<button className="mt-6 min-h-12 w-full rounded-lg bg-teal-900 px-4 py-3 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60" disabled={busy} onClick={()=>onAction('checkout',{inventoryHash:data.inventoryHash},pending?.id)}>Review payment in Stripe</button>}
      </> : <p role="status">The BND subscription fee is unavailable. Refresh the price or contact support.</p>}
      {error&&<p role="alert" className="mt-3 text-red-800">{error}</p>}
      {notice&&<p role="status" className="mt-3">{notice}</p>}
      {(!quote||error)&&<button className={`${button} mt-3 min-h-12`} disabled={busy} onClick={onReload}>Refresh price</button>}
    </div>
  </section>;
}

export const ManagementSubscriptionView=({tenantId,proofsOnly=false,annualEntry=false,proofRequest,data,loading,error,busy,notice,preview,onReload,onAction,onSaveEnrollment,stockDraft,onStockDraftChange,cessation,cessationReason='',onCessationReason,restoration,restorationReason='',onRestorationReason,reactivation})=>{
  const reductionScheduled=Number.isSafeInteger(data?.pendingQuantity)&&data.pendingQuantity>0
    &&data.pendingQuantity<data.billedQuantity&&!data.cancelAtPeriodEnd;
  const renewalTime=data?.paidThrough?Date.parse(data.paidThrough):NaN;
  const renewalDate=Number.isFinite(renewalTime)
    ?new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeZone:'UTC'}).format(renewalTime):null;
  const reviewProps={busy,error,notice,onAction,onReload};
  const unenrolled=data?.status==='not_enrolled'&&!data.enrolled&&data.mode==='sandbox';
  const savedChoice=data?.enrollment?.choice;
  if(proofsOnly && data?.mode!=='annual_sandbox'){
    return <section className="mx-auto max-w-2xl space-y-4 p-5">
      <h1 className="text-3xl font-semibold">Bank transfer and payment proof</h1>
      {loading?<p role="status">Checking annual invoices…</p>:error?<p role="alert">{error} <button className={button} onClick={onReload}>Retry</button></p>:
        <><h2 className="text-xl font-semibold">No annual bank-transfer invoice</h2>
          <p>When an annual invoice is issued, its payment instructions and receipt upload will appear here.</p>
          {unenrolled&&data.enrollment&&<a className="inline-flex min-h-11 items-center rounded-lg bg-teal-900 px-4 py-2 font-semibold text-white" href={savedChoice?.plan==='annual_transfer'?'/dashboard/subscription':'/dashboard/subscription?enroll=annual'}>{savedChoice?.plan==='annual_transfer'?'View saved annual preference':'Choose annual bank transfer'}</a>}
          <p><a className="inline-flex min-h-11 items-center font-semibold underline" href="/dashboard/subscription">View management subscription</a></p>
          <p className="text-sm text-slate-600">For invoice help, email <a className="underline" href="mailto:support@quixo.online?subject=Annual%20bank-transfer%20invoice">support@quixo.online</a>.</p></>}
    </section>;
  }
  if(data?.mode==='customer_complimentary'){
    const active=data.status==='complimentary';
    return <section className="mx-auto max-w-2xl space-y-4 p-5 sm:p-8">
      <h1 className="text-3xl font-semibold">Management subscription</h1>
      <h2 className="text-xl font-semibold">{active?'Complimentary management access':'Complimentary access has ended'}</h2>
      <p>{active?'Your workspace has free property management.':'Your management records are available to view. Contact support to restore management access.'}</p>
      {active&&<p>{data.expiresAt?'Access ends '+new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(data.expiresAt))+' UTC.':'Access continues until a platform administrator ends the grant.'}</p>}
      <p>No card is required. Billing never starts automatically.</p>
      {!active&&<a className="inline-flex min-h-11 items-center font-semibold underline" href="mailto:support@quixo.online">Contact support</a>}
      {error&&<p role="alert">{error}</p>}
      <button className={button} onClick={onReload} disabled={loading}>Refresh access status</button>
    </section>;
  }
  if(data?.mode==='annual_sandbox'){
    return <section className="mx-auto max-w-2xl space-y-5 p-5">
      <h1 className="text-3xl font-semibold">{proofsOnly?'Bank transfer and payment proof':'Annual management subscription'}</h1><p className="text-amber-900">Sandbox bank transfer · Do not send money.</p>
      <p className="text-lg font-semibold">{data.status==='active'?'Management access is active':data.status==='payment_pending'?'Awaiting verified payment':'Subscription status: '+data.status.replaceAll('_',' ')}</p>
      {data.paidThrough&&<p>Paid until {new Date(data.paidThrough).toISOString().slice(0,10)} at 00:00 UTC.</p>}
      {data.invoices.map(i=><article key={i.id} className="space-y-2 rounded-xl border p-5">
        <h2 className="text-xl font-semibold">Invoice {i.invoiceRef}</h2><p>{i.issuer} · Collected by {i.collector}</p>
        <p>Annual base for {i.quantity} {i.quantity===1?'dwelling':'dwellings'} · {formatMinor(i.baseMinor,i.currency,'code')}</p>
        {i.rateBps > 0 && Number.isInteger(i.thresholdMinor) ? (
          <p>{i.rateBps / 100}% on the portion of each dwelling’s agreed monthly rent above {formatMinor(i.thresholdMinor,i.currency,'code')}, for 12 months · <strong>{formatMinor(i.surchargeMinor,i.currency,'code')}</strong></p>
        ) : i.surchargeMinor === 0 ? <p>No additional fee based on rent.</p> : (
          <p>Additional fee based on rent · {formatMinor(i.surchargeMinor,i.currency,'code')}</p>
        )}
        <p className="font-semibold">Invoice total {formatMinor(i.totalMinor,i.currency,'code')}</p>
        <p>Balance due {formatMinor(i.totalMinor-i.receivedMinor,i.currency,'code')}</p>
        <p>{i.periodStart} to {i.periodEnd} (end date exclusive)</p>
        <AnnualPaymentInstructions invoice={i}/>
        {data.receipts.filter(r=>r.invoiceId===i.id).map(r=><p className="break-words text-sm" key={r.id}>Receipt {r.id} · {formatMinor(r.amountMinor,i.currency,'code')} · {r.settledOn}</p>)}
        {data.proofEnabled===false&&i.receivedMinor<i.totalMinor&&<p>Proof upload is awaiting database setup. Contact billing support with the invoice reference.</p>}
        {data.proofEnabled&&<AnnualTransferProof key={i.id} invoice={i} tenantId={tenantId} proofs={data.proofs.filter(p=>p.invoiceId===i.id)} onReload={onReload} request={proofRequest}/>}
      </article>)}
      {error&&<p role="alert">{error}</p>}<button className={button} onClick={onReload} disabled={loading}>Refresh payment status</button>
    </section>;
  }
  if(data?.mode==='live'){
    return <OwnerCheckoutReview {...reviewProps} onSaveEnrollment={onSaveEnrollment} annualEntry={annualEntry} data={{...data,excessRateBasisPoints:200,includedRentMinor:2500000}}/>;
  }
  const fee=data?.checkoutBaseFee;
  const sandboxReview=data?.enrolled && data.configured && fee?.currency==='LKR' && data.checkoutRenewalTerms;
  const bruneiReview=data?.enrolled && data.configured && data.market==='BN' && data.status==='pending';
  const quantity=data?.status==='pending'?data.proposedInventoryQuantity:data?.inventoryQuantity;
  const workspace=<div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
  {!bruneiReview&&<header><p className="text-sm font-semibold uppercase tracking-wider text-teal-700">Workspace billing</p><h1 className="mt-1 text-3xl font-semibold text-slate-950">Management subscription</h1><p className="mt-2 text-slate-600">{unenrolled?'Choose a payment plan for the dwellings your workspace manages.':'A monthly subscription for the dwellings your organization manages.'}</p></header>}
  {!unenrolled&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><strong>Sandbox test · No live charging</strong><p className="mt-1">This test does not change your workspace’s existing access. Rent, deposits and renter documents are separate from this subscription.</p></div>}
  {error&&<p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error} <button onClick={onReload} className="underline">Retry</button></p>}
  {notice&&<p role="status" className="rounded-xl bg-slate-100 p-4 text-slate-800">{notice}</p>}
  {loading&&!data?<p role="status">Loading subscription…</p>:data&&<>
    <div className="grid gap-4 sm:grid-cols-3">{[['Managed dwellings',data.inventoryQuantity],['Current billed quantity',data.billedQuantity],['Subscription',unenrolled&&savedChoice?'Pending activation':data.status.replaceAll('_',' ')]].map(([title,value])=><section key={title} className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-sm text-slate-500">{title}</h2><p className="mt-2 text-2xl font-semibold capitalize">{value}</p></section>)}</div>
    {unenrolled&&<OwnerEnrollment key={savedChoice?.version??0} enrollment={data.enrollment} dwellings={data.inventory} busy={busy} onSave={onSaveEnrollment} annualEntry={annualEntry}/>}
    {data.stagingEnabled&&<section aria-labelledby="prepared-stock-title" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 id="prepared-stock-title" className="text-xl font-semibold">Prepare additions</h2>
      <p className="text-sm text-slate-600">Prepare a dwelling before billing is set up. It stays private and unavailable for tenancy until billing is confirmed. No payment or subscription change is made by preparing it.</p>
      <PreparedStockForm busy={busy} onAction={onAction} draft={stockDraft} onChange={onStockDraftChange}/>
      {tenantId&&<StockImportForm key={tenantId} tenantId={tenantId} busy={busy} onAction={onAction}/>}
      {data.pendingStock?.length>0&&<div><h3 className="font-semibold">Awaiting billing confirmation</h3><ul className="mt-2 space-y-2 text-sm">{data.pendingStock.map(item=><li key={item.id}>{item.label} · {item.kind==='property'?'Property':'Unit'}</li>)}</ul>
        <button className={`${button} mt-3`} disabled={busy} onClick={()=>onAction('stock/withdraw',{ids:data.pendingStock.map(item=>item.id),reason:'Organization administrator withdrew prepared additions before management activation.'})}>Withdraw prepared additions</button>
        <p className="mt-3 text-sm">Your reviewed total will be {data.proposedInventoryQuantity} managed {data.proposedInventoryQuantity===1?'dwelling':'dwellings'}. {data.enrolled?'Use the billing actions below to review and confirm the change.':'You can save your payment preference above.'}</p>
      </div>}
    </section>}
    {data.pendingQuantity>data.billedQuantity&&!data.cancelAtPeriodEnd&&<section className="rounded-2xl border border-teal-200 bg-teal-50 p-5"><h2 className="text-xl font-semibold">Scheduled quantity increase</h2><p className="mt-2">Your billed quantity remains {data.billedQuantity} this period and becomes {data.pendingQuantity} at renewal{renewalDate?` on ${renewalDate} (UTC)`:''}. The split creates no immediate charge or proration.</p></section>}
    {reductionScheduled&&<section aria-labelledby="scheduled-quantity-title" className="rounded-2xl border border-teal-200 bg-teal-50 p-5 text-teal-950">
      <h2 id="scheduled-quantity-title" className="text-xl font-semibold">Scheduled quantity reduction</h2>
      <p className="mt-2">Your billed quantity will change from <strong>{data.billedQuantity}</strong> to <strong>{data.pendingQuantity}</strong> at your next renewal{renewalDate?` on ${renewalDate} (UTC)`:''}.</p>
      {!renewalDate&&<p className="mt-2 text-sm">The renewal date is not available yet.</p>}
      <p className="mt-2 text-sm">The current period remains billed for {data.billedQuantity} dwellings. No current-period refund.</p>
    </section>}
    {data.enrolled&&<section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-xl font-semibold">Billing actions</h2>
      {!data.configured?<p className="text-slate-600">The sandbox connection is being configured. Your existing records remain available.</p>:<>
        <p className="text-sm text-slate-600">{data.status==='trialing'?'This existing trial does not grant management access. You can end management without a new charge or credit.':'Monthly, no trial. Additions are prorated onto the next regular invoice. Reductions apply at renewal. A failed renewal has a seven-day grace period.'}</p>
        {data.status==='pending'&&data.checkoutBaseFee&&<section aria-labelledby="checkout-base-fee" className="space-y-1 text-sm">
          <h3 id="checkout-base-fee" className="font-semibold">Monthly base fee</h3>
          <p>Sri Lanka price version {data.checkoutBaseFee.version}, effective <time dateTime={data.checkoutBaseFee.effectiveAt}>{new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeStyle:'short',timeZone:'UTC'}).format(new Date(data.checkoutBaseFee.effectiveAt))} UTC</time>.</p>
          <p>{formatMinor(data.checkoutBaseFee.perDwellingMinor,data.checkoutBaseFee.currency)} per managed dwelling per month, before any rent adjustment or applicable tax.</p>
          {data.proposedInventoryQuantity>0&&<p>The monthly base for {data.proposedInventoryQuantity} {data.proposedInventoryQuantity===1?'dwelling':'dwellings'} is <strong>{formatMinor(data.checkoutBaseFee.perDwellingMinor*data.proposedInventoryQuantity,data.checkoutBaseFee.currency)}</strong>.</p>}
          <h3 className="pt-3 font-semibold">Renewals and billing corrections</h3>
          <p>Removing a dwelling lowers your fee at the next renewal. The current month is billed in full, with no prorated refund or credit for the removal. If no dwellings remain at renewal, your subscription ends automatically.</p>
          <p>We give at least 30 calendar days’ notice before changing your renewal price. Any renewal before that notice period ends keeps the previous price.</p>
          <p>For a duplicate charge, wrong amount or tax error, contact <a className="underline" href="mailto:support@quixo.online">support@quixo.online</a> with your invoice reference. Support investigates and Finance authorizes any correction, credit or refund through the original payment provider.</p>
        </section>}
        <div className="flex flex-wrap gap-3">
          {data.status==='pending'&&!sandboxReview&&!bruneiReview&&<button className={button} disabled={busy} onClick={()=>onAction('checkout',{inventoryHash:data.inventoryHash})}>Open sandbox checkout</button>}
          {data.reactivationAvailable&&data.proposedInventoryQuantity>0&&<button className={button} disabled={busy} onClick={()=>onAction('reactivation-review',{controlId:null})}>Review new paid period</button>}
          <button className={button} disabled={busy} onClick={()=>onAction('refresh',{})}>Refresh Stripe status</button>
          {data.status!=='pending'&&<><button className={button} disabled={busy} onClick={()=>onAction('portal',{})}>Payment method & invoices</button><button className={button} disabled={busy||data.entitlement.state!=='active'} onClick={()=>onAction('quantity-preview',{})}>Review quantity change</button></>}
        </div>
        {data.pendingOperation&&<div className="space-y-2 text-sm text-amber-800">
          <p>An operation is awaiting confirmation: {data.pendingOperation.kind.replaceAll('_',' ')}.</p>
          {!(bruneiReview&&data.pendingOperation.kind==='checkout')&&<button className={button} disabled={busy} onClick={()=>onAction(data.pendingOperation.kind==='quantity_preview'?'quantity-preview':data.pendingOperation.kind==='quantity_apply'?'quantity-apply':data.pendingOperation.kind==='cessation'?'stock/cessation':data.pendingOperation.kind==='restore'?'stock/restore':data.pendingOperation.kind==='split'?'stock/split':data.pendingOperation.kind,data.pendingOperation.payload,data.pendingOperation.id)}>Retry unfinished operation</button>}
          {(data.pendingOperation.kind==='quantity_apply'||(data.pendingOperation.kind==='cancellation'&&data.pendingOperation.payload.cancelAtPeriodEnd===true))&&<div>
            <p>If a cancellation was interrupted, check whether it already took effect. This check does not repeat the change.</p>
            <button className={`${button} mt-2`} disabled={busy} onClick={()=>onAction('reconcile-cancellation',{},data.pendingOperation.id)}>Check cancellation result</button>
          </div>}
        </div>}
        {preview&&<div className="rounded-xl border border-teal-200 bg-teal-50 p-4">
          <h3 className="font-semibold">{preview.timing==='cancel_at_renewal'?'End subscription at renewal':`Quantity change: ${preview.from} → ${preview.to}`}</h3>
          <p className="mt-2 text-sm">{preview.timing==='cancel_at_renewal'
            ?'You have no managed dwellings. Confirm to end the subscription at renewal. The current period remains billed with no refund. Historical records and renter access are preserved.'
            :preview.timing==='prorated_next_invoice'?'Proration is added to the next regular invoice; no immediate collection.':preview.timing==='next_renewal'?'The lower quantity starts at the next renewal. No current-period refund.':'The quantity is unchanged.'}</p>
          {preview.nextInvoiceTotalMinor!==null&&<p className="mt-2 font-semibold">Estimated next invoice: {new Intl.NumberFormat('en',{style:'currency',currency:preview.currency}).format(preview.nextInvoiceTotalMinor/100)}</p>}
          <button className={`${button} mt-3`} disabled={busy} onClick={()=>onAction('quantity-apply',{previewId:preview.previewId})}>{preview.timing==='cancel_at_renewal'?'Confirm sandbox cancellation at renewal':'Confirm sandbox quantity change'}</button>
        </div>}
        {['active','past_due'].includes(data.status)&&<div className="border-t pt-4"><h3 className="font-semibold">Renewal</h3><p className="mt-2 text-sm text-slate-600">{data.cancelAtPeriodEnd?'This subscription is set to end at renewal.':'Your monthly subscription renews automatically.'} Historical records and renter access are preserved after cancellation.</p>
          {data.cancelAtPeriodEnd&&data.inventoryQuantity===0?<p className="mt-3 text-sm">Add managed dwellings before choosing to renew again.</p>
            :<button className={`${button} mt-3`} disabled={busy} onClick={()=>onAction('cancellation',{cancelAtPeriodEnd:!data.cancelAtPeriodEnd})}>{data.cancelAtPeriodEnd?'Keep subscription renewing':'End subscription at renewal'}</button>}
        </div>}
      </>}
    </section>}
    {data.reactivationAvailable&&reactivation&&<section aria-labelledby="reactivation-title" className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50 p-5 text-teal-950">
      <h2 id="reactivation-title" className="text-xl font-semibold">Start a new paid period</h2>
      <p>{reactivation.label?`${reactivation.label} will return to management. `:''}The first month covers {reactivation.quantity} managed {reactivation.quantity===1?'dwelling':'dwellings'} for <strong>{formatMinor(reactivation.amountMinor,reactivation.currency)}</strong>. {reactivation.currency.toLowerCase()==='lkr'?'At renewal, the monthly fee also depends on the agreed rent under your workspace pricing.':'The subscription renews monthly at the reviewed rate per dwelling.'} There is no restart fee or charge for the inactive gap.</p>
      {reactivation.dues.length?<><p role="alert">Settle all outstanding management subscription dues before starting the new period.</p><ul className="list-disc pl-5">{reactivation.dues.map(item=><li key={item.currency}>{formatMinor(item.amountMinor,item.currency)} outstanding</li>)}</ul><p>You can review or dispute an invoice through support. Paying arrears alone does not restore paid access.</p></>:<p>Previous dues are settled. Paid management resumes only after the new checkout payment is confirmed. Authorized property history remains available.</p>}
      {reactivation.awaitingPaymentConfirmation&&<p role="status">Checkout has finished. Refresh Stripe status to check payment.</p>}
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||!reactivation.quantity||reactivation.awaitingPaymentConfirmation||reactivation.dues.length>0} onClick={()=>onAction('reactivation',{controlId:reactivation.controlId,reviewHash:reactivation.reviewHash})}>Continue to sandbox payment</button><button className={button} disabled={busy} onClick={()=>onAction('reactivation-review',{controlId:reactivation.controlId})}>Recheck dues</button><button className={button} disabled={busy} onClick={()=>onAction('portal',{})}>Payment method & invoices</button></div>
    </section>}
    {cessation&&<section aria-labelledby="cessation-title" className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-5">
      <h2 id="cessation-title" className="text-xl font-semibold">End management: {cessation.label}</h2>
      <p className="text-sm">Management ends only after tenancy, financial, maintenance and reservation obligations are closed. Existing records and documents are retained.</p>
      <p className="text-sm">{cessation.remainingManagedDwellings} managed {cessation.remainingManagedDwellings===1?'dwelling':'dwellings'} will remain. {cessation.cleanupMode?(cessation.timing==='cancel_at_renewal'?'The subscription will end at the current period end. Existing invoices remain payable; no new charge or credit is created.':'The lower quantity applies to future invoices. Existing invoices and retries keep their original amounts; no new charge or credit is created.'):cessation.timing==='unchanged'?'Your subscription and existing invoices will not change. No charge or refund is created.':`${cessation.timing==='cancel_at_renewal'?'The subscription will end at renewal.':'The lower billed quantity starts at renewal.'} The current period remains billed with no immediate refund.`}</p>
      {!cessation.eligible&&<ul role="alert" className="list-disc space-y-2 pl-5 text-sm">{cessation.blockers.map(item=><li key={item.code}>{item.message} ({item.count})</li>)}</ul>}
      <label className="block text-sm">Reason for ending management<textarea className="mt-1 w-full rounded-lg border p-2" disabled={busy} minLength={10} maxLength={1000} value={cessationReason} onChange={e=>onCessationReason(e.target.value)}/></label>
      <button className={button} disabled={busy||!cessation.eligible||cessationReason.trim().length<10} onClick={()=>onAction('stock/cessation',{propertyId:cessation.propertyId,unitId:cessation.unitId,inventoryHash:cessation.inventoryHash,reason:cessationReason})}>Confirm management cessation</button>
    </section>}
    {restoration&&<section aria-labelledby="restoration-title" className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50 p-5">
      <h2 id="restoration-title" className="text-xl font-semibold">Restore management: {restoration.label}</h2>
      <p className="text-sm">The retained dwelling and its eligible units return to management from confirmation. Previous records stay attached; nothing is backdated. Listing preferences are retained.</p>
      <p className="text-sm">{restoration.to} managed dwellings after restoration. {restoration.timing==='unchanged'?'Complimentary access keeps its existing expiry. Subscription obligations remain unchanged.':restoration.timing==='paid_capacity'?'Already-paid capacity is retained. The subscription will still end at its scheduled date.':restoration.timing==='prorated_next_invoice'?'Additional capacity is prorated from confirmation onto the next regular invoice; there is no immediate collection.':'Already-paid capacity is retained; the reviewed quantity applies at renewal.'}</p>
      <label className="block text-sm">Reason for restoring management<textarea className="mt-1 w-full rounded-lg border p-2" value={restorationReason} onChange={e=>onRestorationReason(e.target.value)} maxLength={1000} disabled={busy}/></label>
      <button className={button} disabled={busy||restorationReason.trim().length<10} onClick={()=>onAction('stock/restore',{propertyId:restoration.propertyId,unitId:restoration.unitId,inventoryHash:restoration.inventoryHash,reason:restorationReason})}>Confirm restoration</button>
    </section>}
    {data.restorationEnabled&&data.ceasedStock?.length>0&&<section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-xl font-semibold">Management ended</h2><p className="mt-1 text-sm text-slate-500">Review available capacity before restoring a retained dwelling. Cancelled subscriptions require explicit reactivation.</p>
      <ul className="mt-4 divide-y divide-slate-100">{data.ceasedStock.map(item=><li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><span>{item.label}</span><button className={button} disabled={busy} onClick={()=>data.reactivationAvailable?onAction('reactivation-review',{controlId:item.id}):onAction('stock/restoration-preview',{propertyId:item.propertyId,unitId:item.unitId})}>{data.reactivationAvailable?'Review new paid period':'Review restoration'}</button></li>)}</ul>
    </section>}
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-xl font-semibold">Dwelling inventory</h2><p className="mt-1 text-sm text-slate-500">Vacant and unlisted dwellings count. A building and its separately rentable units are never counted twice.</p><ul className="mt-4 divide-y divide-slate-100">{data.inventory.map(item=><li key={item.key} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><span>{item.label}</span>{data.splitEnabled&&!item.unitId&&<SplitForm item={item} busy={busy} onAction={onAction}/>} {data.cessationEnabled&&<button className={button} disabled={busy} onClick={()=>onAction('stock/cessation-preview',{propertyId:item.propertyId,unitId:item.unitId})}>Review ending management</button>}</li>)}</ul></section>
  </>}
</div>;

  if(bruneiReview){return <>
    <BruneiCheckoutReview {...reviewProps} data={data}/>
    <details className="mx-auto max-w-2xl px-4 pb-6 sm:px-6"><summary className="cursor-pointer py-3 text-sm font-semibold text-slate-700">Workspace billing tools</summary>{workspace}</details>
  </>;}
  if(!sandboxReview){return workspace;}
  const review={...data,baseMinor:fee.perDwellingMinor,inventoryQuantity:quantity,
    firstTotalMinor:fee.perDwellingMinor*quantity,discountMinor:0,checkoutOpen:data.status==='pending',
    ...data.checkoutRenewalTerms,invoices:[]};
  return <>
    <OwnerCheckoutReview {...reviewProps} sandbox data={review}/>
    <details className="mx-auto max-w-3xl p-5"><summary className="cursor-pointer font-semibold">Workspace billing tools and pricing terms</summary>{workspace}</details>
  </>;
};

export default function ManagementSubscription({proofsOnly=false}){
  const {user,membership}=useAuth();
  const tenantId=membership?.tenant_id || user?.tenant_id;
  return <WorkspaceSubscription key={user?.id+':'+tenantId} proofsOnly={proofsOnly}/>;
}

function WorkspaceSubscription({proofsOnly}){
  const [searchParams,setSearchParams]=useSearchParams();
  const {user,membership}=useAuth();
  const tenantId=membership?.tenant_id || user?.tenant_id;
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState(null);
  const [stockDraft,setStockDraft]=useState(()=>({id:crypto.randomUUID(),name:'',country:'LK',type:'house'}));
  const [restoration,setRestoration]=useState(null),[restorationReason,setRestorationReason]=useState('');
  const [reactivation,setReactivation]=useState(null);
  const [cessation,setCessation]=useState(null),[cessationReason,setCessationReason]=useState('');
  const context=useRef('');context.current=`${user?.id}:${tenantId}`;
  const requests=useRef(new Map());
  const load=async()=>{const scope=context.current;setLoading(true);setError('');try{const result=await requestMssqlApi('/api/management-billing/status');if(context.current===scope){setData(result);}}catch(e){if(context.current===scope){setError(e.message);}}finally{if(context.current===scope){setLoading(false);}}};
  useEffect(()=>{setData(null);setPreview(null);setCessation(null);setRestoration(null);setReactivation(null);setRestorationReason('');setCessationReason('');setStockDraft({id:crypto.randomUUID(),name:'',country:'LK',type:'house'});setNotice('');requests.current.clear();load();},[user?.id,tenantId]);
  const saveEnrollment=async payload=>{
    const scope=context.current;
    const headers=buildRequestContextHeaders();
    if(!tenantId || (headers['x-tenant-id']&&headers['x-tenant-id'].toLowerCase()!==tenantId.toLowerCase())){
      throw new Error('Your workspace changed. Reopen its subscription page.');
    }
    setBusy(true);setNotice('');
    try{
      await requestMssqlApi('/api/management-billing/enrollment-choice',{method:'POST',headers:{...headers,'x-tenant-id':tenantId},body:payload});
      if(context.current===scope){
        if(searchParams.has('enroll')){
          const next=new URLSearchParams(searchParams);next.delete('enroll');setSearchParams(next,{replace:true});
        }
        await load();
      }
    }catch(e){
      if(e.status===409&&context.current===scope){await load();setNotice(e.message);}
      throw e;
    }finally{if(context.current===scope){setBusy(false);}}
  };
  const action=async(kind,payload,resumeId)=>{
    const scope=context.current;setBusy(true);setNotice('');
    const key=`${scope}:${kind}:${JSON.stringify(payload)}`;
    let requestId=resumeId || requests.current.get(key);
    if(!requestId){requestId=crypto.randomUUID();requests.current.set(key,requestId);}
    try{
      let headers;
      if(['stock/prepare','live/checkout','checkout','cancel-renewal'].includes(kind)){
        headers=buildRequestContextHeaders();
        const selected=headers['x-tenant-id'];
        if(!tenantId || (selected && selected.toLowerCase()!==tenantId.toLowerCase())){
          throw new Error('Your workspace changed. Reopen its subscription page and try again.');
        }
        headers['x-tenant-id']=tenantId;
      }
      const result=await requestMssqlApi(`/api/management-billing/${kind}`,{method:'POST',headers,body:kind==='refresh'?{}:kind==='reactivation-review'?payload:kind.startsWith('stock/')&&!['stock/cessation','stock/restore','stock/split'].includes(kind)?payload:{...payload,requestId}});
      if(context.current!==scope){return;}
      requests.current.delete(key);
      if(result.url){window.location.assign(result.url);return;}
      if(kind==='stock/split-preview'){return result;}
      if(kind==='reactivation-review'){setReactivation(result);setRestoration(null);setCessation(null);setPreview(null);}
      else if(kind==='stock/restoration-preview'){setReactivation(null);setRestoration(result);setRestorationReason('');setCessation(null);setPreview(null);}
      else if(kind==='stock/cessation-preview'){setReactivation(null);setRestoration(null);setCessation(result);setCessationReason('');setPreview(null);}
      else if(kind==='quantity-preview'){setReactivation(null);setRestoration(null);setPreview(result);setCessation(null);}
      else{setReactivation(null);setRestoration(null);setCessation(null);setPreview(null);setNotice(kind==='stock/prepare'?`Inventory prepared for billing confirmation (${payload.records.length} ${payload.records.length===1?'record':'records'}).`:kind==='stock/withdraw'?'Prepared additions withdrawn. Managed stock and historical records are unchanged.':'Stripe status updated.');}
      if(kind==='cancel-renewal'){
        setData(current=>current?{...current,renewal:result}:current);
        setNotice('Stripe confirmed your cancellation.');
      }
      if(kind==='stock/split'){setNotice('Units are now managed. The original property and rental history remain available.');}
      if(kind==='stock/restore'){setNotice('Management restored from now. Previous records remain available; no billing was backdated.');}
      if(kind==='stock/cessation'){setNotice(result.cleanupMode?'Management ended. Existing invoices remain payable; no new charge or credit was created. Historical records remain available.':result.billingUnchanged?'Management ended. Subscription and existing invoices are unchanged; historical records remain available.':'Management ended. Billing changes apply at renewal; historical records remain available.');}
      await load();
      return context.current===scope?result:undefined;
    }catch(e){if(context.current===scope){setNotice(e.message);if(e.status>=400&&e.status<500){requests.current.delete(key);}await load();}}finally{if(context.current===scope){setBusy(false);}}
  };
  return <ManagementSubscriptionView annualEntry={searchParams.get('enroll')==='annual'} onSaveEnrollment={saveEnrollment} proofsOnly={proofsOnly} key={context.current} {...{tenantId,data,loading,error,busy,notice,preview,stockDraft,cessation,cessationReason,restoration,restorationReason,reactivation}} onRestorationReason={setRestorationReason} onStockDraftChange={setStockDraft} onCessationReason={setCessationReason} onReload={load} onAction={action}/>;
}
