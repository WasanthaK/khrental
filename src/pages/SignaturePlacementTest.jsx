import React, { useEffect, useRef, useState } from 'react';
import usePlatformAdminStatus from '../hooks/usePlatformAdminStatus';
import { getAuthorizationUrl, requestPlacementTest } from '../services/eviaSignService';

const outcome = {
  confirmed: 'Confirmed', skipped: 'Not attempted', unconfirmed: 'Unconfirmed', timeout: 'Timed out'
};
function describe(step) {
  const count = step.count === undefined ? '' : ' · ' + step.count + (step.count === 1 ? ' field' : ' fields');
  const time = Number.isFinite(step.durationMs) ? ' · ' + (step.durationMs / 1000).toFixed(1) + ' s' : '';
  return outcome[step.state] + (step.http ? ' · HTTP ' + step.http : '') + count + time;
}

export default function SignaturePlacementTest() {
  const { loading, isPlatformAdmin } = usePlatformAdminStatus();
  if (loading) {return <p role="status" className="p-6">Checking access…</p>;}
  if (!isPlatformAdmin) {return <p role="alert" className="p-6">Global Admin access required.</p>;}
  return <section className="mx-auto max-w-3xl space-y-4 pt-3 sm:p-8" aria-labelledby="placement-title">
    <header>
      <p className="text-sm font-semibold text-teal-800">Global Admin · Evia Sign</p>
      <h1 id="placement-title" className="mt-1 text-3xl font-semibold text-slate-950">Test signature placement</h1>
      <p className="mt-3 text-slate-700">Each test creates one live Evia draft with a sample PDF and two fictitious signers.
        No invitations are sent. Rental agreements stay unchanged.</p>
      <p className="mt-2 text-sm text-slate-600">The two eight-page samples have the same text and signature locations on page 8.
        Both use the V2 upload.</p>
    </header>
    <PlacementCase layout="before" title="Previous layout · 8 pages" action="Test previous layout" />
    <PlacementCase layout="after" title="Corrected layout · 8 pages" action="Test corrected layout" />
    <PlacementCase layout="" title="Original check · 1 page" action="Test signature placement" />
  </section>;
}

function PlacementCase({ layout, title, action }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connect, setConnect] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    let current = true;
    requestPlacementTest({ layout }).then(data => {
      if (current) {setReport(data);}
    }).catch(() => {
      if (current) {setError('The test status is unavailable. Check the saved result before continuing.');}
    });
    return () => {current = false;};
  }, [layout]);

  async function check(start) {
    if (submitting.current) {return;}
    submitting.current = true;
    setBusy(true);
    setError('');
    setConnect(false);
    try {
      setReport(await requestPlacementTest({ start, layout, resumeUpload: report?.canResumeUpload }));
    } catch (cause) {
      if (cause.code === 'EVIA_AUTHENTICATION_REQUIRED') {
        setConnect(true);
        setError('Connect to Evia Sign in this browser, then return here to start the test.');
      } else {
        setReport(null);
        setError('The result is unavailable. Check the saved result without starting another test.');
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function connectEvia() {
    try {window.open(getAuthorizationUrl(), '_blank', 'noopener,noreferrer');}
    catch {setError('The Evia connection is unavailable. Check the integration settings.');}
  }

  const ready = report?.state === 'ready';
  const passed = report?.state === 'passed';
  const started = report?.state === 'started';
  return <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-3 sm:p-6 text-slate-800">
      <h2 className="text-lg font-semibold">{title}</h2>
      {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">{error}</p>}
      {!report && !error && <p role="status">Checking the saved result…</p>}
      {connect && <button type="button" onClick={connectEvia} className="min-h-11 rounded-lg border border-teal-800 px-4 font-semibold text-teal-900">Connect to Evia Sign</button>}
      {report?.canResumeUpload && <p className="text-sm">The upload timed out before draft creation.
        You can retry this sample upload once. If the upload succeeds, Quixo will test both fields without sending invitations.</p>}
      {(ready || report?.canResumeUpload) && <div>
        <button type="button" onClick={() => check(true)} disabled={busy}
          className="min-h-11 rounded-lg bg-teal-900 px-3 py-2.5 sm:px-6 font-semibold text-white disabled:opacity-70">
          {busy ? 'Testing both fields…' : report.canResumeUpload ? 'Retry corrected PDF upload' : action}
        </button>
        {busy && <p role="status" className="mt-3 text-sm">This can take a few minutes. You can reopen this page to check the result.</p>}
      </div>}
      {report && !ready && <>
        <p role="status" className={'rounded-lg p-3 font-semibold ' + (passed ? 'bg-emerald-50 text-emerald-950' : 'bg-amber-50 text-amber-950')}>
          {passed ? 'Evia confirmed both signature fields.' : started ? 'Test started. The final result is still unconfirmed.' : 'Evia did not confirm both fields.'}
        </p>
        {report.saveFailed && <p role="alert">The result could not be saved. Keep this page open and copy the details.</p>}
        {report.requestId && <p className="break-all text-sm">Evia request <span className="block select-all font-mono text-slate-900 sm:inline">{report.requestId}</span></p>}
        <dl className="divide-y divide-slate-200">
          {[...(report.previousUpload ? [['Initial PDF upload', report.previousUpload]] : []),
            [report.previousUpload ? 'Retry upload' : 'PDF upload', report.upload], ['Draft creation', report.request],
            ...report.fields.map((field, i) => ['Signer ' + (i + 1) + ' · ' + field.marker,
              field.signer.state === 'confirmed' ? field.placement : field.signer, field.signer.state !== 'confirmed'])
          ].map(([label, step, signer]) => <div key={label} className="py-2 sm:flex sm:justify-between sm:gap-3">
            <dt className="font-semibold">{label}</dt>
            <dd className={'break-words ' + (['timeout', 'unconfirmed'].includes(step.state) ? 'font-semibold text-amber-900' : '')}>{signer ? 'Add signer · ' : ''}{describe(step)}</dd>
          </div>)}
        </dl>
        <p className="text-sm">No invitations sent.{!report.canResumeUpload && ' This test cannot run again.'}</p>
      </>}
      {!ready && (started || error) && <button type="button" disabled={busy} onClick={() => check(false)}
        className="min-h-11 rounded-lg border border-slate-400 px-4 font-semibold text-slate-900">{busy ? 'Checking…' : 'Check saved result'}</button>}
    </div>;
}
