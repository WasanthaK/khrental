import PrivateCommission from './PrivateCommission.jsx';
import PrivateDraft,{reviewPrompt} from './PrivateDraft.jsx';
import {useEffect,useRef,useState} from 'react';
import {actions,choose,people} from './lettingText.js';

function wording(t) {
  const money=rent=>t('Rs. |රු. ')+rent.toLocaleString('en-US');
  const perMonth=rent=>t(`Rs. ${rent.toLocaleString('en-US')} a month|මසකට රු. ${rent.toLocaleString('en-US')}`);
  const task=key=>t({
    earlierShare:'Shared before full text was available|සම්පූර්ණ පාඨය ලැබීමට පෙර යැව්වා',
    earlierApproval:'Earlier approval needs review|කලින් දුන් අනුමැතිය නැවත පරීක්ෂා කළ යුතුයි',
    earlierSchedule:'Earlier signing time needs review|කලින් යොදා ගත් අත්සන් වේලාව නැවත බැලිය යුතුයි',
    enquire:'Ask Saman for a viewing|නිවස බැලීමට සමන්ගෙන් වෙලාවක් ඉල්ලන්න',
    prepareAdvert:'Prepare the agreed advert · Rs. 50,000|එකඟ වූ දැන්වීම සකසන්න · රු. 50,000',
    counter:'Ask for Rs. 48,000 a month|මසකට රු. 48,000ක් ඉල්ලන්න',
    provideSlips:'Add the two sample bank slips|ආදර්ශ බැංකු රිසිට්පත් දෙක එක් කරන්න',
    checkDeposit:'Confirm the Rs. 100,000 deposit|රු. 100,000ක තැන්පතුව තහවුරු කරන්න',
    checkRent:'Confirm the first Rs. 48,000 rent|පළමු මාසයේ රු. 48,000ක කුලිය තහවුරු කරන්න'
  }[key]||actions[key]);

  function rentMessage(action,waiting,revised) {
    if (action==='relay') {
      return waiting?t('Saman needs to pass Ravi’s request to Maya.|සමන් රවිගේ ඉල්ලීම මායාට යැවිය යුතුයි.'):task(action);
    }
    if (action==='issue') {
      if (waiting) {return t('Maya needs to send the offer to Ravi.|මායා රවිට යෝජනාව යැවිය යුතුයි.');}
      if (revised) {return t('Review the new monthly rent before sending.|යැවීමට පෙර නව මාසික කුලිය බලන්න.');}
    }
    if (action==='acceptOffer'&&waiting) {
      return t('Ravi needs to review the offer before reserving the home.|නිවස වෙන් කිරීමට පෙර රවි යෝජනාව පරීක්ෂා කළ යුතුයි.');
    }
    return task(action);
  }

  function practiceButton(action,flow) {
    if (action==='issue') {
      const amount=perMonth(flow.requestedRent??flow.rent);
      return t(`Send Ravi an offer of ${amount}|${amount}ක යෝජනාව රවිට යවන්න`);
    }
    if (action==='acceptOffer') {
      const amount=perMonth(flow.rent);
      return t(`Accept ${amount} and reserve|${amount} බැගින් ගෙවීමට එකඟ වී වෙන් කරන්න`);
    }
    return action==='enquire'?t('Send practice enquiry|ආදර්ශ විමසීම යවන්න'):t('Do my practice step|මගේ පුහුණු පියවර කරන්න');
  }
  return {money,perMonth,task,rentMessage,practiceButton};
}

export default function PrivateBrokerTest({test,busy,load}) {
  const [si,setSi]=useState(()=>document.documentElement.lang.startsWith('si'));
  const t=label=>choose(label,si);
  const {money,perMonth,task,rentMessage,practiceButton}=wording(t);
  const status=useRef(null);
  const submitted=useRef(false);
  useEffect(()=>{
    if(submitted.current&&!busy) {submitted.current=false;status.current?.focus();}
  },[busy,test.version]);
  // A fragment selects the view, never the signed-in person or their permissions.
  const [anchor,open]=useState(()=>window.location.hash);
  const selected=/^#practice-(group|example)-(simple|notary)(?:-(journey|paid|unpaid))?$/.exec(anchor);
  const route=selected?.[2]||'simple',example=selected?.[1]==='example';
  const kind=example?(selected?.[3]==='unpaid'?'unpaid':'paid'):'group';
  const navigate=(toExample,toRoute,panel='journey')=>{
    window.location.hash='practice-'+(toExample?'example':'group')+'-'+toRoute+'-'+panel;
  };
  useEffect(()=>{
    const follow=()=>{
      const hash=window.location.hash;
      open(hash);
      if (/^#practice-(group|example)-(simple|notary)$/.test(hash)) {load();}
    };
    window.addEventListener('hashchange',follow);
    return ()=>window.removeEventListener('hashchange',follow);
  },[load]);
  const link='#practice-'+(example?'example':'group')+'-'+route;
  const reading=anchor===link;
  const flow=test.routes?.[route][example?'example':'group'];
  const next=flow?.next;
  const revising=next?.action==='issue'&&flow.history.at(-1)?.action==='relay';
  const comparing=revising||next?.action==='relay';
  const missingRent=comparing&&!(Number.isSafeInteger(flow.requestedRent)&&flow.requestedRent>0);
  const waiting=!example&&next&&next.actor!==test.role;
  const commission=flow?.commissions?.[kind];
  const mine=next?.actor===test.role;
  const reviewing=next?.action==='shareDraft'||next?.action==='approveDraft';
  const send=(mode,details={})=>{
    if(mode==='review'||(mode==='act'&&next?.action==='prepareDraft')) {submitted.current=true;}
    load({action:'privateTest',mode,version:test.version,route,...details});
  };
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
      {test.pending?<p className="lk-role">{t('Saman, wait for the test operator to approve your private group.|සමන්, පරීක්ෂණ නිලධාරියා කණ්ඩායම අනුමත කරන තෙක් රැඳී සිටින්න.')} <code>{test.reference}</code></p>:<>
        {test.role==='broker'&&<p>{t('Saman approved for practice only|සමන්ට පුහුණුව සඳහා පමණක් අවසර ඇත')}</p>}
        <label>{t('Agreement|ගිවිසුම')}
          <select disabled={busy} value={route} onChange={e=>navigate(example,e.target.value)}>
            <option value="simple">{t('Simple agreement|සරල ගිවිසුම')}</option>
            <option value="notary">{t('External notary|බාහිර නොතාරිස්')}</option>
          </select>
        </label>
        <p>{t('Sample home in Colombo|කොළඹ ආදර්ශ නිවස')}{!comparing&&<> · {t('Monthly rent|මාසික කුලිය')} {money(flow.rent)}</>}</p>
        {flow.advertOpen&&!reading&&<a className="lk-draft" href={link}>{t('Open Saman’s private advert|සමන්ගේ පෞද්ගලික දැන්වීම බලන්න')}</a>}
        {reading&&flow.advertOpen&&<article className="lk-form" aria-label={t('Private advert|පෞද්ගලික දැන්වීම')}>
          <h3>{t('Saman · Colombo house for rent|සමන් · කොළඹ නිවසක් කුලියට')}</h3>
          <p>{t('Two bedrooms · Rs. 50,000 a month · Rs. 100,000 deposit|නිදන කාමර දෙකයි · මසකට රු. 50,000 · තැන්පතුව රු. 100,000')}</p>
          <p>{t('Only this test group can see the advert. Ravi applies through Quixo after the visit.|මෙම දැන්වීම පෙනෙන්නේ පරීක්ෂණ කණ්ඩායමට පමණයි. නිවස බැලීමෙන් පසු රවි Quixo හරහා අයදුම් කරයි.')}</p>
        </article>}
        {reading&&!flow.advertOpen&&<p>{t('This private advert is closed.|මෙම පෞද්ගලික දැන්වීම වසා ඇත.')}</p>}
        {next?.action==='bookVisit'&&!flow.legacy&&<p>{t('Ravi asked to see the house. Saman, arrange a visit.|රවි නිවස බලන්න ඉල්ලුවා. සමන්, වෙලාවක් යොදන්න.')}</p>}
        <div role="status" ref={status} tabIndex={-1}>
          <p className="lk-role">{example?t('Automated example|ස්වයංක්‍රීය උදාහරණය'):t('Your group|ඔබේ කණ්ඩායම')} · {flow.history.length} / {flow.total}</p>
          {next?<>
            <h3>{example?t('Next|ඊළඟට'):mine?t('Your turn|ඔබේ වාරය'):t('Waiting for|රැඳී සිටින්නේ')}{waiting?' ':' · '}{t(people[next.actor])}</h3>
            {missingRent?<p className="lk-warning">{t('Refresh progress to see Ravi’s requested rent.|රවි ඉල්ලූ කුලිය බැලීමට ප්‍රගතිය නැවත බලන්න.')}</p>:<>
              <p className="lk-next">{(!example&&reviewPrompt(flow,waiting,t))||rentMessage(next.action,waiting,revising)}</p>
              {comparing&&<dl className="lk-rent-comparison">
                <dt>{t('Previous monthly offer|කලින් යෝජනා කළ මාසික කුලිය')}</dt><dd>{money(flow.rent)}</dd>
                <dt>{t('Ravi’s requested rent|රවි ඉල්ලූ මාසික කුලිය')}</dt><dd>{money(flow.requestedRent)}</dd>
              </dl>}
              {waiting&&<p className="lk-wait">{t('You don’t need to do anything right now.|දැනට ඔබට කිසිවක් කිරීමට අවශ්‍ය නැහැ.')}</p>}
            </>}
          </>:<>
            <h3>{t('Both confirmed key handover|දෙදෙනාම යතුරු භාරදීම තහවුරු කළා')}</h3>
            <p>{t('Two practice signatures. Deposit of Rs. 100,000 and first rent of Rs. 48,000 checked separately.|ආදර්ශ අත්සන් දෙකයි. රු. 100,000ක තැන්පතුව සහ රු. 48,000ක පළමු මාසයේ කුලිය වෙන වෙනම බැලුවා.')}</p>
            {flow.copyAccepted&&<p>{t('The corrected paper copy was accepted.|නිවැරදි කළ කඩදාසි පිටපත පිළිගත්තා.')}</p>}
          </>}
        </div>
        {!example&&<PrivateDraft key={[route,test.role,flow.draft?.id,next?.action].join('/')}
          flow={flow} mine={mine} busy={busy} t={t} send={data=>send('review',data)}/>}
        {commission&&<PrivateCommission key={route+kind} view={commission} kind={kind} example={example} busy={busy}
          chooseCase={choice=>navigate(true,route,choice)}
          send={(task,stars)=>load({action:'privateTest',mode:'fee',version:test.version,route,kind,task,stars})}/>}
        <div className="lk-buttons">
          {example&&!next&&flow.legacy&&<button disabled={busy} onClick={()=>send('withLink')}>{t('Try the example with Ravi’s enquiry|රවිගේ විමසීම සමඟ උදාහරණය බලන්න')}</button>}
          {!example&&mine&&!reviewing&&!missingRent&&(next.action!=='enquire'||reading)&&<button className="lk-primary" disabled={busy} onClick={()=>send('act')}>{next.action==='prepareDraft'?
            t(flow.change?'Prepare the revised draft for Maya|සංශෝධිත කෙටුම්පත මායාට සකසන්න':actions.prepareDraft):practiceButton(next.action,flow)}</button>}
          {example&&next&&(next.action!=='enquire'||reading)&&<>
            <button className="lk-primary" disabled={busy} onClick={()=>send('step')}>{t('Play one step|එක් පියවරක් බලන්න')}</button>
            <button disabled={busy} onClick={()=>send('finish')}>{t('Run all remaining example steps|ඉතිරි ආදර්ශ පියවර සියල්ල බලන්න')}</button>
          </>}
          <button disabled={busy} onClick={()=>navigate(!example,route)}>{example?t('Back to my group|මගේ කණ්ඩායමට යන්න'):t('Watch a separate example|වෙනම උදාහරණයක් බලන්න')}</button>
        </div>
        {flow.history.length>0&&<details>
          <summary>{t('Review completed steps|කළ පියවර බලන්න')}</summary>
          <ol>{flow.history.map((event,i)=><li key={i}>{t(people[event.actor])} · {event.action==='issue'&&event.rent
            ?t(`Offered Ravi ${perMonth(event.rent)}|රවිට ${perMonth(event.rent)}ක කුලියක් යෝජනා කළා`)
            :task(event.action)}{event.draftVersion&&<> · {t('Version|පිටපත')} {event.draftVersion}</>} {event.automated&&t('(automated)|(ස්වයංක්‍රීයයි)')}</li>)}</ol>
        </details>}
        <p>{t('Access ends|අවසරය අවසන් වන දිනය')} {new Date(test.expiresAt).toLocaleString('en-GB',{timeZone:'Asia/Colombo'})} · Sri Lanka</p>
      </>}
      <button type="button" disabled={busy} onClick={()=>load()}>{t('Refresh progress|ප්‍රගතිය නැවත බලන්න')}</button>
    </div>
  </section>;
}
