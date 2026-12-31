import test from 'node:test';
import assert from 'node:assert/strict';
import {firstRentPeriod,checkFirstRentCredit,reconcileFirstRent,allocationReview,checkRentPeriod} from '../src/api/platform/firstRentCredit.js';
import {normalizeIssuedInvoicePdf} from '../src/api/platform/issuedInvoicePdf.js';

const lease={startdate:'2027-01-01',terms:'{"firstRentBeforeKeys":true}',rentamount:48000};
const event={id:'receipt-source',actor_user_id:'owner',metadata:JSON.stringify({amount:48000,combinedTotal:148000}),createdat:'2026-12-31'};
const invoice={id:'invoice',tenant_id:'tenant',agreementid:'lease',renteeid:'renter',propertyid:'home',billingperiod:'2027-01'};
test('Only the lease start month uses a confirmed first credit, independent of deposit',()=>{
  assert.equal(firstRentPeriod(lease,'2027-01'),true);
  assert.equal(firstRentPeriod(lease,'2027-02'),false);
  for(const terms of [null,{},'bad',{firstRentBeforeKeys:false}]){
    assert.equal(firstRentPeriod({...lease,terms},'2027-01'),false);
  }
  assert.equal(checkFirstRentCredit([event],48000,48000,48500),48000);
  for(const rows of [[],[event,event],[{...event,actor_user_id:null}],[{...event,metadata:'{"amount":47999}'}]]){
    assert.throws(()=>checkFirstRentCredit(rows,48000,48000,48000),{code:'FIRST_RENT_REVIEW'});
  }
  assert.throws(()=>checkFirstRentCredit([event],48000,23000,23000),{code:'FIRST_RENT_REVIEW'});
});
test('A retry uses one matching payment, with conflicting and reversed credits held for review',async()=>{
  const payments=[],logs=[];
  const query=async(tx,sql,p)=>{
    assert.equal(p.tenant,'tenant');
    if(sql.includes('FROM agreements')){return [lease];}
    if(sql.includes('FROM tenancy_lifecycle_events')){return [event];}
    if(sql.includes('FROM payments')){return payments;}
    if(sql.includes('INSERT INTO payments')){
      payments.push({id:'payment',invoiceid:p.invoice,amount:p.amount,status:'verified',transactionreference:p.reference,
        propertyid:p.property,renteeid:p.renter,verified_by:p.actor});
      return payments;
    }
    logs.push(p);return [];
  };
  const run=()=>reconcileFirstRent({},query,invoice,[{component_type:'rent',amount:48000}],48200);
  assert.equal((await run()).amount,48000);
  assert.equal((await run()).amount,48000);
  assert.equal(payments.length,1);assert.equal(logs.length,1);
  for(const [key,value] of [['status','voided'],['invoiceid','different'],['amount',100000],['renteeid','different']]){
    const old=payments[0][key];payments[0][key]=value;
    await assert.rejects(run(),{code:'FIRST_RENT_REVIEW'});payments[0][key]=old;
  }
});
test('The issued document only asks for the remaining amount',()=>{
  const make=amount=>normalizeIssuedInvoicePdf({invoice:{...invoice,status:'paid',firstRentPaid:48000,totalamount:amount},
    components:[{amount,component_type:'rent',description:'Test rent'}]});
  assert.equal(make(48000).settled,true);
  assert.equal(make(48000).total,'LKR 0.00');
  assert.equal(make(48200).total,'LKR 200.00');
  assert.throws(()=>make(47000));
});

test('Partial months require a recorded owner decision, preserve cents and hold later periods',async()=>{
  const agreement={...lease,id:'lease',startdate:'2027-01-16',enddate:'2027-12-31'};
  const review=allocationReview(agreement,[event],[]);
  assert.deepEqual([review.first,review.balance,review.approved],[24774.19,23225.81,false]);
  assert.equal(checkRentPeriod(agreement,'2027-03'),true);
  const decision={actor_user_id:'owner',metadata:JSON.stringify({...review,approved:true})};
  assert.equal(allocationReview(agreement,[event],[decision]).approved,true);
  assert.equal(allocationReview({...agreement,startdate:'2027-01-17'},[event],[decision]).approved,false);
  assert.equal(allocationReview(agreement,[event,event],[decision]).approved,false);
  assert.equal(allocationReview({...agreement,enddate:'2027-01-29'},[event],[]).canSplit,false);
  const query=async(tx,sql)=>{
    if(sql.includes('FROM agreements')){return [agreement];}
    if(sql.includes('first_rent_confirmed')){return [event];}
    return [];
  };
  for(const billingperiod of ['2027-01','2027-02','2027-03']){
    await assert.rejects(reconcileFirstRent({},query,{...invoice,billingperiod},[{component_type:'rent',amount:48000}],48000),
      {code:'FIRST_RENT_REVIEW'});
  }
});
