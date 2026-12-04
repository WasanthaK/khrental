import React,{useState} from 'react';
import AnnualBankSetup from '../../../src/components/admin/AnnualBankSetup';
import AnnualPaymentRegister from '../../../src/components/admin/AnnualPaymentRegister';
import {ManagementSubscriptionView} from '../../../src/pages/ManagementSubscription';

const workspace={id:'11111111-1111-4111-8111-111111111111',name:'Bandar test workspace'};
let price=null;
const destinations={};
const invoices=[],receipts=[],proofs=[];
const request=async(path,options)=>{
  if(path.includes('/destinations/')){
    const market=path.split('/').at(-1);
    if (!options){return {destination:destinations[market]||null};}
    const destination={...options.body,market,enabled:true,version:(destinations[market]?.version||0)+1};
    destinations[market]=destination;
    return destination;
  }
  if(path.endsWith('/proofs')){return proofs.filter(p=>p.status==='pending').map(p=>({...p,tenantId:workspace.id,workspace:workspace.name,invoiceRef:invoices[0].invoiceRef}));}
  if(options?.method==='PUT'){
    const id=path.split('/').pop();
    proofs.unshift({id,invoiceId:invoices[0].id,status:'pending',mediaType:options.body.type});
    return {id};
  }
  if(path.endsWith('/return')){
    Object.assign(proofs.find(p=>p.id===path.split('/').at(-2)),{status:'returned',reviewNote:options.body.reason});return {};
  }
  if(path.endsWith('/workspaces')){return [workspace];}
  if(path.includes('/prices/')&&!options){return {price};}
  const body=options?.body;
  if(path.endsWith('/prices')){price={...body,id:'price-demo',version:1};return price;}
  const quote={quantity:1,baseMinor:12345,surchargeMinor:0,totalMinor:12345,periodStart:'2026-12-04',periodEnd:'2027-12-04',
    priceId:'price-demo',priceVersion:1,quoteHash:'test-hash',issuer:'Demo issuer',collector:'Demo agent',accountRef:'BN-TEST',currency:'BND'};
  if(path.endsWith('/invoices')){invoices.push({...quote,...body,market:'BN',id:'invoice-demo',receivedMinor:0,paymentInstructions:destinations.BN});return {};}
  if(path.endsWith('/receipts')){if(body.proofId){proofs.find(p=>p.id===body.proofId).status='matched';}receipts.push({...body,id:'receipt-'+(receipts.length+1)});invoices[0].receivedMinor+=body.amountMinor;return {};}
  return {invoices:[...invoices],receipts:[...receipts],proofEnabled:true,proofs:[...proofs],quote:invoices.length?null:quote};
};
export default function AnnualPaymentsFixture({owner=false,journey=false,setupJourney=false,scenario}){
  const [role,setRole]=useState('owner'),[,refresh]=useState(0);
  if(setupJourney){
    return <><nav aria-label="Test journey">
      <button onClick={()=>setRole('setup')}>Configure payment methods</button>
      <button onClick={()=>setRole('admin')}>Open payment register</button>
      <button onClick={()=>setRole('owner')}>View as owner</button>
    </nav>
    {role==='setup'?<AnnualBankSetup initialMarket="BN" request={request}/>:role==='admin'?
      <AnnualPaymentRegister workspaces={[workspace]} market="BN" request={request}/>:
      <ManagementSubscriptionView proofsOnly tenantId={workspace.id} proofRequest={request} onReload={()=>refresh(r=>r+1)}
        data={invoices.length?{mode:'annual_sandbox',status:invoices[0].totalMinor===invoices[0].receivedMinor?'active':'payment_pending',
          proofEnabled:true,proofs,invoices,receipts}:{enrolled:false}}/>}</>;
  }
  if(journey){
    if(!invoices.length){invoices.push({id:'test-invoice',invoiceRef:'QA-ANNUAL',issuer:'Sample issuer',collector:'Sample agent',accountRef:'BN-TEST',currency:'BND',quantity:1,baseMinor:10000,surchargeMinor:0,totalMinor:10000,receivedMinor:0,periodStart:'2026-12-04',periodEnd:'2027-12-04'});}
    const paid=invoices[0].receivedMinor===10000;
    return <><button onClick={()=>setRole(role==='owner'?'admin':'owner')}>{role==='owner'?'Switch to admin fixture':'Switch to owner fixture'}</button>
      {role==='owner'?<ManagementSubscriptionView tenantId={workspace.id} proofRequest={request} onReload={()=>refresh(r=>r+1)}
        data={{mode:'annual_sandbox',status:paid?'active':'payment_pending',proofEnabled:true,proofs,invoices,receipts}}/>:
        <AnnualPaymentRegister workspaces={[workspace]} market="BN" request={request}/>}</>;
  }
  if(owner){
    const pricing = {currency:'BND',baseMinor:12345,surchargeMinor:0,rateBps:0,thresholdMinor:null};
    if (scenario==='lk-above' || scenario==='lk-at-threshold') {
      Object.assign(pricing,{currency:'LKR',baseMinor:1800000,surchargeMinor:scenario==='lk-above'?120000:0,rateBps:200,thresholdMinor:2500000});
    }
    const totalMinor=pricing.baseMinor+pricing.surchargeMinor;
    return <ManagementSubscriptionView data={{mode:'annual_sandbox',status:'active',paidThrough:'2027-12-04',
      invoices:[{...pricing,id:'invoice-demo',issuer:'Sample issuer',collector:'Sample agent',invoiceRef:'TEST-INV-1',quantity:1,
        totalMinor,receivedMinor:totalMinor,periodStart:'2026-12-04',periodEnd:'2027-12-04'}],
      receipts:[{id:'receipt-demo',invoiceId:'invoice-demo',amountMinor:totalMinor,settledOn:'2026-12-04'}]}}/>;
  }
  return <AnnualPaymentRegister workspaces={[workspace]} market="BN" request={request}/>;
}
