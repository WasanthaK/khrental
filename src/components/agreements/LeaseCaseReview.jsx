import React, {useEffect,useState} from 'react';
import './LeaseCaseReview.css';

const fields={language:'Language',premises:'Home',dates:'Term',rent:'Monthly rent',deposit:'Deposit',body:'Wording',annexes:'Attachments'};
const tasks={authority:'Owner checks',classification:'Lease type',notary:'Notary appointment',duty:'Stamp duty check',
  filing:'Filing',handover:'Move-in checks'};
const referral={
  'country-review':'Local review is needed before you continue.',
  'registered-title':'Ask a professional to check the registered title.',
  'unknown-title':'Confirm the type of title with a professional.',
  'district-review':'Confirm which office can handle this property.',
  'signer-review':'Check the arrangements for signing from abroad.',
  'premises-review':'Ask about a lease for this type of property.',
  'language-review':'The wording needs a language review.',
  'amount-review':'Check the rent and deposit against the wording.',
  'rule-review':'A professional needs to check the current requirements.'
};
const localTime=value=>new Date(value).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});
const money=value=>'LKR '+Number(value).toLocaleString('en-US',{maximumFractionDigits:2});
const display=(field,value)=>field==='annexes'?value.map(a=>a.name+' — '+a.content).join('\n') || 'None':
  field==='rent'||field==='deposit'?money(value):field==='language'?({en:'English',si:'Sinhala',ta:'Tamil'})[value]:value;

function Changes({record}) {
  if (!record.previous) {return null;}
  return <details className="changes"><summary>What changed in version {record.version}?</summary>
    {record.changes.map(key=><section key={key}><h3>{fields[key]}</h3>
      <strong>Before</strong><p>{display(key,record.previous[key])}</p>
      <strong>Now</strong><p>{display(key,record.package[key])}</p></section>)}
    <p>Both people need to review this version again.</p>
  </details>;
}

function Wording({doc}) {
  return <article>{doc.body.split('\n\n').map((block,index)=>{
    const [heading,...lines]=block.split('\n');
    return <section key={index}><h3>{heading}</h3><p>{lines.join('\n')}</p></section>;
  })}
  {doc.annexes.map((item,i)=><section key={i}><h3>{item.name}</h3><p>{item.content}</p></section>)}</article>;
}

function PrivateReview({record,act,pending}) {
  const selected=record.privateReview;
  const quote=selected?.quote;
  const replace=!selected || ['conflict','declined','expired','suspended'].includes(selected.status);
  if (!record.lawyers) {return null;}
  return <div className="review-help">
    {replace?<><p>{selected?'Choose another professional to continue. ':''}
      {record.lawyers.length?'A conflict check shares both names and the property reference. The lease stays private until you release it.':
        'No verified lawyer is available for this example. You can wait or withdraw your request.'}</p>
      {record.lawyers.map(({person,name,until})=><button key={person} disabled={pending} onClick={()=>
        act('engage',{person,until,consent:true})}>Allow {name} to check for conflicts</button>)}</>:
      <><h3>{selected.person}</h3>
        {selected.status==='screening' && <p>Waiting for the conflict check.</p>}
        {selected.status==='clear' && <p>Waiting for an itemised quote.</p>}
        {quote && <section><strong>{selected.status==='engaged'?'Agreed':'Proposed'} fee for {quote.terms.scope}</strong>
          {quote.terms.items.map((item,i)=><p key={i}>{item.label} · {money(item.minor/100)}</p>)}
          <p>Includes {quote.terms.revisions} {quote.terms.revisions===1?'revision':'revisions'}. Target date {localTime(quote.terms.target)}.</p>
          {selected.status==='quoted' && <p>Offer expires {localTime(quote.terms.expires)}.</p>}
          <p>{quote.terms.cancellation} Contact for complaints · {quote.terms.complaint}</p>
          {selected.status==='quoted' && (quote.accepted.includes(quote.terms.client)?<p>Waiting for the lawyer to agree.</p>:
            <button disabled={pending} onClick={()=>act('acceptQuote',{id:selected.id,hash:quote.hash,confirm:true})}>Accept this practice quote</button>)}
        </section>}
        {selected.status==='engaged' && (selected.grant?
          <button className="outline" disabled={pending} onClick={()=>act('revoke',{id:selected.grant})}>Stop sharing my lease</button>:
          <><p>Only this lease and its attachments will be shared, until {localTime(selected.until)}.</p>
            <button disabled={pending} onClick={()=>act('release',{id:selected.id,until:selected.until,files:[],confirm:true})}>Share this version with my lawyer</button></>)}
      </>}
    {record.notes?.map(n=><section key={n.id}><h3>Private note for you</h3><p>{n.content}</p></section>)}
    {record.notes?.length>0 && <button disabled={pending} onClick={()=>act('advice',{choice:'closed'})}>Finish my private review</button>}
  </div>;
}

function Charges({costs}) {
  if (!costs) {return null;}
  const {duty,credit,due,items}=costs;
  return <details className="lease-charges"><summary>First rent and deposit · {money(due/100)}</summary>
    <p>First rent {money(costs.rent/100)} · Deposit {money(costs.security/100)}</p>
    {credit>0 && <p>Advance of {money(credit/100)} applied once to rent.</p>}
    <p>Separate charges are shown below. No payment is taken here.</p>
    {items.filter(i=>i.kind!=='booking').map((i,index)=><p key={index}>{i.kind} · {money(i.amount/100)} to {i.payee}</p>)}
    {duty?<p>Practice duty check · {duty.amount==null?'Awaiting assessment':money(duty.amount/100)} · {duty.status.replaceAll('-',' ')}.
      Payer · {duty.payer}. Evidence checked by the notary. Example valid until {duty.until.slice(0,10)}.</p>:
      <p>Stamp duty is awaiting a professional check.</p>}
    {costs.hold && <p>Check with the recipient before making another payment.</p>}
  </details>;
}

function promptFor(r) {
  if (r.referral) {return referral[r.referral];}
  if (r.next==='Professional correction required') {return 'Wait for a professional to review the correction.';}
  if (r.active) {return 'Move-in checks are complete. Your copy is available.';}
  if (r.locked) {return 'Signing has started. Check the remaining steps below.';}
  if (r.advice==='requested') {return 'Signing is paused while you get advice.';}
  if (r.next==='Review in progress') {return 'Review in progress. Signing is paused.';}
  if (r.advice==='undecided') {return 'Read the lease and decide if you want help.';}
  if (!r.approved) {return 'Check the wording and attachments before you approve.';}
  return r.bothApproved?'Both people approved. Check the remaining steps.':'You approved this version. Waiting for the other person.';
}

// The host supplies an authenticated request bound to one participant and case.
// A changed session or case must discard all prior review data.
export default function LeaseCaseReview({request,locale='en',sessionKey}) {
  return <ParticipantReview key={sessionKey} request={request} locale={locale}/>;
}

function ParticipantReview({request,locale}) {
  const [record,setRecord]=useState(null);
  const [error,setError]=useState(false);
  const [pending,setPending]=useState(true);
  const [reload,setReload]=useState(0);
  const [copy,setCopy]=useState('');
  useEffect(()=>{
    let current=true;
    setPending(true);
    setError(false);
    setRecord(null);
    setCopy('');
    request('review').then(r=>{if (current) {setRecord(r);}}).catch(()=>{if (current) {setError(true);}})
      .finally(()=>{if (current) {setPending(false);}});
    return ()=>{current=false;};
  },[request,reload]);
  const refresh=()=>setReload(x=>x+1);
  const act=async(action,data={})=>{
    if (pending) {return;}
    setPending(true);
    const {version,digest,token}=record;
    try {
      const result=await request(action,{version,digest,token,...data});
      if (action==='copy') {setCopy(result.copy);}
      else {refresh();}
    } catch {
      setRecord(null);
      setCopy('');
      setError(true);
    } finally {setPending(false);}
  };
  const choose=choice=>act('advice',{choice});
  if (error) {return <section className="case-review"><p role="alert">We couldn’t confirm this version. Reopen it before continuing.</p>
    <button onClick={refresh}>Reopen review</button></section>;}
  if (!record) {return <div className="case-review" role="status">Opening the lease…</div>;}
  if (record.referral==='country-review') {
    return <div className="case-review" role="status" lang={locale==='ms'?'ms':'en'}>
      {locale==='ms'?'Semakan tempatan diperlukan sebelum anda meneruskan.':referral[record.referral]}</div>;
  }
  const doc=record.package;
  const help=record.advice==='requested';
  const editable=!record.locked && !record.referral;
  return <section className="case-review" aria-busy={pending}>
    <header><span>Practice lease · Version {record.version}</span><h1>Review your lease</h1>
      <div className="property"><strong>{doc.premises}</strong><br/>{doc.dates}</div>
      <p role="status">{promptFor(record)}</p></header>
    <dl>{['rent','deposit'].map(key=><div key={key}><dt>{fields[key]}</dt><dd>{money(doc[key])}</dd></div>)}</dl>
    <Charges costs={record.costs}/>
    <Changes record={record}/>
    <details className="wording"><summary>Read the full lease{doc.annexes.length>0?' and attachments':''}</summary>
      <Wording doc={doc}/></details>
    {editable && <section className="advice"><h2>{help?'Your private review':record.advice==='undecided'?'Would you like your own lawyer?':'You chose to continue on your own'}</h2>
      <p>{help?'Your advice stays private. You decide which files to share.':
        record.advice==='undecided'?'Optional. Your advice stays private. Asking pauses signing and shares no files.':
          'You can still ask for a private review before signing.'}</p>
      {help && <PrivateReview record={record} act={act} pending={pending}/>}
      <div className="actions">
        {help?<button className="outline" disabled={pending} onClick={()=>choose('withdrawn')}>Withdraw my request</button>:<>
          {record.advice==='undecided' && <button disabled={pending} onClick={()=>choose('declined')}>Continue on my own</button>}
          <button className="outline" disabled={pending} onClick={()=>choose('requested')}>Ask for a review</button>
        </>}
      </div>
    </section>}
    {editable && record.notaries?.length>0 && !help && record.next!=='Review in progress' &&
      <section className="notary"><h2>Notary appointment</h2>
        {record.notaries.map(p=>record.chosen===p.person?<p key={p.person}>You chose {p.name}. Both people must agree before booking.</p>:
          <button key={p.person} disabled={pending} onClick={()=>act('consentNotary',{person:p.person,confirm:true})}>Choose {p.name} as notary</button>)}
      </section>}
    <details className="required"><summary>Required steps before move-in</summary>
      <p>These checks still apply if you skip legal advice.</p>
      <ul>{record.required.map(t=><li key={t.name}>{tasks[t.name]} <span>{t.status.replaceAll('-',' ')}</span></li>)}</ul>
    </details>
    {editable && !help && !record.approved && record.advice!=='undecided' && record.next!=='Review in progress' &&
      <button disabled={pending} onClick={()=>act('approve',{confirm:true})}>Approve version {record.version}</button>}
    {record.active && <button disabled={pending} onClick={()=>act('copy')}>Open my copy</button>}
    {copy && <article>{copy}</article>}
    {(help || record.approved || record.locked || record.next==='Review in progress') &&
      <button className="outline refresh" disabled={pending} onClick={refresh}>Check for updates</button>}
    <footer>Fictional example for practice. Approval here has no legal effect. No one is contacted or charged.</footer>
  </section>;
}
