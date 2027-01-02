import {cleanListingText,hasListingArea,hasListingTitle} from '../../utils/listingCopy.js';
import {resumeSelection,saveSelection} from '../../utils/brokerSelection.js';
import {filterBrokers} from '../../utils/brokerEntry.js';
import {useState} from 'react';
import {sriTime} from './coordinationText.js';
import {choose} from './lettingText.js';

function BrokerScores({ratings,t}){
  const average=n=>Number(n).toFixed(1)+'/5';
  return <small className="block font-normal">{ratings?<>{ratings.owners&&<>{t('Owners|හිමිකරුවන්')} {average(ratings.owners)} </>}
    {ratings.renters&&<>{t('Renters|කුලී නිවැසියන්')} {average(ratings.renters)}</>}</>:t('Too few reviews|ඇගයීම් ප්‍රමාණවත් නැත')}</small>;
}

function AppointmentForm({homes,brokers,submit,busy,t,practice,entry,storageKey,assigned=false}){
  const [saved]=useState(()=>resumeSelection(storageKey,homes,brokers));
  const [selected,pick]=useState(saved.property);
  const [term,search]=useState('');
  const [agent,select]=useState(saved.broker);
  const selectBroker=value=>{
    select(value);saveSelection(storageKey,{property:selected,broker:value});
  };
  const matches=entry?filterBrokers(brokers,term):[];
  const chosen=matches.find(b=>b.id===agent);
  const home=homes.find(h=>h.id===selected);
  if(!brokers.length){return <p role="status">{t('No approved brokers are available yet. Check again later.|තවම අනුමත තැරැව්කරුවන් නැහැ. පසුව නැවත බලන්න.')}</p>;}
  return <>
    {entry&&<div className="broker-search">
      <label>{t('Search by name or district|නම හෝ දිස්ත්‍රික්කය අනුව සොයන්න')}
        <input type="search" maxLength={140} value={term} disabled={busy}
          onChange={event=>{search(event.target.value);selectBroker('');}}/>
      </label>
      <p role="status">{matches.length?t('Approved brokers|අනුමත තැරැව්කරුවන්')+' · '+matches.length:
        t('No matches. Try a different name or district.|ගැළපෙන අය නැහැ. වෙනත් නමක් හෝ දිස්ත්‍රික්කයක් උත්සාහ කරන්න.')}</p>
      {!matches.length&&<button type="button" onClick={()=>search('')}>{t('Show all brokers|සියල්ල පෙන්වන්න')}</button>}
      {matches.length>0&&<ul>
        {matches.map(b=><li key={b.id}>
          {!assigned?<button type="button" disabled={busy} aria-pressed={agent===b.id} onClick={()=>selectBroker(b.id)}>
            <span>{b.name} · {b.district}<BrokerScores ratings={b.ratings} t={t}/></span><strong>{agent===b.id?t('Selected|තෝරා ඇත'):t('Choose|තෝරන්න')}</strong>
          </button>:<span>{b.name} · {b.district}<BrokerScores ratings={b.ratings} t={t}/></span>}
        </li>)}
      </ul>}
      {!homes.length&&assigned&&<p>{t('Your current appointments are below. You can search here without changing them.|දැනට ඇති පත්වීම් පහත බලන්න. ඒවා වෙනස් නොකර මෙහි සෙවිය හැකියි.')}</p>}
      {!homes.length&&!assigned&&<p>{t('To invite a broker, add a home that is not already assigned. You approve the advert later.|ආරාධනා කිරීමට තවම පවරා නැති නිවසක් එක් කරන්න. දැන්වීම පසුව අනුමත කරන්න.')}</p>}
    </div>}
    {homes.length>0&&(!entry||chosen)&&<form key={chosen?.id} className="ad-actions" data-appoint onChange={event=>{
      if(['fee','period','agent'].includes(event.target.name)){event.currentTarget.elements.agree.checked=false;}
    }} onSubmit={event=>{
      event.preventDefault();
      const form=new FormData(event.currentTarget);
      submit({action:'appoint',property:selected,broker:form.get('agent'),days:Number(form.get('period')),fee:Number(form.get('fee')),agree:form.has('agree')});
    }}>
      <label>{t('Which home?|කුමන නිවසද?')}
        <select name="property" required value={selected} onChange={event=>{
          pick(event.target.value);saveSelection(storageKey,{property:event.target.value,broker:agent});
        }}>
          <option value="">{t('Choose a home|නිවසක් තෝරන්න')}</option>
          {homes.map(h=><option key={h.id} value={h.id}>{h.name} · {h.private?t('Private|පෞද්ගලික'):t('Listed|පළ කර ඇත')}</option>)}
        </select>
      </label>
      {entry?<><input type="hidden" name="agent" value={chosen.id}/><p role="status"><strong>{chosen.name}</strong> · {chosen.district}</p></>:
      <label>{t('Find a broker|තැරැව්කරුවෙකු සොයන්න')}
        <select required name="agent" defaultValue="">
          <option value="">{t('Choose a broker|තැරැව්කරුවෙකු තෝරන්න')}</option>
          {brokers.map(b=><option key={b.id} value={b.id}>{b.name} · {b.district}</option>)}
        </select>
      </label>}
      <label>{t('Broker fee (Rs.)|තැරැව් ගාස්තුව (රු.)')}
        <input key={selected} name="fee" readOnly={practice} type="number" inputMode="numeric" required min="1" max="99999999" defaultValue={home?.rent||''}/>
      </label>
      <label>{t('Appoint for|පත් කරන කාලය')}
        <select name="period" defaultValue="30">{(practice?[30]:[7,14,30,60,90]).map(n=><option key={n} value={n}>{n} {t('days|දින')}</option>)}</select>
      </label>
      {home&&!home.rent&&<p role="alert">{t('Add the monthly rent to this home first.|පළමුව නිවසේ මාසික කුලිය ඇතුළත් කරන්න.')}</p>}
      <p>{t('The broker accepts first. You then approve advertising and new enquiries. You choose the renter and approve the agreement.|තැරැව්කරු මුලින් පිළිගනී. ඉන්පසු ඔබ දැන්වීම හා නව විමසීම් භාර දීම අනුමත කරන්න. කුලී නිවැසියා තෝරා ගිවිසුම අනුමත කරන්නේ ඔබයි.')}</p>
      <label className="home-agree"><input key={selected} type="checkbox" name="agree" required/>
        {practice?t('I accept the sample fee. No money will move.|මම ආදර්ශ ගාස්තුව පිළිගනිමි. මුදල් හුවමාරු නොවේ.'):t('I agree to pay this fee by bank transfer or deposit at key handover.|යතුරු භාර දෙන විට බැංකු මාරුවකින් හෝ තැන්පතුවකින් මෙම ගාස්තුව ගෙවීමට එකඟ වෙමි.')}</label>
      <button className="lk-primary" disabled={busy||!home?.rent}>{t('Invite broker|තැරැව්කරුට ඇරයුම් කරන්න')}</button>
    </form>}
    {!practice&&!assigned&&<a className="ad-preview" href={entry?.addHome||'/dashboard/properties/new?country=LK&private=1'}>{t('Add a private home|පෞද්ගලික නිවසක් එක් කරන්න')}</a>}
  </>;
}

export default function HomeAppointments({owner,placements,brokers,submit,busy,notice,refresh,entry,storageKey,practice=false,si=document.documentElement.lang.startsWith('si')}){
  const t=pair=>choose(pair,si);
  const money=n=>t('Rs. |රු. ')+Number(n).toLocaleString('en-LK');
  if(!placements||(!owner&&!placements.items.length&&!notice)){return null;}
  const {items,homes}=placements;
  return <details className="lk-flow ad-kit" data-role={owner?'owner':'broker'} data-homes={owner?'owner':'broker'} open={!!entry||practice||items.length>0||!!notice}>
    <summary>{entry?t('Choose a broker for your home|ඔබේ නිවස සඳහා තැරැව්කරුවෙකු තෝරන්න'):owner?t('Appoint a broker|තැරැව්කරුවෙකු පත් කරන්න'):t('Homes to manage|ඔබට භාර දුන් නිවාස')}</summary>
    <div className="lk-body">
      {notice&&<p role="status">{notice}</p>}
      {entry&&<AppointmentForm assigned={items.length>0&&!homes.length} key={items.length} {...{homes,brokers,busy,submit,t,practice,entry,storageKey}}/>}
      {items.map(row=>{
        const act=(action,fields={})=>submit({action,id:row.id,revision:row.revision,...fields});
        if(row.status==='orphaned'){return <article className="home-task" key={row.id} data-home-status="orphaned">
          <h3>{row.name}</h3>
          <p>{t('The administrator who appointed the broker no longer has access. End this appointment to choose a broker. Past enquiries stay private.|තැරැව්කරු පත් කළ පරිපාලකයාට දැන් ප්‍රවේශය නැහැ. නව පත්වීමක් සඳහා මෙම පත්වීම අවසන් කරන්න. පෙර විමසීම් පෞද්ගලිකව පවතී.')}</p>
          <button disabled={busy} data-end-home onClick={()=>act('stopHome')}>{t('End this appointment|මෙම පත්වීම අවසන් කරන්න')}</button>
        </article>;}
        return <article key={row.id} className="home-task" data-home-status={row.status}>
          <h3>{owner?row.name:row.title}{row.area?' · '+row.area:''}</h3>
          {owner&&<strong>{row.broker}</strong>}
          <p>{t('Monthly rent|මාසික කුලිය')} {money(row.rent)} · {t('Broker fee|තැරැව් ගාස්තුව')} {money(row.fee)}</p>
          {practice&&!row.expires?<p>{t('30 days from appointment|පත් කළ දින සිට දින 30ක්')}</p>:
            <p>{t('Until|අවසන් දිනය')} {sriTime(Date.parse(row.expires),si)}</p>}
          {!owner&&row.status==='invited'&&<p>{t('Owner rating|හිමිකරුගේ ඇගයීම')} · {row.ownerRating?Number(row.ownerRating).toFixed(1)+'/5':t('Too few reviews|ඇගයීම් ප්‍රමාණවත් නැත')}</p>}
          {row.status==='invited'&&(owner?<p>{row.broker} {t('must accept next. You have not yet approved advertising.|ඇරයුම පිළිගත යුතුයි. දැන්වීම පළ කිරීමට ඔබ තවම අනුමැතිය දී නැහැ.')}</p>:<>
            <p>{t('You handle new enquiries through signing. The owner approves publication, chooses the renter and pays your fee at key handover.|ගිවිසුම අත්සන් කරන තෙක් නව විමසීම් ඔබ භාර ගන්න. හිමිකරු දැන්වීම අනුමත කර කුලී නිවැසියා තෝරා යතුරු භාර දෙන විට ගාස්තුව ගෙවයි.')}</p>
            <form className="ad-actions" data-prepare-home onInput={e=>e.target.setCustomValidity('')} onSubmit={event=>{
              event.preventDefault();
              const form=new FormData(event.currentTarget);
              const {headline,area}=event.currentTarget.elements;
              if(!practice){
                if(!hasListingTitle(headline.value)){
                  headline.setCustomValidity(t('Describe the home in the title.|මාතෘකාවෙන් නිවස විස්තර කරන්න.'));
                  headline.reportValidity();return;
                }
                if(!hasListingArea(area.value)){
                  area.setCustomValidity(t('Enter a town or neighbourhood.|නගරය හෝ ප්‍රදේශය ඇතුළත් කරන්න.'));
                  area.reportValidity();return;
                }
              }
              act('acceptHome',{headline:cleanListingText(form.get('headline')),locationLabel:cleanListingText(form.get('area'))});
            }}>
              <label>{t('Advert title|දැන්වීමේ මාතෘකාව')}<input name="headline" readOnly={practice} required maxLength="150" placeholder={t('Two-bedroom flat with parking|වාහන නැවතුම් සහිත නිදන කාමර දෙකක මහල් නිවසක්')}
                defaultValue={!practice&&!hasListingTitle(row.title)?'':row.title}/></label>
              <label>{t('Town or area|නගරය හෝ ප්‍රදේශය')}<input name="area" readOnly={practice} required={!practice||!!row.area} maxLength="120" placeholder={t('Town or neighbourhood|නගරය හෝ ප්‍රදේශය')}
                defaultValue={!practice&&!hasListingArea(row.area)?'':row.area}/></label>
              <p>{t('Keep the exact address and personal details private.|නිශ්චිත ලිපිනය හා පෞද්ගලික විස්තර ඇතුළත් නොකරන්න.')}</p>
              <button disabled={busy} className="lk-primary" data-accept-home>{t('Accept and send advert for review|පිළිගෙන දැන්වීම අනුමැතියට යවන්න')}</button>
            </form>
          </>)}
          {row.status==='accepted'&&(owner?<>
            <p>{t('Advert|දැන්වීම')} · <strong>{row.title}</strong>{row.area?' · '+row.area:''}</p>
            <p>{practice?t('Only your test group can see this advert.|මෙම දැන්වීම පෙනෙන්නේ ඔබේ පරීක්ෂණ කණ්ඩායමට පමණයි.'):t('You decide now. Publish this home and let the broker share the public photos and link and handle new enquiries with renter consent.|දැන් තීරණය ඔබේ. නිවස පළ කර පොදු ඡායාරූප හා සබැඳිය බෙදා ගැනීමටත් කුලී නිවැසියාගේ අවසරය ඇතිව නව විමසීම් භාර ගැනීමටත් ඉඩ දෙන්න.')}</p>
            <button disabled={busy} className="lk-primary" data-publish-home onClick={()=>act('publishHome')}>{practice?t('Approve private advert|පෞද්ගලික දැන්වීම අනුමත කරන්න'):t('Approve and publish|අනුමත කර පළ කරන්න')}</button>
          </>:<p>{t('The owner must approve publication next.|මීළඟට හිමිකරු දැන්වීම අනුමත කළ යුතුයි.')}</p>)}
          {row.status==='published'&&<p>{owner?row.broker+' '+t('handles new enquiries. You can follow each one below.|නව විමසීම් භාර ගනී. ඔබට ඒවා පහතින් බලන්න පුළුවන්.'):
            t('Use Share a property below. You handle new enquiries until signing.|පහත නිවසක විස්තර බෙදා ගන්න තෝරන්න. අත්සන් කරන තෙක් නව විමසීම් ඔබ භාර ගන්න.')}</p>}
          {row.status==='unavailable'&&<p>{t('This home is unavailable. The broker link is paused. Check availability before sharing again.|නිවස දැන් ලබා ගත නොහැකියි. තැරැව්කරුගේ සබැඳිය නවතා ඇත. නැවත බෙදා ගැනීමට පෙර බලන්න.')}</p>}
          {row.status==='resume'&&(owner?<>
            <p>{t('New enquiries come to you. To let the broker handle them again, approve a new link. The old link stays closed.|නව විමසීම් ඔබට ලැබේ. ඒවා නැවත තැරැව්කරුට භාර දීමට අලුත් සබැඳිය අනුමත කරන්න. පැරණි සබැඳිය ක්‍රියා නොකරයි.')}</p>
            <button className="lk-primary" disabled={busy} data-resume-home onClick={()=>act('resumeHome')}>{t('Approve new link|නව සබැඳිය අනුමත කරන්න')}</button>
          </>:<p>{t('The owner handles new enquiries until they approve a new link. Remove the old advert.|නව සබැඳිය අනුමත කරන තෙක් නව විමසීම් හිමිකරු භාර ගනී. පැරණි දැන්වීම ඉවත් කරන්න.')}</p>)}
          {row.status==='paused'&&<p>{t('Broker unavailable. End this appointment to choose someone else.|තැරැව්කරු දැනට නැහැ. වෙනත් අයෙකු තෝරා ගැනීමට පත්වීම අවසන් කරන්න.')}</p>}
          {!practice&&<details><summary>{t('End appointment|පත්වීම අවසන් කරන්න')}</summary>
            <p>{t('The broker loses the link and access to these enquiries. The listing stays as it is.|තැරැව්කරුගේ සබැඳිය හා මෙම විමසීම්වලට ප්‍රවේශය නතර වෙයි. නිවසේ දැන්වීම වෙනස් නොවේ.')}</p>
            <button disabled={busy} data-end-home onClick={()=>act('stopHome')}>{t('Confirm end|අවසන් කිරීම තහවුරු කරන්න')}</button>
          </details>}
        </article>;
      })}
      {!entry&&owner&&(!practice||!items.length)&&(items.length?<details><summary>{t('Appoint for another home|වෙනත් නිවසකට පත් කරන්න')}</summary>
        <AppointmentForm {...{homes,brokers,busy,submit,t,practice}}/></details>:<AppointmentForm {...{homes,brokers,busy,submit,t,practice}}/>)}
      {entry&&items.length>0&&!homes.length&&<a className="ad-preview" href={entry.addHome}>
        {t('Add another home|තවත් නිවසක් එක් කරන්න')}</a>}
      {!practice&&<button type="button" disabled={busy} onClick={refresh}>{t('Refresh|නැවත බලන්න')}</button>}
    </div>
  </details>;
}
