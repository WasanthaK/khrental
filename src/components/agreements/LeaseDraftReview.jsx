import LeaseCaseReview from './LeaseCaseReview.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { initialLeaseAnswers, leaseDraft, draftLimits } from '../../utils/leaseDraft.js';
import './LeaseDraftReview.css';

export function LeaseDraftReview({ source, onSave, onReview }) {
  const [answers, setAnswers] = useState(() => initialLeaseAnswers(source));
  const [revision, setRevision] = useState(source.revision);
  const [status, setStatus] = useState('idle');
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) {return;}
    const warn = event => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const [review, setReview] = useState(false);
  const draft = leaseDraft(source, answers);
  const busy = status === 'saving';
  const canShare = onReview && !source.reviewPaused && revision>0 && !dirty && !draft.issues.length;
  const shared = source.reviewShared && !dirty && revision===source.revision;
  const nextStep = source.reviewPaused ? 'Sharing and approval are paused. You can still read your draft.' : shared ? 'Return to the review to see whose turn it is.' :
    draft.issues[0] || (canShare ? 'Check the full wording, then share this draft with the renter.' :
      dirty || !revision ? 'Check the details and save your draft.' : 'Review the full wording with the renter.');
  const turn = <div className="lease-next">
    <strong>{source.reviewPaused?'Lease paused':shared?'Already shared':'Your turn'}</strong><p>{nextStep}</p>
  </div>;
  const change = key => event => {
    setAnswers({ ...answers, [key]: event.target.value, ...(key === 'paymentMethods' ? { account: '' } : {}) });
    setDirty(true);
    setStatus('idle');
  };
  const field = (key, label, mode = 'text') => {
    const props = {name: key, value: answers[key], onChange: change(key), autoComplete: 'off', maxLength: draftLimits[key]};
    return <label>{label}{mode === 'textarea' ? <textarea rows={key === 'utilities' || key === 'noticePeriod' ? 2 : 3} {...props} /> : <input inputMode={mode} {...props} />}</label>;
  };
  const choice = (key, label, options) => <label>{label}
    <select name={key} value={answers[key]} onChange={change(key)}>
      <option value="">Choose…</option>
      {options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
    </select>
  </label>;
  async function save(event) {
    event.preventDefault();
    if (busy) {return;}
    setStatus('saving');
    try {
      const result = await onSave({ answers, revision });
      if (result?.revision !== revision + 1) {throw new Error('Unconfirmed save');}
      setRevision(result.revision);
      setDirty(false);
      setStatus('saved');
    } catch (error) {
      setStatus(error.status === 409 ? 'conflict' : 'failed');
    }
  }
  async function share() {
    if (busy || draft.issues.length || dirty) {return;}
    setStatus('saving');
    try {
      await onReview({revision,account:answers.account,confirm:true});
    } catch (error) {
      setStatus(error.status===409?'conflict':'shareFailed');
    }
  }
  const feedback = {
    shareFailed: 'Could not open the review. Check your account and try again.',
    saved: 'Draft saved. You can come back to it later.',
    failed: 'Could not confirm the save. Your edits are still here. Try again.',
    conflict: 'The draft or offer changed. Copy your edits before reopening the draft.'
  };
  return <form className="lease-review" onSubmit={save}>
    <header>
      <div className="draft-heading"><strong>Owner view</strong><span>Practice draft · Sri Lanka</span></div>
      <h1>{draft.premises || 'Home lease'}</h1>
      <p>{source.rentee.name} · {draft.dates}</p>
      {turn}
      <a className="lease-jump" href="#lease-costs">{draft.costs[4][0]} · {draft.costs[4][1]} ↓</a>
    </header>
    <div className="lease-switch" role="group" aria-label="Draft view">
      <button type="button" aria-pressed={!review} onClick={() => setReview(false)}>Check details</button>
      <button type="button" aria-pressed={review} onClick={() => setReview(true)}>Full draft</button>
    </div>
    <div className="lease-layout">
      <div>
        {review ? <article aria-label="Lease wording">
          <h2>Residential lease</h2>
          <p>This example is for review only. It cannot be signed or used for move-in.</p>
          {draft.clauses.map(({ heading, lines }, index) => <section key={heading}>
            <h3>{index + 1}. {heading}</h3>
            {lines.map((line, i) => <p key={i}>{line}</p>)}
          </section>)}
          {draft.inventory && <section><h3>Inventory</h3><p>{draft.inventory}</p></section>}
        </article> : <fieldset disabled={busy}>
          <legend>Confirm the deal</legend>
          <div className="lease-grid">
            {field('monthlyRent', 'Monthly rent (LKR)', 'decimal')}
            {field('depositAmount', 'Security deposit (LKR)', 'decimal')}
            {field('paymentDueDay', 'Rent due day (1–31)', 'numeric')}
            {choice('paymentMethods', 'How will rent be paid?', [['Bank transfer', 'Bank transfer'], ['Cash', 'Cash'], ['Cheque', 'Cheque']])}
          </div>
          {answers.paymentMethods === 'Bank transfer' && <div>
            {source.accounts.length > 0 ? choice('account', 'Which account did you verify?', source.accounts.map(a => [a.key, a.label])) :
              <p>No saved bank account. Check the details with the owner.</p>}
            <p>Confirm the account each time you reopen this draft. Only the last four digits appear.</p>
          </div>}
          {field('utilities', 'Who pays the bills?', 'textarea')}
          {field('noticePeriod', 'What notice did you agree on?', 'textarea')}
          <details open={!source.saved?.landlord || !source.saved?.landlordAddress || !source.saved?.capacity || !(source.saved?.tenantAddress || source.rentee.permanent_address)}>
            <summary>Owner and tenant</summary>
            {field('landlord', 'Legal owner’s full name')}
            {field('landlordAddress', 'Owner’s address')}
            {choice('capacity', 'Who is arranging this lease?', [['owner', 'Sole owner'], ['joint', 'One of several owners'], ['agent', 'Authorised representative']])}
            {answers.capacity && answers.capacity !== 'owner' && <p>Keep written authority from the owners for review.</p>}
            {field('tenantAddress', 'Tenant’s permanent address')}
          </details>
          <details>
            <summary>Advance, pets and other terms</summary>
            {field('credit', 'Advance towards first rent (LKR)', 'decimal')}
            {field('petPolicy', 'Agreed pet arrangements')}
            {field('additionalTerms', 'Other agreed terms', 'textarea')}
            {field('inventory', 'Inventory to attach', 'textarea')}
          </details>
        </fieldset>}
      </div>
      <aside id="lease-costs" aria-label="Summary for review">
        <h2>Move-in summary</h2>
        <dl>{draft.costs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {draft.pendingAdvance && <p>This estimate assumes the advance is confirmed. Entering it here does not record a payment.</p>}
        <p>Other fees, professional charges and stamp duty are separate. No payment is taken.</p>
        {draft.changed && <p className="lease-note">Your edits are a proposal. The accepted offer stays unchanged.</p>}
        {turn}
        {shared && <button type="button" onClick={()=>onReview(null)}>Return to review</button>}
        {!shared && !canShare && <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</button>}
        {!shared && canShare && <>
          <p>Only you and the renter can open it here. No invitation will be sent.</p>
          <button type="button" disabled={busy} onClick={share}>Share for practice review</button>
        </>}
        <div role="status">{feedback[status]}</div>
      </aside>
    </div>
    <footer>For practice only. This example is general information. Ask a local professional to check the wording and signing requirements before you use a lease.</footer>
  </form>;
}

export default function PracticeLease({ agreementId, request }) {
  const [source, setSource] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [reading,setReading]=useState(null);
  const enquiry=source?.reviewEnquiry;
  const command=useCallback((action,data)=>request('/api/owner-enquiries/'+enquiry+'/lease-review',
    {method:'POST',body:{agreementId,action,data}}),[request,enquiry,agreementId]);
  const url = '/api/tenancies/' + encodeURIComponent(agreementId) + '/practice-draft';
  useEffect(() => {
    let current = true;
    setSource(null);
    request(url).then(data => {if (current) {setSource(data || false);}})
      .catch(() => {if (current) {setSource(false);}});
    return () => {current = false;};
  }, [url, request, attempt]);
  if (source === false) {
    return <div role="alert">Could not open the saved draft. <button onClick={() => setAttempt(n => n + 1)}>Try again</button></div>;
  }
  if (!source) {return <p role="status">Opening your draft…</p>;}
  if ((source.reviewLocked || (reading ?? source.reviewShared)) && enquiry) {
    return <>{!source.reviewLocked && <button type="button" className="lease-back" onClick={()=>{
      setReading(false);setAttempt(n=>n+1);
    }}>Back to the draft</button>}<LeaseCaseReview request={command} sessionKey={agreementId}/></>;
  }
  const onReview=enquiry?async data=>{
    if (data===null && source.reviewShared) {setReading(true);return;}
    const result=await command('share',data);
    if (!result?.shared) {throw new Error('Share unavailable');}
    setReading(true);
  }:null;
  return <LeaseDraftReview source={source} onReview={onReview} onSave={body => request(url, { method: 'PUT', body })} />;
}
