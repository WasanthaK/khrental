import React from 'react';
import AnnualPaymentRegister from '../../../src/components/admin/AnnualPaymentRegister';
import {ManagementSubscriptionView} from '../../../src/pages/ManagementSubscription';

const workspace={id:'11111111-1111-4111-8111-111111111111',name:'Bandar test workspace'};
let price=null;
const invoices=[],receipts=[];
const request=async(path,options)=>{
  if(path.endsWith('/workspaces')){return [workspace];}
  if(path.includes('/prices/')&&!options){return {price};}
  const body=options?.body;
  if(path.endsWith('/prices')){price={...body,id:'price-demo',version:1};return price;}
  const quote={quantity:1,baseMinor:12345,surchargeMinor:0,totalMinor:12345,periodStart:'2026-12-04',periodEnd:'2027-12-04',
    priceId:'price-demo',priceVersion:1,quoteHash:'test-hash',issuer:'Demo issuer',collector:'Demo agent',accountRef:'BN-TEST',currency:'BND'};
  if(path.endsWith('/invoices')){invoices.push({...quote,...body,market:'BN',id:'invoice-demo',receivedMinor:0});return {};}
  if(path.endsWith('/receipts')){receipts.push({...body,id:'receipt-'+(receipts.length+1)});invoices[0].receivedMinor+=body.amountMinor;return {};}
  return {invoices:[...invoices],receipts:[...receipts],quote:invoices.length?null:quote};
};
export default function AnnualPaymentsFixture({owner=false}){
  if(owner){return <ManagementSubscriptionView data={{mode:'annual_sandbox',status:'active',paidThrough:'2027-12-04',
    invoices:[{id:'invoice-demo',issuer:'Sample issuer',collector:'Sample agent',invoiceRef:'TEST-INV-1',currency:'BND',quantity:1,
      baseMinor:12345,surchargeMinor:0,totalMinor:12345,receivedMinor:12345,periodStart:'2026-12-04',periodEnd:'2027-12-04'}],
    receipts:[{id:'receipt-demo',invoiceId:'invoice-demo',amountMinor:12345,settledOn:'2026-12-04'}]}}/>;}
  return <AnnualPaymentRegister workspaces={[workspace]} market="BN" request={request}/>;
}
