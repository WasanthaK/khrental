import {useState} from 'react';
import {people} from './lettingText.js';

export function reviewPrompt(flow,waiting,t) {
  switch(flow.next?.action) {
  case 'prepareDraft':
    if(flow.change) {
      return t(waiting?'{actor} needs to prepare the revised draft for {owner}.|{actor} සංශෝධිත කෙටුම්පත {owner}ට සකස් කර දිය යුතුයි.':
        'Apply the requested change and send the new version to {owner}.|ඉල්ලූ වෙනස කර අලුත් පිටපත {owner}ට යවන්න.');
    }
    break;
  case 'shareDraft':
    return t(waiting?'{actor} needs to review this version before {renter} can approve it.|{renter} අනුමත කිරීමට පෙර {actor} මේ පිටපත පරීක්ෂා කළ යුතුයි.':
      'Read the agreement. Approve it for {renter} or ask {broker} for a change.|ගිවිසුම කියවන්න. එය අනුමත කර {renter}ට යවන්න හෝ {broker}ගෙන් වෙනසක් ඉල්ලන්න.');
  case 'approveDraft':
    return t(waiting?'{actor} needs to review this version before {broker} can arrange signing.|{broker} අත්සන් කිරීමට වේලාවක් යොදා ගැනීමට පෙර {actor} මේ පිටපත පරීක්ෂා කළ යුතුයි.':
      'Read the agreement. Approve it or ask {broker} for a change.|ගිවිසුම කියවන්න. අනුමත කරන්න හෝ {broker}ගෙන් වෙනසක් ඉල්ලන්න.');
  case 'scheduleSigning':
    return t(waiting?'{actor} needs to arrange signing with {owner} and {renter}.|{actor} {owner} සහ {renter} සමඟ අත්සන් කිරීමට වේලාවක් යොදා ගත යුතුයි.':
      'Arrange signing with {owner} and {renter}.|{owner} සහ {renter} සමඟ අත්සන් කිරීමට වේලාවක් යොදා ගන්න.');
  }
}

function Decisions({draft,owner,t,busy,send}) {
  const [read,acknowledge]=useState(false);
  const [choice,select]=useState('');
  const [changing,change]=useState(false);
  if(changing) {
    return <form className="lk-form" onSubmit={e=>{
      e.preventDefault();
      if(choice&&!busy) {send(choice);}
    }}>
      <fieldset className="lk-choices" disabled={busy}>
        <legend>{t('What should {broker} change?|{broker} වෙනස් කළ යුත්තේ කුමක්ද?')}</legend>
        {draft.options.map((o,i)=><label key={o.choice} className="lk-check">
          <input type="radio" name="draftChange" value={o.choice} required autoFocus={i===0}
            checked={choice===o.choice} onChange={()=>select(o.choice)}/>
          {t(o.label)}
        </label>)}
      </fieldset>
      <p>{t('{broker} will prepare a new version. {owner} and {renter} must both review it again.|{broker} අලුත් පිටපතක් සකස් කරයි. {owner} සහ {renter} දෙදෙනාම එය නැවත පරීක්ෂා කළ යුතුයි.')}</p>
      <button type="submit" className="lk-primary" disabled={busy||!choice}>{t('Send request to {broker}|ඉල්ලීම {broker}ට යවන්න')}</button>
      <button type="button" disabled={busy} onClick={()=>{change(false);select('');}}>{t('Cancel|අවලංගු කරන්න')}</button>
    </form>;
  }
  return <div className="lk-buttons">
    <label className="lk-check">
      <input type="checkbox" checked={read} disabled={busy} onChange={e=>acknowledge(e.target.checked)}/>
      {t(`I have read version ${draft.version} of this agreement.|මම මේ ගිවිසුමේ ${draft.version} වන පිටපත කියවූවෙමි.`)}
    </label>
    <button type="button" className="lk-primary" disabled={busy||!read} onClick={()=>send('approve')}>
      {t(owner?`Approve version ${draft.version} and share with {renter}|${draft.version} වන පිටපත අනුමත කර {renter}ට යවන්න`:
        `Approve version ${draft.version}|${draft.version} වන පිටපත අනුමත කරන්න`)}
    </button>
    <button type="button" disabled={busy} onClick={()=>{acknowledge(false);change(true);}}>
      {t('Request a change|වෙනසක් ඉල්ලන්න')}
    </button>
  </div>;
}

export default function PrivateDraft({flow,mine,busy,t,send}) {
  const {draft,change,next,recheck}=flow;
  const pending=next?.action==='prepareDraft';
  const reviewing=next?.action==='shareDraft'||next?.action==='approveDraft';
  const decide=mine&&reviewing;
  if(!reviewing&&!pending&&!draft) {return null;}
  const version=draft&&t(`Practice agreement · Version ${draft.version}|ආදර්ශ ගිවිසුම · ${draft.version} වන පිටපත`);
  const document=draft&&<article className="lk-contract" aria-label={version}>
    <h3>{version}</h3>
    <p>{t('Fictional terms for practice only. No signature or payment is due here.|පුහුණුවට පමණක් සකස් කළ ආදර්ශ කොන්දේසි. මෙහිදී අත්සන් හෝ ගෙවීම් අවශ්‍ය නැත.')}</p>
    {draft.clauses.map(([heading,...lines],i)=><section key={heading}>
      <h4>{i+1}. {t(heading)}</h4>
      {lines.map(line=><p key={line}>{t(line)}</p>)}
    </section>)}
  </article>;
  return <>
    {recheck&&<p className="lk-warning">{t('The earlier share did not show the full text. {owner} needs to check it now.|කලින් යැවූ විට සම්පූර්ණ ගිවිසුම පෙන්වූයේ නැහැ. දැන් {owner} එය පරීක්ෂා කළ යුතුයි.')}</p>}
    {change&&(pending||reviewing)&&<aside className="lk-revision">
      <strong>{t(people[change.by])} · {t(pending?'Requested change|ඉල්ලූ වෙනස':`Change in version ${change.version}|${change.version} වන පිටපතේ වෙනස`)}</strong>
      <p>{t('Previous term|පෙර කොන්දේසිය')} — {t(change.before)}</p>
      <p>{t(pending?'Requested term|ඉල්ලූ කොන්දේසිය':'New term|නව කොන්දේසිය')} — {t(change.after)}</p>
    </aside>}
    {draft&&(decide?document:<details><summary>{version}</summary>{document}</details>)}
    {decide&&(draft?
      <Decisions draft={draft} owner={next.actor==='owner'} t={t} busy={busy} send={choice=>send({draftId:draft.id,choice,read:choice==='approve'})}/>:
      <p role="alert">{t('Refresh progress to load the full draft before approving.|අනුමත කිරීමට පෙර සම්පූර්ණ කෙටුම්පත ලබා ගැනීමට ප්‍රගතිය යළි බලන්න.')}</p>)}
  </>;
}
