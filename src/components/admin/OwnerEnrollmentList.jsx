import React, {useEffect, useState} from 'react';
import {requestMssqlApi} from '../../services/mssqlApiClient';

const markets = {LK: 'Sri Lanka', BN: 'Brunei'};
const plans = {monthly_card: 'Monthly by card', annual_transfer: 'Annual by bank transfer or QR'};
const savedDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC'});

export default function OwnerEnrollmentList() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    requestMssqlApi('/api/management-billing/admin/owner-enrollments').then(data => {
      if (current) {setRows(data);}
    }).catch(cause => {
      if (current) {setError(cause.message || 'Could not load owner enrollments.');}
    });
    return () => {current = false;};
  }, [revision]);

  function refresh() {
    setRows(null);
    setError('');
    setRevision(value => value + 1);
  }

  return <section className="mx-auto max-w-4xl space-y-5 p-4 sm:p-8" aria-labelledby="owner-enrollments-title">
    <header>
      <h1 id="owner-enrollments-title" className="text-3xl font-semibold">Owner enrollments</h1>
      <p className="mt-2 text-slate-700">Owners who saved a payment preference and are waiting for activation. Each owner will confirm payment before billing starts.</p>
    </header>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Pending activation{rows ? ` (${rows.length})` : ''}</h2>
      <button type="button" className="min-h-11 rounded-lg border border-slate-400 px-4 font-semibold" onClick={refresh} disabled={!rows && !error}>Refresh list</button>
    </div>
    {error ? <p role="alert">{error}</p> : rows === null ? <p role="status">Loading owner enrollments…</p> :
      !rows.length ? <p role="status">No workspaces are waiting for activation.</p> :
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {rows.map(({workspaceId, workspaceName, market, plan, savedAt}) => <li key={workspaceId} className="p-4">
            <h3 className="break-words font-semibold text-slate-950">{workspaceName}</h3>
            <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
              <div><dt className="text-slate-600">Billing country</dt><dd>{markets[market]}</dd></div>
              <div><dt className="text-slate-600">Payment preference</dt><dd>{plans[plan]}</dd></div>
              <div><dt className="text-slate-600">Last saved (UTC)</dt><dd><time dateTime={savedAt}>{savedDate.format(new Date(savedAt))}</time></dd></div>
            </dl>
          </li>)}
        </ul>}
  </section>;
}
