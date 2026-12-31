import {useState} from 'react';
import {people} from './lettingText.js';

const taskText={
  transfer:'Add a bank transfer slip|බැංකු මාරු රිසිට්පත එක් කරන්න',
  deposit:'Add a bank deposit slip|බැංකු තැන්පතු රිසිට්පත එක් කරන්න',
  late:'Let the payment deadline pass|ගෙවීමේ දිනය ඉක්මවූ අවස්ථාව බලන්න',
  claim:'Report nonpayment with the invoice and bank statement|බිල්පත හා බැංකු ප්‍රකාශය සමඟ නොගෙවීම ගැන පැමිණිලි කරන්න',
  challenge:'Challenge with a sample slip for the wrong payment|වෙනත් ගෙවීමක රිසිට්පතක් ඉදිරිපත් කර විරෝධය දක්වන්න',
  review:'Compare the slip with {broker}’s invoice and statement|රිසිට්පත {broker}ගේ බිල්පත හා බැංකු ප්‍රකාශය සමඟ සසඳන්න',
  appeal:'Ask for a second review of the evidence|සාක්ෂි නැවත පරීක්ෂා කරන ලෙස ඉල්ලන්න',
  decision:'Recheck the evidence and decide the appeal|සාක්ෂි නැවත පරීක්ෂා කර අභියාචනය තීරණය කරන්න',
  credit:'Confirm bank credit and add a receipt|බැංකුවට මුදල ලැබුණු බව තහවුරු කර රිසිට්පත එක් කරන්න',
  missing:'Report missing credit with a bank statement|මුදල නොලැබුණු බව බැංකු ප්‍රකාශය සමඟ දන්වන්න',
  rateBroker:'Rate {broker}’s service|{broker}ගේ සේවය අගයන්න',
  rateOwner:'Rate {owner}’s handling of the appointment|{owner} කටයුතු කළ ආකාරය අගයන්න'
};
const guidance={
  due:'{owner} owes {broker} the agreed fee. A bank slip alone cannot confirm receipt.|{owner} {broker}ට එකඟ වූ ගාස්තුව ගෙවිය යුතුයි. බැංකු රිසිට්පත පමණක් මුදල් ලැබුණු බව තහවුරු කරන්නේ නැහැ.',
  overdue:'The example due date passed. {broker} can report an unpaid fee with evidence.|ආදර්ශ ගෙවීමේ දිනය පසු වී ඇත. {broker}ට සාක්ෂි සමඟ පැමිණිලි කළ හැකියි.',
  claim:'Complaint open. {owner} can pay or show proof. Nothing is restricted during review.|පැමිණිල්ල විවෘතයි. {owner}ට ගෙවීමට හෝ සාක්ෂි පෙන්වීමට හැකියි. පරීක්ෂාව අතරතුර සීමා නැහැ.',
  review:'This slip is for rent paid to {owner}. A reviewer must check the mismatch.|මෙය {owner}ට ගෙවූ කුලියේ රිසිට්පතයි. වෙනස පරීක්ෂකයකු බැලිය යුතුයි.',
  finding:'Review found no payment to {broker}. {owner} may appeal or pay the fee.|පරීක්ෂාවෙන් {broker}ට ගෙවූ බව තහවුරු වුණේ නැහැ. {owner}ට අභියාචනා කිරීමට හෝ ගෙවීමට හැකියි.',
  appeal:'Appeal open. A second reviewer checks the evidence before any decision.|අභියාචනය විවෘතයි. තීරණයට පෙර වෙනත් පරීක්ෂකයෙක් සාක්ෂි බලනවා.',
  unpaid:'Appeal reviewed. The fee remains unpaid. {owner} can now settle by bank.|අභියාචනය පරීක්ෂා කළා. ගාස්තුව ගෙවා නැහැ. {owner}ට දැන් බැංකුවෙන් ගෙවිය හැකියි.',
  checking:'Slip received. {broker} must check the bank credit and issue a receipt.|රිසිට්පත ලැබුණා. {broker} බැංකු බැරවීම බලා ලදුපතක් නිකුත් කළ යුතුයි.',
  correction:'Credit missing. Trace the original payment before confirming it. Do not pay twice.|බැරවීම නොපෙනේ. මුල් ගෙවීම සොයා තහවුරු කරන්න. නැවත ගෙවන්න එපා.',
  rating:'Payment verified. Scores stay hidden until both people have rated.|ගෙවීම තහවුරු කළා. දෙදෙනාම අගයන තුරු ලකුණු පෙන්වන්නේ නැහැ.',
  complete:'Payment verified and both ratings saved privately.|ගෙවීම තහවුරු කර ඇගයීම් දෙකම පෞද්ගලිකව සුරැකුවා.'
};

function Slip({item,t}) {
  return <p>{t(item.method==='transfer'?'Transfer|මුදල් මාරුව':'Bank deposit|බැංකු තැන්පතුව')} · {t('Rs. |රු. ')}{item.amount.toLocaleString('en-US')} → {item.recipient==='Saman'?t('{broker}'):item.recipient==='Maya'?t('{owner}'):item.recipient} · {item.date} · {item.ref}</p>;
}

export default function PrivateCommission({t,view,kind,example,chooseCase,busy,send}) {
  const who=role=>t(role==='reviewer'?'Practice reviewer|ආදර්ශ පරීක්ෂක':people[role]);
  const [stars,setStars]=useState('');
  const {actor,stage,tasks,history}=view;
  const rating=tasks.some(task=>task==='rateBroker'||task==='rateOwner');
  return <section className="lk-commission" aria-labelledby="fee-title" data-role={actor} data-fee-stage={stage}>
    <h3 id="fee-title">{t('Broker fee|තැරැව්කරුගේ ගාස්තුව')} · {t('Rs. |රු. ')}{view.amount.toLocaleString('en-US')}</h3>
    {example&&<label>{t('Payment example|ගෙවීමේ උදාහරණය')}
      <select disabled={busy} value={kind} onChange={e=>chooseCase(e.target.value)}>
        <option value="paid">{t('Paid on time|නියමිත වේලාවට ගෙවීම')}</option>
        <option value="unpaid">{t('Unpaid fee and complaint|නොගෙවූ ගාස්තුව සහ පැමිණිල්ල')}</option>
      </select>
    </label>}
    <p>{t('Sample records only. Bank checks and reviews are simulated. No account or rating is affected.|ආදර්ශ වාර්තා පමණයි. බැංකු හා සාක්ෂි පරීක්ෂා ආදර්ශ පමණයි. සැබෑ ගිණුම් හෝ ඇගයීම් වෙනස් නොවේ.')}</p>
    <div aria-live="polite" aria-atomic="true">
      <p className="lk-role">{actor?<>{t(example?'Next|ඊළඟට':tasks.length?'Your turn|ඔබේ වාරය':'Waiting for|රැඳී සිටින්නේ')} · {who(actor)}</>:t('Fee settled · Both rated|ගාස්තුව ගෙවා දෙදෙනාම ඇගයුවා')}</p>
      <p>{t(guidance[stage])}</p>
      {view.paused&&<p className="lk-warning">{t('Practice pause on new listings and appointments only. Existing tenancies continue.|පුහුණුවේදී නව දැන්වීම් හා පත්කිරීම් පමණක් නවතා ඇත. පවතින කුලී ගිවිසුම් දිගටම ක්‍රියාත්මකයි.')}</p>}
      {view.dispute==='resolved'&&<p>{t('Complaint resolved. No restrictions remain in this example.|පැමිණිල්ල විසඳා ඇත. මෙම උදාහරණයේ සීමා තවදුරටත් නැහැ.')}</p>}
      {view.scores&&<dl>
        <dt>{t('{owner} rated {broker}|{owner} {broker}ට දුන් ලකුණු')}</dt><dd>{view.scores.broker} / 5</dd>
        <dt>{t('{broker} rated {owner}|{broker} {owner}ට දුන් ලකුණු')}</dt><dd>{view.scores.owner} / 5</dd>
      </dl>}
    </div>
    {(view.claim||view.proof)&&<div className="lk-evidence">
      <strong>{t('Sample evidence · Account numbers hidden|ආදර්ශ සාක්ෂි · ගිණුම් අංක සඟවා ඇත')}</strong>
      {view.claim&&<p>{view.claim.invoice} · {t('{broker}’s invoice and statement showing no credit at the time of complaint.|පැමිණිලි කළ විට මුදල් නොලැබුණු බව පෙන්වන {broker}ගේ බිල්පත හා බැංකු ප්‍රකාශය.')}</p>}
      {view.challenge&&<><strong>{t('Wrong recipient and amount|ලබන්නා හා මුදල වැරදියි')}</strong><Slip t={t} item={view.challenge}/></>}
      {view.proof&&<Slip t={t} item={view.proof}/>}
      {view.receipt&&<p>{t('Slip, bank credit and receipt match|බැංකු රිසිට්පත, බැරවීම හා ලදුපත ගැළපේ')} · {view.receipt}</p>}
    </div>}
    {tasks.length>0&&<div className="lk-buttons">
      {rating&&!example&&<label>{t('Your rating|ඔබේ ඇගයීම')}
        <select value={stars} disabled={busy} onChange={e=>setStars(e.target.value)}>
          <option value="">{t('Choose a score|ලකුණු තෝරන්න')}</option>
          {[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}
        </select>
      </label>}
      {tasks.map((task,i)=><button key={task} type="button" disabled={busy||(rating&&!example&&!stars)}
        className={i===0?'lk-primary':''} onClick={()=>send(example?'play':task,rating&&!example?Number(stars):null)}>
        {example&&t('Simulate · |ආදර්ශය · ')}{t(taskText[task])}
      </button>)}
    </div>}
    {history.length>0&&<details><summary>{t('Fee history|ගාස්තු ඉතිහාසය')} ({history.length})</summary>
      <ol>{history.map((event,i)=><li key={i}>{who(event.actor)} · {t(taskText[event.task])}
        {(example||event.actor==='reviewer')&&t(' (simulated)| (ආදර්ශය)')}</li>)}</ol>
    </details>}
  </section>;
}
