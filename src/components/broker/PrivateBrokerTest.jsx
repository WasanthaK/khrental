import {PrivateTrial} from './TrialOffer.jsx';
import {HomeStep,PrivateAccount,homePrompts} from './PrivateHome.jsx';
import FirstRent from './FirstRent.jsx';
import PrivateCommission from './PrivateCommission.jsx';
import PrivateDraft,{reviewPrompt} from './PrivateDraft.jsx';
import {useEffect,useRef,useState} from 'react';
import {actions,choose,milestones,people} from './lettingText.js';
import {sriTime} from './coordinationText.js';

function wording(t) {
  const money=rent=>t('Rs. |රු. ')+rent.toLocaleString('en-US');
  const perMonth=rent=>t(`Rs. ${rent.toLocaleString('en-US')} a month|මසකට රු. ${rent.toLocaleString('en-US')}`);
  const task=key=>t({
    earlierShare:'Shared before full text was available|සම්පූර්ණ පාඨය ලැබීමට පෙර යැව්වා',
    earlierApproval:'Earlier approval needs review|කලින් දුන් අනුමැතිය නැවත පරීක්ෂා කළ යුතුයි',
    earlierSchedule:'Earlier signing time needs review|කලින් යොදා ගත් අත්සන් වේලාව නැවත බැලිය යුතුයි',
    enquire:'Ask {broker} for a viewing|නිවස බැලීමට {broker}ගෙන් වෙලාවක් ඉල්ලන්න',
    prepareAdvert:'Prepare the agreed advert · Rs. 50,000|එකඟ වූ දැන්වීම සකසන්න · රු. 50,000',
    counter:'Ask for Rs. 48,000 a month|මසකට රු. 48,000ක් ඉල්ලන්න',
    provideSlips:'Add one sample slip for the deposit and another for the first month’s rent.|තැන්පතුවට සහ පළමු මාසයේ කුලියට වෙන වෙනම ආදර්ශ බැංකු රිසිට්පත් එක් කරන්න.',
    checkDeposit:'Confirm the Rs. 100,000 deposit|රු. 100,000ක තැන්පතුව තහවුරු කරන්න',
    checkRent:'Confirm you received the first month’s rent of Rs. 48,000.|පළමු මාසයේ රු. 48,000ක කුලිය ලැබුණු බව තහවුරු කරන්න.'
  }[key]||actions[key]);

  // Never use an actor's button label as instructions for someone who is waiting.
  function stepMessage(flow,waiting,revised,route) {
    const {action,actor}=flow.next;
    if(action==='provideSlips'&&flow.firstRentBeforeKeys===false) {
      return t(waiting?'{renter} needs to add the deposit slip.|{renter} තැන්පතු රිසිට්පත එක් කළ යුතුයි.':
        'Add the sample bank slip for the deposit.|තැන්පතුවේ ආදර්ශ බැංකු රිසිට්පත එක් කරන්න.');
    }
    if (action==='returnCopy'&&flow.history.at(-1)?.action==='missingPage') {
      return t(waiting?
        'One page is missing. {owner} needs to resubmit the full notarised copy.|එක් පිටුවක් අඩුයි. {owner} නොතාරිස්වරයා සහතික කළ සම්පූර්ණ පිටපත නැවත යැවිය යුතුයි.':
        'One page is missing. Include the missing page and resubmit the entire notarised agreement.|එක් පිටුවක් අඩුයි. අඩු පිටුවත් ඇතුළුව නොතාරිස්වරයා සහතික කළ සම්පූර්ණ ගිවිසුම නැවත යවන්න.');
    }
    if (action==='returnCopy'&&!waiting) {
      return t('Submit every page of the signed, notarised agreement for review.|අත්සන් කර නොතාරිස්වරයා සහතික කළ ගිවිසුමේ සියලු පිටු පරීක්ෂාවට යවන්න.');
    }
    if (action==='confirmKeys'&&!waiting) {
      return t(actor==='owner'?
        '{renter} confirmed receiving the keys. Confirm to complete the handover.|යතුරු ලැබුණු බව {renter} තහවුරු කළා. යතුරු භාරදීම අවසන් කිරීමට ඔබත් තහවුරු කරන්න.':
        'Confirm that you received the keys from {owner}.|{owner}ගෙන් යතුරු ලැබුණු බව තහවුරු කරන්න.');
    }
    if(action==='sign') {
      const paper=route==='notary';
      if(!waiting) {
        return t(paper?'Practise signing on paper with the external notary.|බාහිර නොතාරිස්වරයා ඉදිරියේ කඩදාසි ගිවිසුමට අත්සන් කිරීම පුහුණු වන්න.':
          'Practise signing the simple agreement.|සරල ගිවිසුමට අත්සන් කිරීම පුහුණු වන්න.');
      }
      return t(paper?'{actor} needs to sign on paper with the external notary.|{actor} බාහිර නොතාරිස්වරයා ඉදිරියේ කඩදාසි ගිවිසුමට අත්සන් කළ යුතුයි.':
        '{actor} needs to sign the agreement.|{actor} ගිවිසුමට අත්සන් කළ යුතුයි.');
    }
    if(waiting) {
      return t({
        invite:'{actor} needs to invite {broker}.|{actor} {broker}ට ඇරයුම යැවිය යුතුයි.',
        acceptWork:'{actor} needs to accept the appointment.|{actor} පත්වීම පිළිගත යුතුයි.',
        prepareAdvert:'{actor} needs to prepare the advert.|{actor} දැන්වීම සකස් කළ යුතුයි.',
        publish:'{actor} needs to confirm the advert is posted.|{actor} දැන්වීම පළ කළ බව තහවුරු කළ යුතුයි.',
        enquire:'{actor} needs to ask {broker} for a viewing.|{actor} නිවස බැලීමට {broker}ගෙන් වෙලාවක් ඉල්ලා ගත යුතුයි.',
        bookVisit:'{actor} needs to arrange a visit for {renter}.|{actor} {renter}ට නිවස බැලීමට වෙලාවක් යොදා දිය යුතුයි.',
        inviteApplicant:'{actor} needs to invite {renter} to apply.|{actor} {renter}ට අයදුම් කිරීමට ඇරයුමක් යැවිය යුතුයි.',
        apply:'{actor} needs to submit the application.|{actor} අයදුම්පත යැවිය යුතුයි.',
        recommend:'{actor} needs to send the recommendation to {owner}.|{actor} තම නිර්දේශය {owner}ට යැවිය යුතුයි.',
        issue:'{actor} needs to send the offer to {renter}.|{actor} {renter}ට යෝජනාව යැවිය යුතුයි.',
        counter:'{actor} needs to respond to the offer.|{actor} යෝජනාවට පිළිතුරු දිය යුතුයි.',
        relay:'{actor} needs to pass {renter}’s request to {owner}.|{actor} {renter}ගේ ඉල්ලීම {owner}ට යැවිය යුතුයි.',
        acceptOffer:'{actor} needs to review the offer before reserving the home.|නිවස වෙන් කිරීමට පෙර {actor} යෝජනාව පරීක්ෂා කළ යුතුයි.',
        removeAdverts:'{actor} needs to take down the adverts.|{actor} දැන්වීම් ඉවත් කළ යුතුයි.',
        prepareDraft:'{actor} needs to prepare the draft for {owner}.|{actor} {owner}ට කෙටුම්පත සකස් කර දිය යුතුයි.',
        returnCopy:'{actor} needs to submit the complete notarised copy for review.|{actor} නොතාරිස්වරයා සහතික කළ සම්පූර්ණ පිටපත පරීක්ෂාවට යැවිය යුතුයි.',
        provideSlips:'{actor} needs to add separate bank slips for the deposit and first month’s rent.|{actor} තැන්පතුව සහ පළමු මාසයේ කුලිය සඳහා වෙන වෙනම බැංකු රිසිට්පත් ලබා දිය යුතුයි.',
        checkDeposit:'{actor} needs to confirm receipt of the Rs. 100,000 deposit.|{actor} රු. 100,000ක තැන්පතුව ලැබුණු බව තහවුරු කළ යුතුයි.',
        checkRent:'{actor} needs to confirm receipt of the first month’s rent of Rs. 48,000.|{actor} පළමු මාසයේ රු. 48,000ක කුලිය ලැබුණු බව තහවුරු කළ යුතුයි.',
        giveKeys:'{actor} needs to give {renter} the keys.|{actor} {renter}ට යතුරු භාර දිය යුතුයි.',
        confirmKeys:actor==='owner'?'{actor} needs to confirm handing over the keys.|{actor} යතුරු භාර දුන් බව තහවුරු කළ යුතුයි.':
          '{actor} needs to confirm receiving the keys.|{actor} යතුරු ලැබුණු බව තහවුරු කළ යුතුයි.'
      }[action]||'This step is still in progress.|මෙම පියවර තවමත් සිදු වෙමින් පවතී.');
    }
    if(action==='issue'&&revised) {return t('Review the new monthly rent before sending.|යැවීමට පෙර නව මාසික කුලිය බලන්න.');}
    return task(action);
  }

  function completed(event) {
    if (event.action==='confirmKeys') {
      return t(event.actor==='owner'?'Handover completed|යතුරු භාරදීම අවසන් කළා':'Received the keys|යතුරු ලැබුණු බව තහවුරු කළා');
    }
    if(event.depositOnly) {return t('Deposit slip received|තැන්පතු රිසිට්පත ලැබුණා');}
    if(event.action==='issue'&&event.rent) {
      return t(`Offered {renter} ${perMonth(event.rent)}|{renter}ට ${perMonth(event.rent)}ක කුලියක් යෝජනා කළා`);
    }
    if(event.action==='enquire') {return t('Viewing requested|නිවස බැලීමට වෙලාවක් ඉල්ලුවා');}
    if(event.action==='correct') {return t('Correction requested|වෙනසක් ඉල්ලුවා');}
    return milestones[event.action]?t(milestones[event.action]):task(event.action);
  }

  function practiceButton(action,flow,home) {
    if(home&&['bookVisit','inviteApplicant','apply','recommend','counter','relay','removeAdverts'].includes(action)){
      return task(action);
    }
    if (action==='returnCopy') {
      return t(flow.history.at(-1)?.action==='missingPage'?'Resubmit complete sample copy|සම්පූර්ණ ආදර්ශ පිටපත නැවත යවන්න':'Submit sample copy|ආදර්ශ පිටපත යවන්න');
    }
    if (action==='confirmKeys') {
      return t(flow.next.actor==='owner'?'Complete practice handover|ආදර්ශ යතුරු භාරදීම අවසන් කරන්න':'I received the practice keys|මට ආදර්ශ යතුරු ලැබුණා');
    }
    if (action==='giveKeys') {return t('I gave {renter} the practice keys|මම {renter}ට ආදර්ශ යතුරු දුන්නා');}
    if(action==='provideSlips'&&flow.firstRentBeforeKeys===false) {return t('Add sample deposit slip|ආදර්ශ තැන්පතු රිසිට්පත එක් කරන්න');}
    if (action==='provideSlips') {return t('Add both sample slips|ආදර්ශ රිසිට්පත් දෙකම එක් කරන්න');}
    if (action==='checkDeposit') {return t('Confirm sample deposit|ආදර්ශ තැන්පතුව තහවුරු කරන්න');}
    if (action==='checkRent') {return t('Confirm sample rent|ආදර්ශ කුලිය තහවුරු කරන්න');}
    if(action==='scheduleSigning') {return t('Arrange practice signing|ආදර්ශ අත්සන් සඳහා වේලාවක් යොදන්න');}
    if(action==='sign') {return t(actions.sign);}
    if (action==='issue') {
      const amount=perMonth(flow.requestedRent??flow.rent);
      return t(`Send {renter} an offer of ${amount}|${amount}ක යෝජනාව {renter}ට යවන්න`);
    }
    if (action==='acceptOffer') {
      const amount=perMonth(flow.rent);
      return t(`Accept ${amount} and reserve|${amount} බැගින් ගෙවීමට එකඟ වී වෙන් කරන්න`);
    }
    return action==='enquire'?t('Send practice enquiry|ආදර්ශ විමසීම යවන්න'):t('Do my practice step|මගේ පුහුණු පියවර කරන්න');
  }
  return {money,completed,stepMessage,practiceButton};
}

export default function PrivateBrokerTest({test,busy,load,si,setSi}) {
  const [selection,selectRent]=useState(null);
  const status=useRef(null);
  const submitted=useRef(false);
  useEffect(()=>{
    if(submitted.current&&!busy) {submitted.current=false;status.current?.focus();}
  },[busy,test.version]);
  // A fragment selects the view, never the signed-in person or their permissions.
  const [anchor,open]=useState(()=>window.location.hash);
  const selected=/^#practice-(group|run2|run3|home[1-4]|example)-(simple|notary)(?:-(journey|paid|unpaid))?$/.exec(anchor);
  const route=selected?.[2]||'simple',example=selected?.[1]==='example';
  const run=selected?.[1]||'group';
  const home=/^home[1-4]$/.test(run);
  const repeat=home||run==='run2'||run==='run3';
  const scope=repeat?{run}:{};
  const kind=example?(selected?.[3]==='unpaid'?'unpaid':'paid'):'group';
  const navigate=(target,toRoute,panel='journey')=>{
    window.location.hash='practice-'+target+'-'+toRoute+'-'+panel;
  };
  useEffect(()=>{
    const follow=()=>{
      const hash=window.location.hash;
      open(hash);
      if (/^#practice-(group|run2|run3|home[1-4]|example)-(simple|notary)$/.test(hash)) {load();}
    };
    window.addEventListener('hashchange',follow);
    return ()=>window.removeEventListener('hashchange',follow);
  },[load]);
  const link='#practice-'+run+'-'+route;
  const reading=anchor===link;
  const flow=test.routes?.[route][run];
  const next=flow?.approvalMismatch?null:flow?.next;
  const homeForm=home&&['invite','acceptWork','approveAdvert','enquire'].includes(next?.action);
  const t=label=>choose(label,si,next?.actor);
  const {money,completed,stepMessage,practiceButton}=wording(t);
  const signingPlan=(at,legacyDate)=>[
    t('Practice signing only|ආදර්ශ අත්සන් කිරීම පමණයි'),
    ...(at==null?[t('Starts when {broker} confirms|{broker} තහවුරු කළ විට ඇරඹේ')]:
      [sriTime(at,si),t(legacyDate?'Example date · Sri Lanka time|ආදර්ශ දිනය · ශ්‍රී ලංකා වේලාව':
        'Sri Lanka time|ශ්‍රී ලංකා වේලාව')]),
    t(route==='notary'?'Sample notary’s office, Colombo|ආදර්ශ නොතාරිස් කාර්යාලය, කොළඹ':
      'Sample home, Lake Road, Colombo|ආදර්ශ නිවස, ලේක් පාර, කොළඹ')
  ].join(' · ');
  const choosing=!example&&next?.actor===test.role&&next?.action==='issue';
  // Another home can advance the shared version while this task stays the same.
  // Keep in-progress input local to its task. Writes still use the latest server version.
  const stepId=home?[run,route,test.role,next?.action,flow?.history.length].join(':'):run+':'+route+':'+test.version;
  const revisedOffer=home&&next?.action==='acceptOffer';
  const selectedRent=selection?.stepId===stepId?selection.value:flow?.firstRentBeforeKeys??false;
  const revising=next?.action==='issue'&&flow.history.at(-1)?.action==='relay';
  const comparing=revising||next?.action==='relay';
  const missingRent=comparing&&!(Number.isSafeInteger(flow.requestedRent)&&flow.requestedRent>0);
  const waiting=!example&&next&&next.actor!==test.role;
  const commission=flow?.commissions?.[kind];
  const mine=next?.actor===test.role;
  const reviewing=next?.action==='shareDraft'||next?.action==='approveDraft';
  const send=(mode,details={})=>{
    if(mode==='home'||mode==='review'||(mode==='act'&&['prepareDraft','scheduleSigning','sign','returnCopy',
      'provideSlips','checkDeposit','checkRent','giveKeys','confirmKeys'].includes(next?.action))) {submitted.current=true;}
    load({action:'privateTest',mode,version:test.version,route,...scope,...details,
      ...(choosing&&mode==='act'?{firstRentBeforeKeys:selectedRent}:{})});
  };
  if (!test.pending&&!flow) {
    return <button type="button" onClick={()=>navigate('group',route)}>{t('Back to my group|මගේ කණ්ඩායමට යන්න')}</button>;
  }
  return <section className="lk-flow" lang={si?"si":"en"} data-role={next?.actor||commission?.actor||test.role||'broker'} data-private-practice>
    <div className="lk-body">
      <div className="lk-practice-title">
        <h2>{t('Private rental test|පෞද්ගලික කුලී පරීක්ෂණය')}</h2>
        <button type="button" className="lk-language" lang={si?'en':'si'} disabled={busy}
          onClick={()=>setSi(!si)}>{si?'English':'සිංහල'}</button>
      </div>
      {!test.pending&&<div className="lk-identity" data-role={test.role}>
        <span>{t('Your role in this test|මෙම පරීක්ෂණයේ ඔබේ භූමිකාව')}</span>
        <strong>{t(people[test.role])}</strong>
      </div>}
      <p>{t('Practice only. Nothing is published, signed, sent or charged.|පුහුණුවට පමණි. කිසිවක් පළ කිරීම, අත්සන් කිරීම, යැවීම හෝ මුදල් අය කිරීම සිදු නොවේ.')}</p>
      {test.pending?<p className="lk-role">{t('{broker}, wait for the test operator to approve your private group.|{broker}, පරීක්ෂණ නිලධාරියා කණ්ඩායම අනුමත කරන තෙක් රැඳී සිටින්න.')} <code>{test.reference}</code></p>:<>
        {test.role==='broker'&&<p>{t('{broker} approved for practice only|{broker}ට පුහුණුව සඳහා පමණක් අවසර ඇත')}</p>}
        <label>{t('Agreement|ගිවිසුම')}
          <select disabled={busy} value={route} onChange={e=>navigate(test.routes[e.target.value][run]?run:'group',e.target.value)}>
            <option value="simple">{t('Simple agreement|සරල ගිවිසුම')}</option>
            <option value="notary">{t('External notary|බාහිර නොතාරිස්')}</option>
          </select>
        </label>
        {!example&&test.routes[route].run2&&<label>{t('Practice run|පුහුණු වාරය')}
          <select data-practice-run disabled={busy} value={run} onChange={e=>navigate(e.target.value,route)}>
            <option value="group">{t('Original|මුල් වාරය')}</option>
            <option value="run2">{t('Run 2|2 වන වාරය')}</option>
            <option value="run3">{t('Run 3|3 වන වාරය')}</option>
            {test.routes[route].home1&&<option value="home1">{t('Private home A|පෞද්ගලික නිවස A')}</option>}
            {test.routes[route].home2&&<option value="home2">{t('Private home B|පෞද්ගලික නිවස B')}</option>}
            {test.routes[route].home3&&<option value="home3">{t('Trial home C|අත්හදා බැලීම සඳහා නිවස C')}</option>}
            {test.routes[route].home4&&<option value="home4">{t('Trial home D|අත්හදා බැලීම සඳහා නිවස D')}</option>}
          </select>
        </label>}
        <p>{t('Sample home in Colombo|කොළඹ ආදර්ශ නිවස')}{!comparing&&<> · {t('Monthly rent|මාසික කුලිය')} {money(flow.rent)}</>}</p>
        {revisedOffer&&<p data-revised-offer>
          {t('Revised offer from {owner} · Deposit|{owner}ගේ සංශෝධිත යෝජනාව · තැන්පතුව')} {money(flow.deposit)}
        </p>}
        {!revisedOffer&&flow.advertOpen&&!reading&&<a className="lk-draft" href={link}>{t('Open {broker}’s private advert|{broker}ගේ පෞද්ගලික දැන්වීම බලන්න')}</a>}
        {!revisedOffer&&reading&&flow.advertOpen&&<article className="lk-form" aria-label={t('Private advert|පෞද්ගලික දැන්වීම')}>
          <h3>{t('{broker} · Colombo house for rent|{broker} · කොළඹ නිවසක් කුලියට')}</h3>
          <p>{t('Two bedrooms · Rs. 50,000 a month · Rs. 100,000 deposit|නිදන කාමර දෙකයි · මසකට රු. 50,000 · තැන්පතුව රු. 100,000')}</p>
          <p>{t('Only this test group can see the advert. {renter} applies through Quixo after the visit.|මෙම දැන්වීම පෙනෙන්නේ පරීක්ෂණ කණ්ඩායමට පමණයි. නිවස බැලීමෙන් පසු {renter} Quixo හරහා අයදුම් කරයි.')}</p>
        </article>}
        {reading&&!flow.advertOpen&&<p>{t('This private advert is closed.|මෙම පෞද්ගලික දැන්වීම වසා ඇත.')}</p>}
        {next?.action==='bookVisit'&&!flow.legacy&&<p>{t('{renter} asked to see the house.|{renter} නිවස බලන්න ඉල්ලුවා.')}</p>}
        <div role="status" ref={status} tabIndex={-1}>
          <p className="lk-role">{example?t('Automated example|ස්වයංක්‍රීය උදාහරණය'):t('Your group|ඔබේ කණ්ඩායම')} · {flow.history.length} / {flow.total}</p>
          {flow.approvalMismatch?<p className="lk-warning" data-approval-mismatch>
            {t('This practice run is paused. We could not match the approved agreement. Ask the test organiser to check it. Your history is saved.|අනුමත කළ ගිවිසුම හඳුනාගත නොහැකි නිසා මෙම පුහුණු වාරය නවතා ඇත. පරීක්ෂණය සංවිධානය කළ අයගෙන් එය පරීක්ෂා කරන ලෙස ඉල්ලන්න. ඔබේ පෙර පියවර සුරක්ෂිතයි.')}
          </p>:next?<>
            <h3>{example?t('Next|ඊළඟට'):mine?t('Your turn|ඔබේ වාරය'):t('Waiting for|ඊළඟ වාරය ·')}{waiting?' ':' · '}{t(people[next.actor])}</h3>
            {missingRent?<p className="lk-warning">{t('Refresh progress to see {renter}’s requested rent.|{renter} ඉල්ලූ කුලිය බැලීමට ප්‍රගතිය නැවත බලන්න.')}</p>:<>
              <p className="lk-next">{(home&&homePrompts[next.action]&&t(homePrompts[next.action]))||(!example&&reviewPrompt(flow,waiting,t))||stepMessage(flow,waiting,revising,route)}</p>
              {((!example&&next.action==='scheduleSigning')||flow.signingAt!=null)&&
                <p data-signing-plan>{signingPlan(flow.signingAt,flow.legacyDate)}</p>}
              {mine&&!example&&test.role==='owner'&&next.action==='confirmKeys'&&<p className="lk-warning">
                {Number.isSafeInteger(flow.closingFee)?<>
                  {t('When you confirm, the fee due to {broker} is |ඔබ තහවුරු කළ විට {broker}ට ගෙවිය යුතු ගාස්තුව ')}
                  <strong>{money(flow.closingFee)}</strong>{t('.|යි.')}
                </>:t('When you confirm, the agreed fee is due to {broker}.|ඔබ තහවුරු කළ විට එකඟ වූ ගාස්තුව {broker}ට ගෙවිය යුතුයි.')}
                {' '}{t('No money will move.|මුදල් හුවමාරු වන්නේ නැහැ.')}
              </p>}
              {comparing&&<dl className="lk-rent-comparison">
                <dt>{t('Previous monthly offer|කලින් යෝජනා කළ මාසික කුලිය')}</dt><dd>{money(flow.rent)}</dd>
                <dt>{t('{renter}’s requested rent|{renter} ඉල්ලූ මාසික කුලිය')}</dt><dd>{money(flow.requestedRent)}</dd>
              </dl>}
              {waiting&&<p className="lk-wait">{t('You don’t need to do anything right now.|දැනට ඔබට කිසිවක් කිරීමට අවශ්‍ය නැහැ.')}</p>}
            </>}
          </>:<>
            <h3>{t('Both confirmed key handover|දෙදෙනාම යතුරු භාරදීම තහවුරු කළා')}</h3>
            <p data-handover-receipts>{t(flow.receipts.includes('checkRent')?
              'Two practice signatures. Deposit of Rs. 100,000 and first rent of Rs. 48,000 checked separately.|ආදර්ශ අත්සන් දෙකයි. රු. 100,000ක තැන්පතුව සහ රු. 48,000ක පළමු මාසයේ කුලිය වෙන වෙනම බැලුවා.':
              'Two practice signatures. Maya confirmed the Rs. 100,000 deposit. First rent was not required before handover.|ආදර්ශ අත්සන් දෙකයි. මායා රු. 100,000ක තැන්පතුව ලැබුණු බව තහවුරු කළා. යතුරු භාර දීමට පෙර පළමු මාසයේ කුලිය ගෙවීම අවශ්‍ය වුණේ නැහැ.')}</p>
            {flow.copyAccepted&&<p>{t('The corrected paper copy was accepted.|නිවැරදි කළ කඩදාසි පිටපත පිළිගත්තා.')}</p>}
          </>}
        </div>
        {homeForm&&mine&&(next.action!=='enquire'||reading)&&
          <HomeStep key={stepId} action={next.action} appointmentExpires={flow.appointmentExpires} {...{t,si,busy,send}}/>}
        {!example&&!flow.approvalMismatch&&<PrivateDraft key={[run,route,test.role,flow.draft?.id,next?.action].join('/')}
          flow={flow} mine={mine} busy={busy} t={t} send={data=>send('review',data)}/>}
        {flow.management&&test.role==='owner'&&<PrivateTrial key={'trial-'+run+route} management={flow.management}
          expiresAt={test.expiresAt} si={si} busy={busy} send={send}/>}
        {commission&&<PrivateCommission t={t} key={run+route+kind} view={commission} kind={kind} example={example} busy={busy}
          chooseCase={choice=>navigate('example',route,choice)}
          send={(task,stars)=>load({action:'privateTest',mode:'fee',version:test.version,route,kind,task,stars,...scope,
            ...(commission.revision?{revision:commission.revision}:{})})}/>}
        {home&&flow.account&&<PrivateAccount key={run+route} role={test.role} account={flow.account}
          replacement={flow.replacement} {...{t,si,busy,send}}/>}
        {!flow.approvalMismatch&&(!home||next)&&<FirstRent language={si?'si':'en'} disabled={busy} value={choosing?selectedRent:flow.firstRentBeforeKeys}
          onChange={choosing?value=>selectRent({stepId,value}):undefined}/>}
        <div className="lk-buttons">
          {example&&!next&&flow.legacy&&<button disabled={busy} onClick={()=>send('withLink')}>{t('Try the example with {renter}’s enquiry|{renter}ගේ විමසීම සමඟ උදාහරණය බලන්න')}</button>}
          {!example&&mine&&!homeForm&&!reviewing&&!missingRent&&(next.action!=='enquire'||reading)&&<button className="lk-primary" disabled={busy} onClick={()=>send('act')}>{home&&next.action==='publish'?
            t('Share with test group|පරීක්ෂණ කණ්ඩායමට පෙන්වන්න'):next.action==='prepareDraft'?
            t(flow.change?'Prepare the revised draft for {owner}|සංශෝධිත කෙටුම්පත {owner}ට සකසන්න':actions.prepareDraft):practiceButton(next.action,flow,home)}</button>}
          {example&&next&&(next.action!=='enquire'||reading)&&<>
            <button className="lk-primary" disabled={busy} onClick={()=>send('step')}>{t('Play one step|එක් පියවරක් බලන්න')}</button>
            <button disabled={busy} onClick={()=>send('finish')}>{t('Run all remaining example steps|ඉතිරි ආදර්ශ පියවර සියල්ල බලන්න')}</button>
          </>}
          <button disabled={busy} onClick={()=>navigate(example?'group':'example',route)}>{example?t('Back to my group|මගේ කණ්ඩායමට යන්න'):t('Watch a separate example|වෙනම උදාහරණයක් බලන්න')}</button>
        </div>
        {flow.history.length>0&&<details>
          <summary>{t('Review completed steps|කළ පියවර බලන්න')}</summary>
          <ol>{flow.history.map((event,i)=><li key={i}>{t(people[event.actor])} · {completed(event)}{event.draftVersion&&<> · {t('Version|පිටපත')} {event.draftVersion}</>}
            {event.signingAt&&<> · {signingPlan(event.signingAt,event.legacyDate)}</>} {event.automated&&t('(automated)|(ස්වයංක්‍රීයයි)')}</li>)}</ol>
        </details>}
        <p>{t('Access ends|අවසරය අවසන් වන දිනය')} {new Date(test.expiresAt).toLocaleString('en-GB',{timeZone:'Asia/Colombo'})} · Sri Lanka</p>
      </>}
      <button type="button" disabled={busy} onClick={()=>load()}>{t('Refresh progress|ප්‍රගතිය නැවත බලන්න')}</button>
    </div>
  </section>;
}
