import {newLetting,runLetting} from './brokerJourney.js';
import {exact,guard} from './coordination.js';

// A fixed, fictional case. No client-supplied media, parties, dates, terms or evidence.
const day=86400000;
const start=Date.UTC(2027,0,1);
const routes=['simple','notary'];
function scenario(route) {
  return [
    ['owner','invite',{fee:50000,endAt:start+30*day,agree:true}],
    ['broker','acceptWork',{agree:true}],['broker','prepareAdvert',{rent:50000,channel:'both'}],
    ['broker','publish'],['broker','bookVisit',{at:start+day}],['broker','inviteApplicant',{consent:true}],
    ['renter','apply',{consent:true}],['broker','recommend'],['owner','issue',{until:start+7*day}],
    ['renter','counter',{rent:48000}],['broker','relay'],['owner','issue',{until:start+7*day}],
    ['renter','acceptOffer'],['broker','removeAdverts'],['broker','prepareDraft',{limit:2500,route}],
    ['owner','shareDraft'],['renter','approveDraft'],['broker','scheduleSigning',{at:start+2*day}],
    ['owner','sign',{version:1,confirm:true}],['renter','sign',{version:1,confirm:true}],
    ...(route==='notary'?[['owner','returnCopy'],['reviewer','missingPage'],['owner','returnCopy'],['reviewer','acceptCopy']]:[]),
    ['renter','provideSlips'],['owner','checkDeposit'],['owner','checkRent'],['owner','giveKeys'],
    ['renter','confirmKeys'],['owner','confirmKeys']
  ];
}

export const emptyPractice=()=>({simple:0,notary:0,examples:{simple:0,notary:0}});
function replay(route,count,example) {
  const steps=scenario(route);
  guard(Number.isInteger(count)&&count>=0&&count<=steps.length,409);
  let state=newLetting(start);
  const history=[];
  for (const [actor,action,data={}] of steps.slice(0,count)) {
    const now=action==='inviteApplicant'?start+day:action==='sign'?start+2*day:state.changedAt;
    state=runLetting(state,actor,{action,revision:state.revision,data},now).state;
    // The sample appointment includes the original price and advert permission.
    if (action==='prepareAdvert') {
      guard(state.rent===50000&&state.phase==='permission',409);
      state=runLetting(state,'owner',{action:'approveAdvert',revision:state.revision,data:{}},now).state;
    }
    history.push({actor,action,automated:example||actor==='reviewer'});
  }
  const [actor,action]=steps[count]||[];
  const done=count===steps.length;
  if (done) {
    guard(state.phase==='closed'&&state.signed.length===2&&state.confirmed.length===2&&
      state.receipts.length===2&&state.proof?.length===2&&state.fees[0]?.status==='due'&&
      (route==='simple'||state.copyAccepted),409);
  }
  return {next:done?null:{actor,action},history,total:steps.length,rent:state.rent,deposit:state.deposit,
    signed:state.signed,copyAccepted:!!state.copyAccepted,proof:!!state.proof,
    receipts:state.receipts,confirmed:state.confirmed,commissionDue:state.fees[0]?.status==='due'};
}

export function practiceView(progress) {
  return Object.fromEntries(routes.map(route=>[route,{
    group:replay(route,progress[route],false),example:replay(route,progress.examples[route],true)
  }]));
}

export function advancePractice(progress,body,role,version) {
  exact(body,['action','route','mode','version']);
  const {route,mode}=body;
  guard(body.action==='privateTest'&&routes.includes(route)&&['act','step','finish'].includes(mode),400);
  guard(body.version===version,409);
  const example=mode!=='act';
  const track=example?progress.examples:progress;
  const {next,total}=replay(route,track[route],example);
  guard(next,409);
  if (!example) {guard(next.actor===role);}
  track[route]=mode==='finish'?total:track[route]+1;
  // Only the fictional paper-copy reviewer is automated in the three-person track.
  if (!example&&scenario(route)[track[route]]?.[0]==='reviewer') {track[route]++;}
  replay(route,track[route],example);
}
