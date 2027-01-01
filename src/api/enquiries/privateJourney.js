import {createHash} from 'node:crypto';
import {trialHomes,privateTrialView,decidePrivateTrial,recordPrivateKeys} from './privateTrial.js';
import {homeRuns,validateHomeStep,decideReplacement,privateAccount} from './privateHome.js';
import {advanceFee,commissionCommand,feeView} from './privateCommission.js';
import {newLetting,runLetting} from './brokerJourney.js';
import {draftTerms,nextTerm,resolvePrivateDraft} from './privateDraft.js';
import {exact,guard} from './coordination.js';

// The internal replay clock preserves relative deadlines even when users practise
// several days of tasks in minutes. Display dates come from saved server instants.
const day=86400000;
const start=Date.UTC(2027,0,1);
const routes=['simple','notary'];
function scenario(route,withLink,{earlier=0,changes=[]}={},rules=[],home=false) {
  // Previous practice runs and the automated example used both receipts.
  const offer=index=>['owner','issue',{until:start+7*day,firstRentBeforeKeys:rules[index]??true}];
  const reviews=[];
  const prepare=limit=>['broker','prepareDraft',{limit,route}];
  const share=['owner','shareDraft'];
  // Keep earlier activity on file without inventing a review of previously hidden text.
  for(const step of [['owner','earlierShare'],['renter','earlierApproval'],['broker','earlierSchedule']].slice(0,earlier)) {
    reviews.push(step);
  }
  let limit=2500;
  for(const {by,choice} of changes) {
    if(by==='renter') {reviews.push(share);}
    reviews.push([by,by==='owner'?'returnDraft':'correct',{},choice]);
    if(choice==='repairs') {limit=nextTerm(choice,limit);}
    reviews.push(prepare(limit));
  }
  const version=changes.length+1;
  return [
    ['owner','invite',{fee:50000,endAt:start+30*day,agree:true}],
    ['broker','acceptWork',{agree:true}],['broker','prepareAdvert',{rent:50000,channel:'both'}],
    ...(home?[['owner','approveAdvert']]:[]),['broker','publish'],...(withLink?[['renter','enquire']]:[]),
    ['broker','bookVisit',{at:start+day}],['broker','inviteApplicant',{consent:true}],
    ['renter','apply',{consent:true}],['broker','recommend'],offer(0),
    ['renter','counter',{rent:48000}],['broker','relay'],offer(1),
    ['renter','acceptOffer'],['broker','removeAdverts'],prepare(2500),...reviews,
    share,['renter','approveDraft'],['broker','scheduleSigning',{at:start+2*day}],
    ['owner','sign',{version,confirm:true}],['renter','sign',{version,confirm:true}],
    ...(route==='notary'?[['owner','returnCopy'],['reviewer','missingPage'],['owner','returnCopy'],['reviewer','acceptCopy']]:[]),
    ['renter','provideSlips'],['owner','checkDeposit'],...(rules[1]===false?[]:[['owner','checkRent']]),['owner','giveKeys'],
    ['renter','confirmKeys'],['owner','confirmKeys']
  ];
}

export const emptyPractice=()=>({simple:0,notary:0,examples:{simple:0,notary:0}});
// Older runs have no enquiry step. Never shift an existing turn or invent a past enquiry.
const examples=(progress,route)=>progress.linkExamples?.[route]===undefined?progress.examples:progress.linkExamples;
function replay(route,track,example,role) {
  const count=track[route];
  const dates=track.dates?.[route];
  const withLink=count===0||track.adverts?.[route]===true;
  const original=scenario(route,withLink,{},[],track.home);
  const past=count-original.findIndex(([,action])=>action==='shareDraft');
  const review=track.reviews?.[route]??{earlier:!example&&past>0&&past<=3?past:0,changes:[]};
  const steps=scenario(route,withLink,review,track.rules?.[route],track.home);
  guard(Number.isInteger(count)&&count>=0&&count<=steps.length,409);
  let state=newLetting(start);
  const history=[];
  for (const [actor,action,data={},choice] of steps.slice(0,count)) {
    if (action.startsWith('earlier')) {
      history.push({actor,action,automated:false});
      continue;
    }
    const now=action==='inviteApplicant'?start+day:action==='sign'?start+2*day:state.changedAt;
    if (action==='enquire') {
      // Only this sample's fixed viewing enquiry, never a message or public lead.
      guard(state.phase==='visits'&&state.live&&actor==='renter',409);
    } else {
      state=runLetting(state,actor,{action,revision:state.revision,data},now).state;
    }
    // The sample appointment includes the original price and advert permission.
    if (action==='prepareAdvert'&&!track.home) {
      guard(state.rent===50000&&state.phase==='permission',409);
      state=runLetting(state,'owner',{action:'approveAdvert',revision:state.revision,data:{}},now).state;
    }
    const event={actor,action,automated:example||actor==='reviewer'};
    if (action==='scheduleSigning') {
      event.signingAt=dates?.scheduleSigning??state.signingAt;
      if (dates?.scheduleSigning==null) {event.legacyDate=true;}
    }
    // An earlier offer keeps its own rent when a later offer replaces it.
    if (action==='issue') {event.rent=state.rent;event.firstRentBeforeKeys=state.firstRentBeforeKeys;}
    if (action==='provideSlips') {event.depositOnly=state.firstRentBeforeKeys===false;}
    if (['prepareDraft','shareDraft','approveDraft','returnDraft','correct','sign'].includes(action)) {
      event.draftVersion=state.version;
    }
    if(choice) {event.choice=choice;}
    history.push(event);
  }
  const [actor,action]=steps[count]||[];
  const done=count===steps.length;
  if (done) {
    guard(state.phase==='closed'&&state.signed.length===2&&state.confirmed.length===2&&
      state.receipts.length===(state.firstRentBeforeKeys?2:1)&&state.proof?.length===state.receipts.length&&state.fees[0]?.status==='due'&&
      (route==='simple'||state.copyAccepted),409);
  }
  const fee=done?state.fees[0].fee:null;
  const commissions=done&&!(example&&!withLink)?feeView(track,route,example,role,fee):undefined;
  if (commissions?.group&&trialHomes.includes(track.home)) {
    // Only the visible fee history participates. A trial choice cannot change this task.
    commissions.group.revision=createHash('sha256')
      .update(JSON.stringify([track.home,route,role,commissions.group])).digest('hex');
  }
  const pending=state.phase==='draft'&&review.changes.length>0;
  const visible=state.version&&!pending&&(role!=='renter'||state.phase!=='ownerReview'||(review.earlier&&state.version===1));
  // A previously signed run does not attest to the new wording.
  const reviewed=state.phase==='ownerReview'||review.owner;
  const terms=draftTerms(review.changes);
  const resolved=!example&&state.version&&!pending?
    resolvePrivateDraft(state,review,dates?.prepareDraft,terms):undefined;
  if (resolved===null) {
    // Keep the history readable without presenting unverified text as signed.
    // Internal command replays have no viewer and must stop before any write.
    guard(role,409);
    return {approvalMismatch:true,history,total:steps.length,rent:state.rent,next:done?null:{actor,action}};
  }
  const draft=visible&&role!=='broker'&&reviewed?resolved?.draft:undefined;
  const latest=terms.change;
  const change=role==='renter'&&!draft&&latest?.by==='owner'?undefined:latest;
  const recheck=!!review.earlier&&state.version===1&&state.phase==='ownerReview';
  return {...(done&&track.home?privateAccount(track,route,state,role,resolved.term,terms.due):{}),
    firstRentBeforeKeys:state.firstRentBeforeKeys,draft,change,recheck,
    ...(!role?{review,legacyTerm:resolved?.legacyTerm}:{}),commissions,...(role?{}:{fee}),
    advertOpen:withLink&&!!state.live,legacy:!withLink,next:done?null:{actor,action},
    history,total:steps.length,rent:state.rent,deposit:state.deposit,
    ...(track.home&&role===actor&&['acceptWork','approveAdvert'].includes(action)&&dates?.invite!=null?
      {appointmentExpires:new Date(dates.invite+30*day).toISOString()}:{}),
    ...(action==='sign'?{signingAt:dates?.scheduleSigning??state.signingAt,legacyDate:dates?.scheduleSigning==null}:{}),
    ...(role==='owner'&&!example&&action==='confirmKeys'&&actor==='owner'?{closingFee:state.fee}:{}),
    requestedRent:state.requested??null,
    signed:state.signed,copyAccepted:!!state.copyAccepted,proof:!!state.proof,
    receipts:state.receipts,confirmed:state.confirmed,commissionDue:role==='renter'?undefined:done&&(!commissions||Object.values(commissions).some(view=>!view.receipt))};
}

// Independent replays per completed agreement. They share the group's
// roster, expiry and optimistic version, never its decisions or receipts.
const repeats=['run2','run3',...homeRuns];
function sample(progress,run) {
  return progress.runs?.[run]??{...emptyPractice(),...(homeRuns.includes(run)?{home:run}:{})};
}
export function practiceView(progress,role,now=Date.now()) {
  return Object.fromEntries(routes.map(route=>{
    const group=replay(route,progress,false,role);
    const views={group,example:replay(route,examples(progress,route),true,role)};
    if (!group.next) {
      for (const run of repeats) {
        const track=sample(progress,run);
        const flow=replay(route,track,false,role);
        const offer=!flow.approvalMismatch&&privateTrialView(track,route,flow,role,now);
        if (offer) {flow.management=offer;}
        views[run]=flow;
      }
    }
    return [route,views];
  }));
}

export function advancePractice(progress,body,role,version,now=Date.now()) {
  if (!Object.hasOwn(body??{},'run')) {return advanceTrack(progress,body,role,version,now);}
  const {run,...command}=body;
  guard(repeats.includes(run)&&routes.includes(command.route),400);
  guard(['act','review'].includes(command.mode)||(command.mode==='fee'&&command.kind==='group')||
    (homeRuns.includes(run)&&['home','replacement'].includes(command.mode))||
    (trialHomes.includes(run)&&command.mode==='trial'),400);
  guard(!replay(command.route,progress,false,role).next,409);
  const track=sample(progress,run);
  if(homeRuns.includes(run)) {
    guard(command.action==='privateTest'&&track.home===run,400);
    const flow=replay(command.route,track,false,role);
    guard(!flow.approvalMismatch,409);
    const {next}=flow;
    // The SQL row is locked and saved against its current version. These two
    // independent actions also carry the revision of the task the user saw.
    if (trialHomes.includes(run)&&['trial','fee'].includes(command.mode)) {
      guard(Number.isSafeInteger(command.version)&&command.version>0&&command.version<=version,409);
      if (command.mode==='trial') {return decidePrivateTrial(track,command,flow,role,now);}
      guard(!next,409);
      const fee=flow.commissions?.group;
      guard(fee);
      commissionCommand(command,role,version,fee.revision);
      track.fees=advanceFee(track,command.route,command,role,fee.amount,now);
      return;
    }
    guard(command.version===version,409);
    if(command.mode==='replacement') {
      guard(!next,409);
      decideReplacement(track,command,role);
      return;
    }
    guard(next||command.mode==='fee',409);
    if(next){validateHomeStep(command,next);}
    if(trialHomes.includes(run)&&['giveKeys','confirmKeys'].includes(next?.action)){
      advanceTrack(track,command,role,version,now);
      recordPrivateKeys(track,command.route,flow,role,now);
      return;
    }
  }
  if(command.mode==='home') {
    const {action,route}=command;
    const act={action,route,version,mode:'act'};
    advanceTrack(track,act,role,version,now);
    // Accepting and submitting the proposed advert is one broker form.
    if(command.step==='acceptHome'){advanceTrack(track,act,role,version,now);}
  } else {advanceTrack(track,command,role,version,now);}
  progress.runs??={};
  progress.runs[run]=track;
}

function advanceTrack(progress,body,role,version,now) {
  if (body?.mode==='fee') {
    commissionCommand(body,role,version);
    const demo=body.kind!=='group';
    const track=demo?examples(progress,body.route):progress;
    const result=replay(body.route,track,demo);
    guard(!result.next&&result.fee===50000&&(!demo||!result.legacy),409);
    track.fees=advanceFee(track,body.route,body,role,result.fee,now);
    return;
  }
  const deciding=body?.mode==='review';
  const choosing=Object.hasOwn(body||{},'firstRentBeforeKeys');
  exact(body,['action','route','mode','version',...(choosing?['firstRentBeforeKeys']:[]),...(deciding?['draftId','choice','read']:[])]);
  const {route,mode}=body;
  guard(body.action==='privateTest'&&routes.includes(route)&&['act','step','finish','withLink','review'].includes(mode),400);
  guard(body.version===version,409);
  const example=mode!=='act'&&!deciding;
  const track=example?examples(progress,route):progress;
  const {next,total,legacy,draft,review,history,legacyTerm}=replay(route,track,example);
  if (choosing) {
    guard(mode==='act'&&next?.action==='issue'&&role==='owner'&&typeof body.firstRentBeforeKeys==='boolean',400);
    track.rules??={};track.rules[route]??=[];
    const index=history.filter(event=>event.action==='issue').length;
    track.rules[route][index]=body.firstRentBeforeKeys;
  }
  if (mode==='withLink') {
    guard(!next&&legacy&&track===progress.examples&&!track.fees?.[route],409);
    progress.linkExamples??={};
    progress.linkExamples[route]=0;
    return;
  }
  guard(next,409);
  if (!example) {
    guard(next.actor===role);
    const approval=['shareDraft','approveDraft'].includes(next.action);
    guard(approval===deciding,409);
    if(deciding) {
      guard(draft&&body.draftId===draft.id,409);
      if(role==='renter') {guard(review.owner===draft.id,409);}
      const updated={...review};
      if(body.choice==='approve') {
        guard(body.read===true,400);
        updated[role]=draft.id;
      } else {
        guard(body.read===false&&draft.options.some(o=>o.choice===body.choice),400);
        updated.changes=[...review.changes,{by:role,choice:body.choice}];
        // A request for different wording clears consent, not the agreed period.
        if (legacyTerm) {updated.legacyTerm=true;}
        delete updated.owner;
        delete updated.renter;
      }
      track.reviews??={};
      track.reviews[route]=updated;
    }
    if(['scheduleSigning','sign'].includes(next.action)&&track.reviews?.[route]) {
      guard(draft&&review.owner===draft.id&&review.renter===draft.id,409);
    }
  }
  // Save each date only after the current task, role and payload have passed.
  // A correction must not move the lease term agreed in the first draft.
  if (!example&&['invite','prepareDraft','scheduleSigning','checkRent'].includes(next.action)&&
      !(next.action==='prepareDraft'&&history.some(event=>event.action==='prepareDraft'))) {
    track.dates??={};
    track.dates[route]??={};
    track.dates[route][next.action]=now;
  }
  if (!legacy) {
    track.adverts??={};
    track.adverts[route]=true;
  }
  track[route]=mode==='finish'?total:track[route]+1;
  // Only the fictional paper-copy reviewer is automated in the three-person track.
  if (!example&&scenario(route,!legacy,track.reviews?.[route],track.rules?.[route],track.home)[track[route]]?.[0]==='reviewer') {track[route]++;}
  replay(route,track,example);
}
