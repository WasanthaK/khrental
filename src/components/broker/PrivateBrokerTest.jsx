import {useState} from 'react';
import {actions,choose,people} from './lettingText.js';

const t=label=>choose(label,document.documentElement.lang.startsWith('si'));
const task=key=>t({
  prepareAdvert:'Prepare the agreed advert · Rs. 50,000|එකඟ වූ දැන්වීම සකසන්න · රු. 50,000',
  counter:'Ask for Rs. 48,000 a month|මසකට රු. 48,000ක් ඉල්ලන්න',
  provideSlips:'Add the two sample bank slips|ආදර්ශ බැංකු රිසිට්පත් දෙක එක් කරන්න',
  checkDeposit:'Confirm the Rs. 100,000 deposit|රු. 100,000ක තැන්පතුව තහවුරු කරන්න',
  checkRent:'Confirm the first Rs. 48,000 rent|පළමු මාසයේ රු. 48,000ක කුලිය තහවුරු කරන්න'
}[key]||actions[key]);

export default function PrivateBrokerTest({test,busy,load}) {
  const [route,setRoute]=useState('simple'),[example,show]=useState(false);
  const flow=test.routes?.[route][example?'example':'group'];
  const next=flow?.next;
  const mine=next?.actor===test.role;
  const send=mode=>load({action:'privateTest',mode,version:test.version,route});
  return <section className="lk-flow" data-role={next?.actor||test.role||'broker'} data-private-practice>
    <div className="lk-body">
      <h2>{t('Private rental test|පෞද්ගලික කුලී පරීක්ෂණය')}</h2>
      <p>{t('Practice only. Nothing is published, signed, sent or charged.|පුහුණුවට පමණි. කිසිවක් පළ කිරීම, අත්සන් කිරීම, යැවීම හෝ මුදල් අය කිරීම සිදු නොවේ.')}</p>
      {test.pending?<p className="lk-role">{t('Saman, wait for the test operator to approve your private group.|සමන්, පරීක්ෂණ නිලධාරියා කණ්ඩායම අනුමත කරන තෙක් රැඳී සිටින්න.')} <code>{test.reference}</code></p>:<>
        <p>{t('Saman approved for practice only|සමන්ට පුහුණුව සඳහා පමණක් අවසර ඇත')} · {t('Signed in as|පිවිසී ඇත්තේ')} {t(people[test.role])}</p>
        <label>{t('Agreement|ගිවිසුම')}
          <select disabled={busy} value={route} onChange={e=>setRoute(e.target.value)}>
            <option value="simple">{t('Simple agreement|සරල ගිවිසුම')}</option>
            <option value="notary">{t('External notary|බාහිර නොතාරිස්')}</option>
          </select>
        </label>
        <p>{t('Sample home in Colombo|කොළඹ ආදර්ශ නිවස')} · {t('Monthly rent|මාසික කුලිය')} Rs. {flow.rent.toLocaleString('en-US')}</p>
        <div role="status">
          <p className="lk-role">{example?t('Automated example|ස්වයංක්‍රීය උදාහරණය'):t('Your group|ඔබේ කණ්ඩායම')} · {flow.history.length} / {flow.total}</p>
          {next?<>
            <h3>{example?t('Next|ඊළඟට'):mine?t('Your turn|ඔබේ වාරය'):t('Waiting for|රැඳී සිටින්නේ')} · {t(people[next.actor])}</h3>
            <p className="lk-next">{task(next.action)}</p>
          </>:<>
            <h3>{t('Both confirmed key handover|දෙදෙනාම යතුරු භාරදීම තහවුරු කළා')}</h3>
            <p>{t('Two practice signatures. Deposit of Rs. 100,000 and first rent of Rs. 48,000 checked separately.|ආදර්ශ අත්සන් දෙකයි. රු. 100,000ක තැන්පතුව සහ රු. 48,000ක පළමු මාසයේ කුලිය වෙන වෙනම බැලුවා.')}</p>
            {flow.copyAccepted&&<p>{t('The corrected paper copy was accepted.|නිවැරදි කළ කඩදාසි පිටපත පිළිගත්තා.')}</p>}
            <p>{t('Next in this example, Maya owes Saman the agreed Rs. 50,000 fee. No real payment is due.|උදාහරණයේදී මීළඟට මායා සමන්ට එකඟ වූ රු. 50,000 ගෙවිය යුතුයි. සැබෑ ගෙවීමක් නැහැ.')}</p>
          </>}
        </div>
        <div className="lk-buttons">
          {!example&&mine&&<button className="lk-primary" disabled={busy} onClick={()=>send('act')}>{t('Do my practice step|මගේ පුහුණු පියවර කරන්න')}</button>}
          {example&&next&&<>
            <button className="lk-primary" disabled={busy} onClick={()=>send('step')}>{t('Play one step|එක් පියවරක් බලන්න')}</button>
            <button disabled={busy} onClick={()=>send('finish')}>{t('Run all remaining example steps|ඉතිරි ආදර්ශ පියවර සියල්ල බලන්න')}</button>
          </>}
          <button disabled={busy} onClick={()=>show(!example)}>{example?t('Back to my group|මගේ කණ්ඩායමට යන්න'):t('Watch a separate example|වෙනම උදාහරණයක් බලන්න')}</button>
        </div>
        {flow.history.length>0&&<details>
          <summary>{t('Review completed steps|කළ පියවර බලන්න')}</summary>
          <ol>{flow.history.map((event,i)=><li key={i}>{t(people[event.actor])} · {task(event.action)} {event.automated&&t('(automated)|(ස්වයංක්‍රීයයි)')}</li>)}</ol>
        </details>}
        <p>{t('Access ends|අවසරය අවසන් වන දිනය')} {new Date(test.expiresAt).toLocaleString('en-GB',{timeZone:'Asia/Colombo'})} · Sri Lanka</p>
      </>}
      <button type="button" disabled={busy} onClick={()=>load()}>{t('Refresh progress|ප්‍රගතිය නැවත බලන්න')}</button>
    </div>
  </section>;
}
