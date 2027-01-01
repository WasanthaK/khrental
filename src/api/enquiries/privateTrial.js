// Only the existing verified private group may reach this adapter. The ordinary
// transitions run against fictional terms. No tenant, invoice or provider handles.
import {exact,guard} from './coordination.js';
import {advanceHandover,handoverView} from './homeHandover.js';

export const trialHomes=['home3','home4'];

function context(track,route,flow) {
  const state=track.keys?.[route]??{};
  const facts={
    agreement:track.home+'/'+route,title:'Practice',required:flow.firstRentBeforeKeys,
    rent:flow.rent,deposit:flow.deposit,paper:route==='notary',fee:50000,
    ready:flow.signed.length===2&&flow.proof&&flow.receipts.includes('checkDeposit')&&
      (!flow.firstRentBeforeKeys||flow.receipts.includes('checkRent'))
  };
  return {facts,state};
}

// The practice paper reviewer already checked the complete copy. Do not
// ask either party to sign again. Use the SQL clock for each key action.
export function recordPrivateKeys(track,route,flow,role,now) {
  const {facts,state}=context(track,route,flow);
  const giving=flow.next.action==='giveKeys';
  guard(facts.ready&&(!facts.paper||flow.copyAccepted),409);
  if (giving&&facts.paper) {state.copyAccepted=now;}
  const {revision}=handoverView(facts,state,role,now);
  const command=giving?{action:'giveKeys',data:{complete:true}}:role==='renter'?
    {action:'receiveKeys',data:{received:true}}:{action:'confirmHandover',data:{fee:facts.fee}};
  const updated=advanceHandover(facts,state,role,{revision,...command},now);
  track.keys??={};
  track.keys[route]=updated;
}

export function privateTrialView(track,route,flow,role,now) {
  if (role!=='owner'||flow.next||!trialHomes.includes(track.home)) {return;}
  const {facts,state}=context(track,route,flow);
  guard(state.handed,409);
  const {trial,revision}=handoverView(facts,state,role,now);
  return {trial,revision};
}

export function decidePrivateTrial(track,command,flow,role,now) {
  exact(command,['action','mode','version','route','decision','revision','data']);
  const {route,decision,revision,data}=command;
  guard(role==='owner');
  guard(!flow.next&&track.keys?.[route]?.handed,409);
  guard(['startTrial','declineTrial'].includes(decision),400);
  const {facts,state}=context(track,route,flow);
  guard(handoverView(facts,state,role,now).trial?.status==='offered',409);
  track.keys[route]=advanceHandover(facts,state,role,{action:decision,revision,data},now);
}
