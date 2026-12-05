import CustomerComplimentary from '../components/admin/CustomerComplimentary';
import CommercialAnnualPricing from '../components/admin/CommercialAnnualPricing';
import AnnualBankSetup from '../components/admin/AnnualBankSetup';
import OwnerEnrollmentList from '../components/admin/OwnerEnrollmentList';
import AnnualPaymentRegister from '../components/admin/AnnualPaymentRegister';
import MarketSandboxCollectors from '../components/admin/MarketSandboxCollectors';
import MarketInvoiceIssuers from '../components/admin/MarketInvoiceIssuers';
import {ArrowLeftIcon, ArrowRightIcon, BuildingOffice2Icon, GiftIcon, CreditCardIcon, PencilSquareIcon, BeakerIcon} from '@heroicons/react/24/outline';
import OwnerFeeExample, {formatPrice, hasRentAdjustment} from '../components/admin/OwnerFeeExample';
import '../components/admin/managementPricing.css';
import React,{useEffect,useRef,useState} from 'react';
import usePlatformAdminStatus from '../hooks/usePlatformAdminStatus';
import {requestMssqlApi} from '../services/mssqlApiClient';
import {listAdminTenants} from '../services/tenantAdminService';

const marketDefaults=market=>market==='LK'
  ? {market,billingCurrency:'LKR',rentCurrency:'LKR',baseFee:'',includedRent:'25000',excessPolicy:'agreed_rent_excess',excessRate:'2.00'}
  : {market,billingCurrency:'BND',rentCurrency:'BND',baseFee:'10.00',includedRent:'0',excessPolicy:'none'};
const initial={...marketDefaults('LK'),effectiveDate:'',reason:''};
const money=(minor,currency='USD')=>new Intl.NumberFormat('en',{style:'currency',currency}).format(minor/100);
const minor=value=>{
  if(!/^\d+(\.\d{1,2})?$/.test(value)) {throw new Error('Use an amount with no more than two decimal places.');}
  const [whole,fraction='']=value.split('.');return Number(whole)*100+Number(fraction.padEnd(2,'0'));
};
const rulesFrom=form=>({market:form.market,billingCurrency:form.billingCurrency,baseFeeMinor:minor(form.baseFee),rentCurrency:form.rentCurrency,
  includedRentMinor:form.includedRent===''?null:minor(form.includedRent),excessPolicy:form.excessPolicy,
  ...(form.excessPolicy==='agreed_rent_excess'?{excessRateBasisPoints:minor(form.excessRate)}:{}),
  effectiveAt:form.effectiveDate?new Date(`${form.effectiveDate}T00:00:00.000Z`).toISOString():null,reason:form.reason});
const field='mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const button='min-h-11 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40';

export const ManagementComplimentaryView=({workspaces=[],tenantId='',status=null,mode='fixed',expiry='',note='',busy=false,error='',notice='',
  onSelect,onMode,onExpiry,onNote,onSave,onReload})=><section className="w-full">
  <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-xl font-semibold">Complimentary access</h2>
    <a className="inline-flex min-h-11 items-center font-semibold underline" href="/dashboard/complimentary-customers">Manage complimentary access for real customers</a>
    <p className="text-sm text-slate-600">Grant time-limited or ongoing complimentary management access to an enrolled test workspace, or revoke an existing grant. Existing records and renter access are preserved.</p>
    <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Sandbox only. Granting complimentary access does not cancel an existing Stripe subscription or stop its test invoices. A billing risk hold still requires review.</p>
    {!workspaces.length?<p className="rounded-lg bg-slate-50 p-4">No active test workspaces are available. Create a test workspace in <a className="font-semibold underline" href="/dashboard/tenant-admin">Platform Admin</a> to get started.</p>:<label className="block text-sm font-medium">Complimentary workspace<select className={field} value={tenantId} disabled={busy} onChange={e=>onSelect(e.target.value)}><option value="">Select an enrolled workspace</option>{workspaces.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {error&&<p role="alert" className="text-sm text-red-800">{error} {tenantId&&<button className="underline" disabled={busy} onClick={onReload}>Reload access</button>}</p>}
    {notice&&<p role="status" className="text-sm text-teal-800">{notice}</p>}
    {status&&<form className="space-y-4" onSubmit={event=>{event.preventDefault();onSave();}}>
      <p className="text-sm text-slate-700">Current access: <strong>{status.entitlement.state.replaceAll('_',' ')}</strong>{status.mode==='fixed'&&status.expiresAt?` · complimentary expiry ${new Date(status.expiresAt).toISOString().replace('T',' ').replace('.000Z',' UTC')}`:''}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">Access change<select className={field} value={mode} disabled={busy} onChange={e=>onMode(e.target.value)}><option value="fixed">Grant until an expiry date</option><option value="ongoing">Grant until revoked</option><option value="revoke">Revoke complimentary access</option></select></label>
        {mode==='fixed'&&<label className="text-sm font-medium">Expiry (UTC)<input className={field} type="datetime-local" required value={expiry} disabled={busy} onChange={e=>onExpiry(e.target.value)}/></label>}
      </div>
      <label className="block text-sm font-medium">Access decision note<textarea className={field} required rows={2} minLength={10} maxLength={1000} value={note} disabled={busy} onChange={e=>onNote(e.target.value)}/></label>
      <p className="text-sm text-slate-500">Fixed-term access expires automatically. Revoking a grant returns the workspace to its verified subscription status.</p>
      <button type="submit" className={button} disabled={busy||Boolean(error)}>{busy?'Saving…':mode==='revoke'?'Revoke complimentary access':'Save complimentary access'}</button>
    </form>}
  </div>
</section>;

const ComplimentaryAccess=({workspaces})=>{
  const [tenantId,setTenantId]=useState(''),[status,setStatus]=useState(null),[mode,setMode]=useState('fixed'),[expiry,setExpiry]=useState(''),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const selected=useRef('');
  const load=async id=>{
    selected.current=id;setTenantId(id);setStatus(null);setError('');setNotice('');setNote('');setExpiry('');
    if(!id){return;}
    setBusy(true);
    try{const data=await requestMssqlApi(`/api/management-billing/admin/complimentary/${id}`);if(selected.current===id){setStatus(data);}}
    catch(e){if(selected.current===id){setError(e.message);}}
    finally{if(selected.current===id){setBusy(false);}}
  };
  const save=async()=>{
    const id=tenantId;setBusy(true);setError('');setNotice('');
    try{
      const expiresAt=mode==='fixed'?new Date(`${expiry}:00.000Z`).toISOString():null;
      const data=await requestMssqlApi(`/api/management-billing/admin/complimentary/${id}`,{method:'POST',body:{mode,expiresAt,reason:note,expectedVersion:status.version}});
      if(selected.current===id){setStatus(data);setNote('');setNotice(mode==='revoke'?'Complimentary access revoked. Verified subscription access now applies.':'Complimentary access saved. Existing Stripe billing is unchanged.');}
    }catch(e){if(selected.current===id){setError(e.message);}}
    finally{if(selected.current===id){setBusy(false);}}
  };
  return <ManagementComplimentaryView {...{workspaces,tenantId,status,mode,expiry,note,busy,error,notice}} onSelect={load} onMode={setMode} onExpiry={setExpiry} onNote={setNote} onSave={save} onReload={()=>load(tenantId)}/>;
};

const marketNames = {LK:'Sri Lanka', BN:'Brunei'};
const formatDate = date => new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', year:'numeric', timeZone:'UTC'
}).format(new Date(date));

function effectivePrice(versions, now) {
  return versions.filter(version => version.status === 'sandbox_published' && Date.parse(version.rules.effectiveAt) <= now)
    .sort((a,b) => Date.parse(b.rules.effectiveAt) - Date.parse(a.rules.effectiveAt) || b.version - a.version)[0];
}

function CurrentPrice({market, version, count, onChange, onHistory}) {
  const rules = version?.rules;
  return <div className="pricing-board">
    <section className="pricing-cover" aria-labelledby="current-price">
      <h3 id="current-price">{marketNames[market]} management fee</h3>
      {rules ? <>
        <strong className="pricing-amount">{formatPrice(rules.baseFeeMinor,rules.billingCurrency)}</strong>
        <p className="pricing-unit">per dwelling, per month</p>
        <p className="pricing-rule">{hasRentAdjustment(rules)
          ? <>Owners pay the base fee at checkout. At renewal, the additional management fee is <strong>{rules.excessRateBasisPoints/100}%</strong> of the portion of each dwelling’s monthly rent above <strong>{formatPrice(rules.includedRentMinor,rules.rentCurrency)}</strong>.</>
          : rules.excessPolicy==='none' ? 'The base fee covers each managed dwelling in full.' : 'The base fee is set. The additional management fee at renewal is awaiting a decision.'}</p>
        <p className="pricing-effective">Effective {formatDate(rules.effectiveAt)} · Version {version.version}</p>
      </> : <p>No published price is in effect for {marketNames[market]} yet.</p>}
      <div className="pricing-card-actions">
        <button className="pricing-primary" aria-controls="price-draft" onClick={onChange}><PencilSquareIcon aria-hidden="true"/>{rules?'Change price':'Create a price draft'}</button>
        <button className="pricing-history" aria-controls="price-history" onClick={onHistory}>Price history ({count})</button>
      </div>
    </section>
    {rules ? <OwnerFeeExample key={version.id} rules={rules}/> : <div className="pricing-example">
      <h3 className="font-semibold text-lg">Owner’s bill</h3><p className="mt-2">An example will appear when a published price takes effect.</p>
    </div>}
  </div>;
}

function PricePreview({preview}) {
  if (!preview) {return null;}
  return <div role="status" className="mt-4 rounded-xl bg-teal-50 p-4">
    <p className="text-xl font-bold text-slate-950">{money(preview.lines?preview.monthlyTotalMinor:preview.monthlyBaseMinor,preview.currency)} / month</p>
    <p className="mt-1 text-sm">{preview.quantity} managed {preview.quantity===1?'dwelling':'dwellings'} · before tax</p>
    {preview.lines ? <ul className="mt-3 space-y-2">{preview.lines.map(line=><li className="text-sm" key={line.key}>{line.label} · {line.rentBasis==='vacant'?'Vacant':money(line.monthlyRentMinor,preview.currency)+' agreed rent'} · {money(line.monthlyFeeMinor,preview.currency)} fee</li>)}</ul>
      : <p className="mt-2 text-sm">Base fee only. {preview.ready?'Ready for sandbox publication.':'Complete the missing commercial fields before publication.'}</p>}
  </div>;
}

const panel='rounded-2xl border border-slate-200 bg-white p-5 sm:p-6';
const secondary='min-h-11 rounded-lg border border-slate-400 bg-white px-4 py-2 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50';
const billingTools=[
  {id:'annualRates',label:'Annual enrollment prices',detail:'Set the annual bank transfer and QR prices owners see.',icon:PencilSquareIcon},
  {id:'annual',label:'Annual bank transfers',detail:'Manage sandbox invoices and verify local payments.',icon:CreditCardIcon},
  {id:'enrollment', label:'Enroll a test workspace', detail:'Give an owner access to sandbox checkout.', icon:BuildingOffice2Icon},
  {id:'complimentary', label:'Manage complimentary access', detail:'Grant or end free management access.', icon:GiftIcon},
  {id:'setup', label:'Set up billing', detail:'Manage invoice issuers and payment collectors.', icon:CreditCardIcon}
];

export const ManagementPricingView=({versions=[],ready=false,loading=false,error='',actionError='',feedbackTask='pricing',notice='',form,setForm,preview,quantity,setQuantity,busy=false,onPreview,onSave,onPublish,onReload,enrollment,previewWorkspace='',onPreviewWorkspace,onPreviewVersion,complimentary,billingSetup,annualPayments,annualRates})=>{
  const [task,setTask]=useState('pricing');
  const screenHeading=useRef(null);
  const overviewFocus=useRef(null);
  const overviewHeading=useRef(null);
  const startedDraft=useRef(null);
  const didNavigate=useRef(false);
  const navigate=(next,trigger)=>{
    if(task==='pricing'){overviewFocus.current=trigger;}
    didNavigate.current=true;
    setTask(next);
  };
  useEffect(()=>{
    if(!didNavigate.current){return;}
    const target=task==='pricing'?overviewFocus.current:screenHeading.current;
    if(target?.isConnected){target.focus();}
    else if(task==='pricing'){overviewHeading.current?.focus();}
  },[task]);
  const [previewSource,setPreviewSource]=useState('');
  const update=(key,value)=>setForm(previous=>({...previous,[key]:value}));
  const marketVersions=versions.filter(version=>version.market===form.market);
  const now=Date.now();
  const current=effectivePrice(marketVersions.filter(v=>form.market!=='BN'||v.rules.billingCurrency==='BND'),now);
  const workspacePicker=<label className="block font-medium">Workspace for the fee preview
    <select className={field} value={previewWorkspace} disabled={busy} onChange={e=>onPreviewWorkspace?.(e.target.value)}>
      <option value="">{enrollment?.workspaces?.length?'Choose a test workspace':'No active test workspaces'}</option>{(enrollment?.workspaces||[]).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>;
  const openDraft=event=>{
    if(startedDraft.current!==form.market){
      startedDraft.current=form.market;
      const rules=current?.rules;
      if(rules && rules.billingCurrency===form.billingCurrency){
        setForm(previous=>({...previous,reason:'',effectiveDate:'',baseFee:String(rules.baseFeeMinor/100),
          includedRent:rules.includedRentMinor==null?'':String(rules.includedRentMinor/100),excessPolicy:rules.excessPolicy,
          excessRate:rules.excessRateBasisPoints==null?'':String(rules.excessRateBasisPoints/100)}));
      }
    }
    navigate('draft',event.currentTarget);
  };
  const toolsAvailable={annualRates,annual:annualPayments,enrollment,complimentary,setup:billingSetup};
  const available=billingTools.filter(item=>toolsAvailable[item.id]);
  const priceTask=['pricing','draft','history'].includes(task);
  const changeMarket=event=>{
    setForm({...initial,...marketDefaults(event.target.value)});
    startedDraft.current=null;
    setPreviewSource('');
  };
  const amountValid=/^\d+(\.\d{1,2})?$/.test(form.baseFee) && Number(form.baseFee)>0 && Number(form.baseFee)<=100000;
  return <div className="management-pricing">
    <header className="pricing-head"><h1>Management pricing</h1>
      <p className="pricing-status"><BeakerIcon aria-hidden="true"/>{task==='annualRates'?'Owner enrollment':'Sandbox'} · Live charging is off</p>
    </header>
    {task!=='pricing'&&<button ref={screenHeading} disabled={busy} className="pricing-back" type="button" onClick={()=>navigate('pricing')}><ArrowLeftIcon aria-hidden="true"/>Back to pricing overview</button>}
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-4 text-red-900">{error} <button className="underline" onClick={onReload}>Retry</button></p>}
    {(priceTask?'pricing':task)===feedbackTask&&actionError&&<p role="alert" className="rounded-lg bg-red-50 p-4 text-red-900">{actionError}</p>}
    {(priceTask?'pricing':task)===feedbackTask&&notice&&<p role="status" className="rounded-lg bg-teal-50 p-4 text-teal-900">{notice}</p>}
    <div hidden={!priceTask}>
      <div className="space-y-5">
        <div hidden={task!=='pricing'}>
          <div className="pricing-section-heading"><h2 ref={overviewHeading} tabIndex={-1}>What owners pay</h2>
            <label className="pricing-market">Market<select value={form.market} disabled={busy} onChange={changeMarket}>
              {Object.entries(marketNames).map(([code,name])=><option key={code} value={code}>{name}</option>)}
            </select></label>
          </div>
          {loading?<p role="status">Loading prices…</p>:!error&&<CurrentPrice market={form.market} version={current} count={marketVersions.length} onChange={openDraft}
            onHistory={event=>navigate('history',event.currentTarget)}/>}
          {available.length>0&&<section className="pricing-tasks"><h2>Workspace and billing tools</h2>
            <div className="pricing-tool-list">{available.map(({id,label,detail,icon:Icon})=>
              <button type="button" key={id} className="pricing-tool" onClick={event=>navigate(id,event.currentTarget)}>
                <Icon className="tool-icon" aria-hidden="true"/><span><span className="tool-title">{label}</span><span className="tool-description">{detail}</span></span>
                <ArrowRightIcon className="tool-arrow" aria-hidden="true"/>
              </button>)}</div>
          </section>}
        </div>
        <div id="price-draft" hidden={task!=='draft'}>
          <section className={panel}>
            <h2 className="text-xl font-semibold">New price for {marketNames[form.market]}</h2>
            <p className="mt-1 text-slate-600">Changes apply to new sandbox subscriptions after you publish the draft.</p>
            <form onSubmit={async event=>{
              if(await onSave(event)){startedDraft.current=null;setPreviewSource('');navigate('history');}
            }} className="mt-5"><fieldset disabled={busy} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label>Monthly fee per dwelling ({form.billingCurrency})<input aria-label={'Monthly fee per dwelling ('+form.billingCurrency+')'} className={field} inputMode="decimal" value={form.baseFee} onChange={e=>update('baseFee',e.target.value)} required/></label>
                <label>Included monthly rent ({form.rentCurrency})<input className={field} inputMode="decimal" value={form.includedRent} onChange={e=>update('includedRent',e.target.value)}/></label>
                {form.billingCurrency==='LKR'?<label>Fee on rent above the threshold (%)<input className={field} required inputMode="decimal" value={form.excessRate} onChange={e=>update('excessRate',e.target.value)}/></label>:
                  <label>Fee above the threshold<select className={field} value={form.excessPolicy} onChange={e=>update('excessPolicy',e.target.value)}><option value="pending">Decision pending</option><option value="none">No additional fee</option></select></label>}
                <label>Effective date (00:00 UTC)<input className={field} type="date" value={form.effectiveDate} onChange={e=>update('effectiveDate',e.target.value)}/></label>
              </div>
              <label className="block">Reason for the change<textarea className={field} rows={2} minLength={10} maxLength={1000} required value={form.reason} onChange={e=>update('reason',e.target.value)}/></label>
              <div className="pricing-draft-summary"><strong>Monthly base fee per dwelling</strong>
                <p>Current: {current?formatPrice(current.rules.baseFeeMinor,current.rules.billingCurrency):'No effective price'} · Proposed: {amountValid?formatPrice(minor(form.baseFee),form.billingCurrency):'Enter a base fee'}</p>
              </div>
              <button className={button} disabled={loading||Boolean(error)} type="submit">Save new draft</button>
            </fieldset></form>
            <aside className="mt-6 space-y-3 border-t border-slate-200 pt-5"><h3 className="text-lg font-semibold">Preview this draft</h3>
              {form.billingCurrency==='LKR'?workspacePicker:<label className="block">Managed dwellings<input className={field} type="number" min="1" max="10000" value={quantity} disabled={busy} onChange={e=>setQuantity(e.target.value)}/></label>}
              <button className={secondary} disabled={busy||loading||Boolean(error)||(form.billingCurrency==='LKR'&&!previewWorkspace)} type="button" onClick={()=>{setPreviewSource('draft');onPreview();}}>Preview price</button>
              {previewSource==='draft'&&<PricePreview preview={preview}/>}
            </aside>
          </section>
        </div>
        <section id="price-history" hidden={task!=='history'} className={panel}>
          <h2 className="text-xl font-semibold">{marketNames[form.market]} price history</h2>
          {!loading&&!error&&!marketVersions.length&&<p className="mt-3">No prices have been saved for this market.</p>}
          {marketVersions.some(v=>v.status==='draft'&&v.rules.billingCurrency==='LKR')&&<div className="my-4 max-w-md">{workspacePicker}</div>}
          <ul className="mt-3 divide-y divide-slate-200">{marketVersions.map(version=>{
            const {rules}=version;
            let status='Previously published';
            if(version.status==='draft'){status='Draft';}
            else if(version.id===current?.id){status='Current sandbox price';}
            else if(Date.parse(rules.effectiveAt)>now){status='Scheduled';}
            return <li key={version.id} className="space-y-2 py-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h3 className="text-lg font-semibold">{money(rules.baseFeeMinor,rules.billingCurrency)} per dwelling</h3>
                <span className="text-sm font-semibold text-teal-800">{status}</span>
              </div>
              <p className="text-sm text-slate-700">Version {version.version} · {rules.effectiveAt?'Effective '+formatDate(rules.effectiveAt):'Effective date pending'} · Included rent {rules.includedRentMinor==null?'pending':money(rules.includedRentMinor,rules.rentCurrency)}</p>
              {version.status==='draft'&&<div className="flex flex-wrap gap-2">
                {rules.billingCurrency==='LKR'&&<button className={secondary} disabled={busy||!previewWorkspace} onClick={()=>{setPreviewSource(version.id);onPreviewVersion(version.id);}}>Preview saved fee</button>}
                {(version.market!=='BN'||rules.billingCurrency==='BND')&&<button className={secondary} disabled={busy||!ready||loading||Boolean(error)} onClick={()=>onPublish(version.id)}>Publish to sandbox</button>}
              </div>}
              {previewSource===version.id&&<PricePreview preview={preview}/>}
            </li>;})}</ul>
          {!loading&&!error&&!ready&&<p>Connect the Stripe sandbox to publish a price.</p>}
        </section>
      </div>
    </div>
    {enrollment&&<section hidden={task!=='enrollment'} className={panel}>
      <h2 className="text-xl font-semibold">Enroll a test workspace</h2><p className="mt-1 text-slate-600">Choose a workspace and the price its owner will see in sandbox checkout.</p>
      {!loading&&!error&&!enrollment.workspaces.length?<p className="mt-4 rounded-lg bg-slate-50 p-4">No active development-testing workspaces are available. Create one in <a href="/dashboard/tenant-admin" className="font-semibold underline">Platform Admin</a> and add a residential dwelling before enrollment.</p>:
      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={event=>{event.preventDefault();enrollment.submit();}}>
        <label>Development workspace<select className={field} required value={enrollment.value.tenantId} onChange={e=>enrollment.update('tenantId',e.target.value)}><option value="">Select a workspace</option>{enrollment.workspaces.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Billing market<select className={field} value={enrollment.value.market} onChange={e=>enrollment.update('market',e.target.value)}><option value="LK">Sri Lanka</option><option value="BN">Brunei</option></select></label>
        <label>Sandbox pricing<select className={field} value={enrollment.value.useApprovedSandboxBaseline?'baseline':'market'} onChange={e=>enrollment.update('useApprovedSandboxBaseline',e.target.value==='baseline')}><option value="market">{enrollment.value.market==='BN'?'Current published BND price':'Current published market price'}</option>{enrollment.value.market!=='BN'&&<option value="baseline">Approved USD 5 sandbox baseline</option>}</select></label>
        <label>Enrollment reason<input className={field} required minLength={10} maxLength={1000} value={enrollment.value.reason} onChange={e=>enrollment.update('reason',e.target.value)}/></label>
        <div><button type="submit" className={button} disabled={busy||loading||Boolean(error)}>Enroll for sandbox testing</button></div>
      </form>}
    </section>}
    {complimentary&&<div hidden={task!=='complimentary'}>{complimentary}</div>}
    {task==='annualRates'&&annualRates}
    {task==='annual'&&annualPayments}
    {billingSetup&&<div hidden={task!=='setup'}><div className="space-y-4"><a href="/dashboard/payment-methods" className="inline-block py-3 font-semibold underline">Bank accounts and payment QR for annual invoices</a>{billingSetup}</div></div>}
  </div>;
};

export default function ManagementPricing({paymentTool}){
  const {isPlatformAdmin,loading:authorityLoading}=usePlatformAdminStatus();
  const [versions,setVersions]=useState([]),[ready,setReady]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [form,setForm]=useState(initial),[quantity,setQuantity]=useState('1'),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false);
  const [actionError,setActionError]=useState(''),[feedbackTask,setFeedbackTask]=useState('pricing');
  const [previewWorkspace,setPreviewWorkspace]=useState('');
  const [workspaces,setWorkspaces]=useState([]),[enrollment,setEnrollment]=useState({tenantId:'',market:'LK',useApprovedSandboxBaseline:false,reason:''});
  const load=async()=>{setLoading(true);setError('');try{const [data,tenants]=await Promise.all([requestMssqlApi('/api/management-billing/admin/pricing'),listAdminTenants({pageSize:100})]);setVersions(data.versions);setReady(data.sandboxConfigured);setWorkspaces((Array.isArray(tenants)?tenants:tenants.items||[]).filter(t=>t.plan==='development-testing'&&t.status==='active'));}catch(e){setError(e.message);}finally{setLoading(false);}};
  useEffect(()=>{if(isPlatformAdmin && (!paymentTool || paymentTool==='register')){load();}},[isPlatformAdmin,paymentTool]);
  useEffect(()=>setPreview(null),[form,quantity,previewWorkspace]);
  const run=async(action,section='pricing')=>{setFeedbackTask(section);setBusy(true);setActionError('');setNotice('');try{await action();return true;}catch(e){setActionError(e.message);return false;}finally{setBusy(false);}};
  if(authorityLoading){return <p className="p-6">Checking platform access…</p>;}
  if(!isPlatformAdmin){return <p role="alert" className="p-6">Platform administrator access is required.</p>;}
  if(paymentTool==='customers'){return <CustomerComplimentary/>;}
  if(paymentTool==='enrollments'){return <OwnerEnrollmentList/>;}
  if(paymentTool==='methods'){return <div className="p-4 sm:p-8"><AnnualBankSetup/></div>;}
  if(paymentTool==='register'){return <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-8">
    {error&&<p role="alert">{error} <button onClick={load} className="underline">Retry</button></p>}
    <AnnualPaymentRegister market={form.market} workspaces={workspaces}/>
  </div>;}
  return <ManagementPricingView annualRates={<CommercialAnnualPricing initialMarket={form.market}/>} annualPayments={<AnnualPaymentRegister market={form.market} workspaces={workspaces}/>} complimentary={<ComplimentaryAccess workspaces={workspaces}/>} billingSetup={<><MarketInvoiceIssuers/><MarketSandboxCollectors/></>} {...{versions,ready,loading,error,actionError,feedbackTask,notice,form,setForm,quantity,setQuantity,preview,busy}} onReload={load} previewWorkspace={previewWorkspace} onPreviewWorkspace={setPreviewWorkspace}
    enrollment={{workspaces,value:enrollment,update:(key,value)=>setEnrollment(previous=>({...previous,[key]:value,...(key==='market'?{useApprovedSandboxBaseline:false}:{})})),submit:()=>run(async()=>{await requestMssqlApi('/api/management-billing/admin/enroll',{method:'POST',body:enrollment});setNotice('Workspace enrolled. Its administrator can open Management subscription to test checkout.');},'enrollment')}}
    onPreview={()=>run(async()=>{
      setPreview(null);
      if (form.billingCurrency==='LKR' && !previewWorkspace){throw new Error('Choose a sandbox workspace to preview its managed dwellings.');}
      const body={rules:rulesFrom(form),...(form.billingCurrency==='LKR'?{workspaceId:previewWorkspace}:{quantity:Number(quantity)})};
      setPreview(await requestMssqlApi('/api/management-billing/admin/pricing/preview',{method:'POST',body}));
    })}
    onPreviewVersion={id=>run(async()=>{setPreview(null);setPreview(await requestMssqlApi('/api/management-billing/admin/pricing/preview',{method:'POST',body:{versionId:id,workspaceId:previewWorkspace}}));})}
    onSave={event=>{event.preventDefault();return run(async()=>{await requestMssqlApi('/api/management-billing/admin/pricing',{method:'POST',body:{rules:rulesFrom(form),expectedVersion:Math.max(0,...versions.filter(v=>v.market===form.market).map(v=>v.version))}});await load();setNotice('New draft saved. Existing subscriptions are unchanged.');});}}
    onPublish={id=>run(async()=>{await requestMssqlApi(`/api/management-billing/admin/pricing/${id}/publish-sandbox`,{method:'POST',body:{}});await load();setNotice('Published to the sandbox catalogue. Existing subscriptions retain their price.');})}/>;
}
