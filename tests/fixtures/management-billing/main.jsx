import CustomerComplimentary from '../../../src/components/admin/CustomerComplimentary';
import AnnualPaymentsFixture from './AnnualPaymentsFixture';
import MarketInvoiceIssuers from '../../../src/components/admin/MarketInvoiceIssuers';
import MarketSandboxCollectors from '../../../src/components/admin/MarketSandboxCollectors';
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ManagementPricingView,ManagementComplimentaryView} from '../../../src/pages/ManagementPricing';
import {ManagementSubscriptionView} from '../../../src/pages/ManagementSubscription';
import '../../../src/index.css';
const initial={market:'LK',billingCurrency:'USD',baseFee:'5.00',rentCurrency:'LKR',includedRent:'',excessPolicy:'pending',effectiveDate:'',reason:'Synthetic screen review. No commercial approval.'};
const fixtureIssuers = [];
const fixtureCollectors = [];
const collectorRequest = async (_path, options) => {
  if (!options) {return [...fixtureCollectors];}
  const saved = {...options.body,id:'fixture-collector'};
  fixtureCollectors.push(saved);
  return {id:saved.id};
};
const issuerRequest = async (path, options) => {
  if (!options) {return [...fixtureIssuers];}
  if (path.endsWith('/schedule')) {
    Object.assign(fixtureIssuers[0], options.body, {status:'Scheduled'});
  } else {
    fixtureIssuers.push({...options.body, id:'fixture-issuer', status:'Draft'});
  }
  return {id:'fixture-issuer'};
};
const pilotCustomers=[{id:'first',name:'Pilot owner',slug:'pilot-owner',version:null,active:0},{id:'second',name:'Second owner',slug:'second-owner',active:0}];
const pilotRequest=async(path,options)=>{
 if(!options){return pilotCustomers.map(row=>({...row}));}
 const customer=pilotCustomers.find(row=>path.endsWith('/'+row.id));
 const {mode,expiresAt,expectedVersion}=options.body;
 Object.assign(customer,{mode,expiresAt,version:expectedVersion+1,active:mode==='revoke'?0:1});
 return {...customer};
};
const localForm={...initial,billingCurrency:'LKR',baseFee:'',includedRent:'25000',excessPolicy:'agreed_rent_excess',excessRate:'2.00'};
function Fixture(){
 const [previewWorkspace,setPreviewWorkspace]=useState('');
 const [form,setForm]=useState(new URLSearchParams(location.search).get('screen')==='local-pricing'?localForm:initial),[quantity,setQuantity]=useState('12'),[preview,setPreview]=useState(null),[notice,setNotice]=useState('');
 const [compMode,setCompMode]=useState('fixed'),[expiry,setExpiry]=useState('2027-01-01T00:00'),[note,setNote]=useState('Synthetic complimentary acceptance decision.');
 const [stockDraft,setStockDraft]=useState({id:'11111111-1111-4111-8111-111111111111',name:'',country:'LK',type:'house'});
 const [restorationReason,setRestorationReason]=useState('');
 const [cessationReason,setCessationReason]=useState(''),[loading,setLoading]=useState(false);
 const params=new URLSearchParams(location.search),screen=params.get('screen'),scenario=params.get('scenario');
 const data={enrolled:true,configured:true,inventoryQuantity:12,billedQuantity:12,status:'active',entitlement:{state:'active'},cancelAtPeriodEnd:false,
   inventory:Array.from({length:12},(_,i)=>({key:`unit:${i}`,label:`Example residence · Unit ${i+1}`}))};
 if(screen==='customer-comp'){return <CustomerComplimentary request={pilotRequest}/>;}
 if(screen==='customer-comp-owner'){return <ManagementSubscriptionView data={{mode:'customer_complimentary',status:scenario==='ended'?'ended':'complimentary'}}/>;}
 if(screen==='annual-setup-journey'){return <AnnualPaymentsFixture setupJourney/>;}
 if(screen==='annual'||screen==='annual-owner'||screen==='annual-proof'){return <AnnualPaymentsFixture owner={screen==='annual-owner'} journey={screen==='annual-proof'} scenario={scenario}/>;}
 if(screen==='issuers'){return <MarketInvoiceIssuers request={issuerRequest}/>;}
 if(screen==='collectors'){return <MarketSandboxCollectors request={collectorRequest}/>;}
 if(screen==='subscription'){
  if(scenario){Object.assign(data,{inventoryQuantity:1,billedQuantity:2,pendingQuantity:1,paidThrough:'2026-12-06T12:00:00.000Z',inventory:[data.inventory[0]]});}
  if(scenario?.startsWith('bn-')){
    const quantity=scenario==='bn-empty'?0:2;
    Object.assign(data,{mode:'sandbox',market:'BN',status:'pending',billedQuantity:0,pendingQuantity:null,paidThrough:null,
      inventoryQuantity:quantity?1:0,inventory:quantity?data.inventory:[],proposedInventoryQuantity:quantity,inventoryHash:'b'.repeat(64),
      checkoutQuote:scenario==='bn-unpriced'&&!notice?null:{currency:'BND',perDwellingMinor:1000,quantity,totalMinor:1000*quantity}});
    if(scenario==='bn-resume'||scenario==='bn-stale'){
      data.pendingOperation={kind:'checkout',id:'previous-checkout',payload:{inventoryHash:scenario==='bn-resume'?data.inventoryHash:'previous-inventory'}};
    }
  }
  if(scenario==='lk-checkout-price'){Object.assign(data,{status:'pending',billedQuantity:0,pendingQuantity:null,proposedInventoryQuantity:2,
    checkoutRenewalTerms:{excessRateBasisPoints:200,includedRentMinor:2500000},checkoutBaseFee:{version:2,effectiveAt:'2026-11-27T04:30:00.000Z',currency:'LKR',perDwellingMinor:150000}});}
  if(scenario==='lk-live-renewal'){
    const periodEnd=Date.UTC(2027,0,4,4,30)/1000;
    const ending=sessionStorage.getItem('fixture-live-renewal')==='ending';
    Object.assign(data,{mode:'live',checkoutOpen:false,baseMinor:150000,invoices:[],paidThrough:new Date(periodEnd*1000).toISOString(),
      renewal:{state:ending?'ending':'renewing',orderId:'11111111-1111-4111-8111-111111111111',periodEnd,endsAt:ending?periodEnd:null}});
  }
  if(scenario==='lk-live-review'){Object.assign(data,{mode:'live',marketCheckout:true,status:'pending',checkoutOpen:true,inventoryQuantity:2,baseMinor:150000,discountMinor:0,firstTotalMinor:300000,invoices:[]});}
  if(['cessation-grace','cessation-trial'].includes(scenario)){Object.assign(data,{status:scenario==='cessation-grace'?'past_due':'trialing',entitlement:{state:scenario==='cessation-grace'?'grace':'payment_pending'},pendingQuantity:null});}
  if(scenario==='cessation-grace'){data.inventoryQuantity=2;data.inventory=[data.inventory[0],{key:'unit:2',label:'Second example residence'}];}
  if(scenario==='restore-ending'){data.cancelAtPeriodEnd=true;data.entitlement={state:'ending'};data.pendingQuantity=0;}
  if(scenario==='restore-complimentary'){data.entitlement={state:'complimentary'};}
  if(scenario==='restore-additional'){data.billedQuantity=1;data.pendingQuantity=null;}
  if(scenario==='cessation-local'){data.entitlement={state:'complimentary'};}
  if(scenario==='applied'){Object.assign(data,{billedQuantity:1,pendingQuantity:null});}
  if(scenario==='cancelled'){data.cancelAtPeriodEnd=true;}
  if(scenario==='missing-date'){data.paidThrough=null;}
  if(scenario==='invalid-date'){data.paidThrough='invalid';}
  if(['zero-preview','zero-ending'].includes(scenario)){Object.assign(data,{inventoryQuantity:0,inventory:[],pendingQuantity:null});}
  if(scenario==='zero-ending'){Object.assign(data,{cancelAtPeriodEnd:true,pendingQuantity:0,entitlement:{state:'ending'}});}
  if(scenario==='interrupted-cancellation'){data.pendingOperation={id:'fixture-interrupted',kind:'cancellation',payload:{cancelAtPeriodEnd:true}};}
  if(scenario?.startsWith('reactivation-')){Object.assign(data,{status:'canceled',entitlement:{state:'read_only'},reactivationAvailable:true,inventoryQuantity:1,billedQuantity:1,inventory:[data.inventory[0]]});}
  if(['staged-stock','staged-stock-failure'].includes(scenario)){Object.assign(data,{enrolled:false,stagingEnabled:true,inventoryQuantity:0,billedQuantity:0,status:'not_enrolled',inventory:[],
    pendingStock:[{id:'staged-home',kind:'property',label:'Prepared home'}],proposedInventoryQuantity:1});}
  if(scenario?.startsWith('split-')){Object.assign(data,{splitEnabled:true,pendingQuantity:null,inventoryQuantity:1,billedQuantity:1,inventory:[{key:'property:split',propertyId:'11111111-1111-4111-8111-111111111111',unitId:null,label:'Retained family home'}]});}
  const quantityPreview=scenario==='zero-preview'?{previewId:'fixture-preview',from:2,to:0,timing:'cancel_at_renewal',nextInvoiceTotalMinor:null,currency:'usd'}:null;
  const cessation=scenario?.startsWith('cessation-')?{label:'Example residence',propertyId:'11111111-1111-4111-8111-111111111111',unitId:null,inventoryHash:'a'.repeat(64),remainingManagedDwellings:0,timing:scenario==='cessation-local'?'unchanged':'cancel_at_renewal',eligible:scenario!=='cessation-blocked',blockers:scenario!=='cessation-blocked'?[]:[{code:'TENANCY_OPEN',message:'Close or cancel the remaining tenancy/agreement work.',count:1}]}:null;
  if(cessation&&['cessation-grace','cessation-trial'].includes(scenario)){Object.assign(cessation,{cleanupMode:scenario==='cessation-grace'?'grace':'trial',remainingManagedDwellings:scenario==='cessation-grace'?1:0,timing:scenario==='cessation-grace'?'future_invoices':'cancel_at_renewal'});}
  const restoration=scenario?.startsWith('restore-')?{label:'Retained residence',propertyId:'11111111-1111-4111-8111-111111111111',unitId:null,inventoryHash:'a'.repeat(64),to:2,timing:scenario==='restore-additional'?'prorated_next_invoice':scenario==='restore-ending'?'paid_capacity':scenario==='restore-complimentary'?'unchanged':'next_renewal'}:null;
  const reactivation=scenario?.startsWith('reactivation-')?{controlId:null,reviewHash:'a'.repeat(64),quantity:1,currency:'lkr',amountMinor:150000,
    dues:scenario==='reactivation-dues'?[{currency:'lkr',amountMinor:300000}]:[]}:null;
  if(restoration){data.restorationEnabled=true;data.ceasedStock=[{id:'ceased-home',propertyId:restoration.propertyId,unitId:null,label:'Retained residence'}];}
  return <ManagementSubscriptionView data={data} preview={quantityPreview} notice={notice} loading={loading} reactivation={reactivation}
    restoration={restoration} restorationReason={restorationReason} onRestorationReason={setRestorationReason}
    stockDraft={stockDraft} onStockDraftChange={setStockDraft} cessation={cessation} cessationReason={cessationReason} onCessationReason={setCessationReason}
    onAction={async(kind,payload,resumeId)=>{
      if(kind==='cancel-renewal'){sessionStorage.setItem('fixture-live-renewal','ending');window.cancelledTerm=payload;}
      if(kind==='checkout'){window.checkoutAttempt={payload,resumeId};}
      if(scenario==='staged-stock-failure'&&kind==='stock/prepare'){
        window.stockAttempts=[...(window.stockAttempts||[]),payload];setLoading(true);
        setTimeout(()=>{setLoading(false);setNotice('Please retry your prepared addition.');},100);return false;
      }
      setNotice(`Fixture action: ${kind}`);
      if(kind==='stock/split-preview'){return {to:2,from:1,mode:scenario==='split-complimentary'?'complimentary':'active',inventoryHash:'a'.repeat(64)};}
      if(kind==='stock/split'){window.splitPayload=payload;return {splitCompleted:true};}
    }} onReload={()=>setNotice('Billing status refreshed.')}/>;
 }
 if(screen==='local-pricing'){
  const previewFee=()=>setPreview({currency:'LKR',quantity:2,monthlyTotalMinor:170000,
    lines:[{key:'vacant',label:'Vacant fixture',rentBasis:'vacant',monthlyRentMinor:0,monthlyFeeMinor:10000},
      {key:'leased',label:'Active fixture',rentBasis:'active_agreement',monthlyRentMinor:10000000,monthlyFeeMinor:160000}]});
  const version={id:'synthetic-lkr-v2',market:'LK',version:2,status:'draft',rules:{billingCurrency:'LKR',baseFeeMinor:10000,
    rentCurrency:'LKR',includedRentMinor:2500000,effectiveAt:'2026-11-27T00:00:00.000Z'}};
  const published={id:'current-lk',market:'LK',version:1,status:'sandbox_published',rules:{...version.rules,
    baseFeeMinor:150000,excessPolicy:'agreed_rent_excess',excessRateBasisPoints:200,effectiveAt:'2026-11-27T00:00:00.000Z'}};
  const later={...published,id:'future-lk',version:3,rules:{...published.rules,baseFeeMinor:200000,effectiveAt:'2099-01-01T00:00:00.000Z'}};
  const brunei={...later,id:'future-bn',market:'BN',rules:{...later.rules,billingCurrency:'USD',rentCurrency:'BND'}};
  return <ManagementPricingView {...{form,setForm,quantity,setQuantity,preview,previewWorkspace,notice}} ready versions={[later,version,brunei,published]}
    complimentary={<ManagementComplimentaryView workspaces={[]} onSelect={()=>{}}/>}
    billingSetup={<><MarketInvoiceIssuers request={issuerRequest}/><MarketSandboxCollectors request={collectorRequest}/></>}
    onPreviewWorkspace={setPreviewWorkspace} onPreviewVersion={previewFee} onPublish={id=>setNotice('Synthetic publication selected: '+id)}
    enrollment={{workspaces:[{id:'fixture',name:'Example test workspace'}],value:{},update:()=>{},submit:()=>{}}}
    onPreview={previewFee} onSave={e=>{e.preventDefault();setNotice('Fixture draft saved.');return true;}} onReload={()=>{}}/>;
 }
 if(screen==='complimentary'){return <><h1 className="mx-auto max-w-6xl p-6 text-3xl font-semibold">Management access</h1><ManagementComplimentaryView
  workspaces={[{id:'fixture',name:'Example test workspace'}]} tenantId="fixture" status={{version:1,mode:null,entitlement:{state:'payment_pending'}}}
  mode={compMode} expiry={expiry} note={note} notice={notice} onSelect={()=>{}} onMode={setCompMode} onExpiry={setExpiry} onNote={setNote}
  onSave={()=>setNotice(`Fixture access saved: ${compMode}`)} onReload={()=>{}}/></>;}
 return <ManagementPricingView form={form} setForm={setForm} quantity={quantity} setQuantity={setQuantity} preview={preview} notice={notice} ready
  versions={[{id:'fixture',market:'LK',version:1,status:'draft',rules:{baseFeeMinor:500,includedRentMinor:null,rentCurrency:'LKR',effectiveAt:null}}]}
  onPreview={()=>setPreview({quantity:Number(quantity),monthlyBaseMinor:Math.round(Number(form.baseFee)*100)*Number(quantity),currency:form.billingCurrency,ready:false})}
  onSave={e=>{e.preventDefault();setNotice('Fixture draft saved.');}} onPublish={()=>setNotice('Fixture publication selected.')} onReload={()=>{}}/>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
