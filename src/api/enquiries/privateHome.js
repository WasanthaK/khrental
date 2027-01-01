// A sealed example for the existing private roster. No database adapter, live
// listing, stored contact, dispatch, signer, invoice or payment provider.
import {practiceDate,practiceTerm} from './privateDates.js';
import {trialHomes} from './privateTrial.js';
import {change,exact,guard,project} from './coordination.js';
import {checkFirstRentCredit,firstRentPeriod} from '../platform/firstRentCredit.js';
import {calculateOutstandingBalance,calculateVerifiedPaymentTotal} from '../platform/billingLifecycle.js';

export const homeRuns=['home1','home2',...trialHomes];
const forms={invite:'appoint',acceptWork:'acceptHome',approveAdvert:'publishHome',enquire:'consent'};

export function validateHomeStep(command,next) {
  const form=forms[next.action];
  if (!form) {
    guard(command.mode!=='home',409);
    if(next.action==='issue'){guard(typeof command.firstRentBeforeKeys==='boolean',400);}
    return;
  }
  exact(command,['action','mode','route','version','step','confirmed']);
  guard(command.mode==='home'&&command.step===form&&command.confirmed===true,400);
}

// A second enquiry, deliberately independent of the home being let. The real
// coordination policy decides who can refuse or approve a replacement.
const at=Date.UTC(2027,0,3);
const facts={authorised:true,enquiry:'pending',name:'Anu'};
const original={status:'accepted',revision:1,start:at-1,end:at+86400000,fee:50000,
  profile:'10000000-0000-4000-8000-000000000001'};
function replacement(decision) {
  let state=original;
  function apply(role,action,data) {
    const {revision}=project(facts,state,role,at);
    state=change(facts,state,role,{action,data,revision},at).state;
  }
  if(decision) {
    apply('owner','replace',{broker:'10000000-0000-4000-8000-000000000002',
      start:null,end:at+86400000,fee:50000,agree:true});
    if(decision!=='replace'){apply('renter',decision,{});}
  }
  return state;
}

export function decideReplacement(track,command,role) {
  exact(command,['action','mode','route','version','step']);
  const {route,step}=command;
  const prior=track.replacement?.[route];
  guard((!prior&&role==='owner'&&step==='replace')||
    (prior==='replace'&&role==='renter'&&['keepOwner','allowBroker'].includes(step)),409);
  replacement(step);
  track.replacement??={};
  track.replacement[route]=step;
}

export function privateAccount(track,route,state,role) {
  if(!['owner','renter'].includes(role)){return {};}
  const decision=track.replacement?.[route];
  const candidate=project(facts,replacement(decision),role,at);
  const ref='TEST-'+track.home.toUpperCase()+'-'+route.toUpperCase();
  // Bill the month in the approved draft even if handover crosses a month boundary.
  const dates=track.dates?.[route];
  const {start}=practiceTerm(dates?.prepareDraft);
  const rent=state.rent;
  const period=start.slice(0,7);
  const dueBeforeKeys=firstRentPeriod({startdate:start,terms:{firstRentBeforeKeys:state.firstRentBeforeKeys}},period);
  guard(state.receipts.filter(v=>v==='checkDeposit').length===1&&state.proof.includes('DP-300'),409);
  const payments=[];
  const receipts=[];
  if(state.receipts.includes('checkRent')) {
    guard(dueBeforeKeys&&state.receipts.filter(v=>v==='checkRent').length===1&&
      state.proof.length===2&&state.proof.includes('TX-301'),409);
    const createdat=dates?.checkRent==null?'2027-01-04':practiceDate(dates.checkRent);
    const event={id:ref,actor_user_id:'owner',createdat,metadata:{amount:rent}};
    const amount=checkFirstRentCredit([event],state.accepted.rent,rent,rent);
    payments.push({status:'verified',amount});
    receipts.push({id:ref,receipt_number:ref,amount,issued_at:event.createdat});
  } else {guard(!dueBeforeKeys&&state.proof.length===1,409);}
  return {
    account:{total:rent,period,receipts,legacyDate:receipts.length>0&&dates?.checkRent==null,
      credited:calculateVerifiedPaymentTotal(payments),
      outstanding:calculateOutstandingBalance(rent,payments)},
    replacement:{decision:decision||null,choices:role==='renter'?candidate.actions:[]}
  };
}
