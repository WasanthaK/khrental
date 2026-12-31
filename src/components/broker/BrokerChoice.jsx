import {useState} from 'react';
import {labels} from './coordinationText.js';

export default function BrokerChoice({broker,t,busy,choices,send,refresh}) {
  const [selected,select]=useState(null);
  return <>
    <p data-broker-choice>
        <strong>{broker}</strong> · {t('The owner proposes this broker to coordinate your viewing and next steps through signing. You can stay with the owner instead.|බැලීමේ සිට අත්සන් කිරීම දක්වා කටයුතු සඳහා හිමිකරු මෙම තැරැව්කරු යෝජනා කරයි. ඔබට හිමිකරු සමඟම ඉදිරියට යා හැකියි.')}
      </p>
    {selected?<form className="lk-form" onSubmit={e=>{e.preventDefault();send(selected,{});}}>
      <h4>{t(labels[selected])}</h4>
      {selected==='allowBroker'&&<p>{t('Broker|තැරැව්කරු')} · {broker}</p>}
      <button className="lk-primary" type="submit" disabled={busy}>{t('Confirm|තහවුරු කරන්න')}</button>
      <button type="button" onClick={()=>select(null)} disabled={busy}>{t('Cancel|අවලංගු කරන්න')}</button>
    </form>:<div className="lk-buttons">
      {choices.map(key=><button key={key} data-task={key} className="lk-secondary" disabled={busy}
        type="button" onClick={()=>select(key)}>{t(labels[key])}</button>)}
      {refresh&&<button type="button" disabled={busy} data-refresh onClick={refresh}>{t('Refresh|නැවත බලන්න')}</button>}
    </div>}
  </>;
}
