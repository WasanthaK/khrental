import FirstRent from '../components/broker/FirstRent.jsx';
import PracticeLease from '../components/agreements/LeaseDraftReview.jsx';
import { requestMssqlApi } from '../services/mssqlApiClient.js';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import {
  activateTenancy, confirmFirstRent, approveFirstRentSplit,
  updateOwnerBillingSchedule,
  getTenancyOnboarding,
  initializeMoveInChecklist,
  recordManualAgreementSignature,
  recordTenancyDeposit,
  updateMoveInChecklistItem
} from '../services/platformClient';
import { resendInvitation } from '../services/invitationService';
import { formatCurrency, formatDate, getAgreementCurrency } from '../utils/helpers';

const CheckRow = ({ label, complete }) => (
  <div className="flex items-center justify-between py-2 border-b border-gray-100 last:border-b-0">
    <span className="text-sm text-gray-700">{label}</span>
    <span className={`text-xs font-medium px-2 py-1 rounded-full ${complete ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
      {complete ? 'Complete' : 'Required'}
    </span>
  </div>
);

function FirstRentAllocation({plan,currency,working,save}){
  const si=document.documentElement.lang.startsWith('si');
  const money=n=>new Intl.NumberFormat(si?'si-LK':'en-LK',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
  const months=['ජනවාරි','පෙබරවාරි','මාර්තු','අප්‍රේල්','මැයි','ජූනි','ජූලි','අගෝස්තු','සැප්තැම්බර්','ඔක්තෝබර්','නොවැම්බර්','දෙසැම්බර්'];
  const month=period=>si?period.slice(0,4)+' '+months[Number(period.slice(5))-1]:
    new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(period+'-01T00:00:00Z'));
  return <section className="border rounded-lg p-4 space-y-2" data-rent-allocation>
    <h3 className="font-semibold">{si?'කලින් ලැබුණු කුලිය':'Rent received in advance'} · {money(plan.first+plan.balance)}</h3>
    <p>{month(plan.period)} · {money(plan.first)}</p>
    {plan.canSplit&&<p>{month(plan.next)} · {money(plan.balance)}</p>}
    {plan.approved?<p role="status">{si?'බෙදීම තහවුරු කළා. පැරණිම මාසයේ සිට බිල්පත් සකසන්න.':'Split confirmed. Generate invoices in order, starting with the first month.'}</p>:
      <>
        <p>{si?'බිල්පත් සැකසීම නවතා ඇත. නැවත මුදල් ඉල්ලන්න එපා.':'Billing is paused. Do not ask the renter to pay again.'}</p>
        {plan.canSplit&&<form key={plan.version} onSubmit={save} className="space-y-2">
          <label className="flex gap-2"><input required type="checkbox"/>
            {si?'මෙම බෙදීමට කුලී නිවැසියා සහ මම එකඟ වූ බව තහවුරු කරමි.':'I confirm the renter and I agreed to apply the payment this way.'}</label>
          <button disabled={working} className="bg-blue-700 rounded text-white px-4 py-2">{si?'බෙදීම තහවුරු කරන්න':'Confirm rent split'}</button>
        </form>}
        <p>{si?'වෙනත් බෙදීමක් හෝ ආපසු ගෙවීමක් සඳහා සහාය අමතන්න.':'For a different split or a refund, contact support.'} <a className="underline" href="mailto:support@quixo.online">support@quixo.online</a></p>
      </>}
  </section>;
}

function RentReference({transactions}) {
  const [reference,setReference]=useState('');
  const shared=reference.trim() && transactions.some(entry=>entry.transaction_type==='security_deposit' &&
    entry.status==='received' && entry.payment_reference?.trim().toUpperCase()===reference.trim().toUpperCase());
  return <>
    <label className="block">Rent payment reference
      <input className="block border p-2 rounded w-full" name="reference" maxLength={255} required
        value={reference} onChange={event=>setReference(event.target.value)}/></label>
    {shared&&<label className="block">This reference matches the deposit. Enter the full bank credit for both payments.
      <input className="block border p-2 rounded w-full" name="combinedTotal" required type="number" min="0.01" step="0.01"/></label>}
  </>;
}

const TenancyOnboarding = () => {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [deposit, setDeposit] = useState({
    transactionType: 'security_deposit',
    amount: '',
    paymentMethod: '',
    paymentReference: '',
    notes: ''
  });

  const load = useCallback(async () => {
    setLoading(true);
    const result = await getTenancyOnboarding(id);
    if (result.error) {
      toast.error(result.error.message || 'Failed to load tenancy onboarding');
      setData(null);
    } else {
      setData(result.data);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const saveBillingSchedule = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setWorking(true);
    const result = await updateOwnerBillingSchedule(id, Number(form.get('billingDay')), Number(form.get('paymentDueDay')));
    if (result.error) {
      toast.error(result.error.message || 'Billing dates could not be saved');
    } else {
      toast.success('Billing dates saved');
      await load();
    }
    setWorking(false);
  };

  const handleResendInvitation = async () => {
    if (!data?.rentee?.id) {return;}
    setWorking(true);
    const result = await resendInvitation(data.rentee.id, false);
    if (result.success) {
      toast.success(result.message || 'Invitation sent');
      await load();
    } else {
      toast.error(result.error || 'Invitation could not be sent');
    }
    setWorking(false);
  };

  const allocateRent=async event=>{
    event.preventDefault();
    setWorking(true);
    try{await approveFirstRentSplit(id,data.firstRentReview.version);await load();}
    catch(error){toast.error(error.message||'Review the current payment.');}
    finally{setWorking(false);}
  };

  const handleFirstRent=async event=>{
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    setWorking(true);
    try {
      await confirmFirstRent(id,{amount:values.get('amount'),reference:values.get('reference'),received:values.has('received'),
        ...(values.has('combinedTotal')?{combinedTotal:values.get('combinedTotal')}:{})});
      toast.success('First rent confirmed');
      await load();
    } catch(error) {toast.error(error.message||'Check the payment and try again.');}
    finally {setWorking(false);}
  };

  const handleDepositSubmit = async (event) => {
    event.preventDefault();
    setWorking(true);
    const result = await recordTenancyDeposit(id, {
      ...deposit,
      amount: Number(deposit.amount)
    });
    if (result.error) {
      toast.error(result.error.message || 'Failed to record payment');
    } else {
      toast.success('Payment recorded');
      setDeposit((current) => ({ ...current, amount: '', paymentReference: '', notes: '' }));
      await load();
    }
    setWorking(false);
  };

  const handleManualSignature = async () => {
    const confirmed = window.confirm(
      'Confirm that the landlord and tenant have manually signed this contract outside Evia. This will satisfy the agreement-signature requirement for tenancy activation.'
    );

    if (!confirmed) {return;}

    setWorking(true);
    const result = await recordManualAgreementSignature(id);
    if (result.error) {
      toast.error(result.error.message || 'Failed to record manual signature');
    } else {
      toast.success('Contract marked as manually signed');
      setData(result.data);
    }
    setWorking(false);
  };

  const handleCreateChecklist = async () => {
    setWorking(true);
    const result = await initializeMoveInChecklist(id);
    if (result.error) {
      toast.error(result.error.message || 'Failed to create move-in checklist');
    } else {
      toast.success('Move-in checklist created from the property checklist');
      await load();
    }
    setWorking(false);
  };

  const handleChecklistItem = async (item) => {
    setWorking(true);
    const result = await updateMoveInChecklistItem(id, item.id, {
      status: item.status === 'completed' ? 'pending' : 'completed'
    });
    if (result.error) {
      toast.error(result.error.message || 'Failed to update checklist item');
    } else {
      await load();
    }
    setWorking(false);
  };

  const handleActivate = async () => {
    setWorking(true);
    const result = await activateTenancy(id);
    if (result.error) {
      const reasons = result.error.details?.blockingReasons;
      toast.error(Array.isArray(reasons) && reasons.length > 0 ? reasons.join(' ') : result.error.message || 'Tenancy could not be activated');
    } else {
      toast.success('Tenancy activated');
      await load();
    }
    setWorking(false);
  };

  if (loading) {
    return <div className="p-8 text-gray-600">Loading tenancy onboarding...</div>;
  }

  if (!data) {
    return (
      <div className="p-8">
        <p className="text-red-700">Tenancy onboarding could not be loaded.</p>
        <Link to="/dashboard/agreements" className="text-blue-600 hover:text-blue-800">Back to agreements</Link>
      </div>
    );
  }

  const { agreement, rentee, property, unit, invitation, readiness, checklist } = data;
  if (agreement?.lease_rehearsal) {
    return <PracticeLease key={id} agreementId={id} request={requestMssqlApi} />;
  }

  const currency = getAgreementCurrency(agreement);
  const formatAmount = (amount) => formatCurrency(amount, currency);
  const isActive = agreement?.status === 'active';
  const isManuallySigned = agreement?.signature_status === 'manual_signed';

  return (
    <div className="container mx-auto px-4 py-8 max-w-6xl">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-gray-500 mb-1">Move-in and tenancy activation</p>
          <h1 className="text-2xl font-bold text-gray-900">{rentee?.name || 'Tenant'} · {property?.name || 'Property not assigned'}</h1>
          <p className="text-gray-600 mt-1">
            {unit?.unitnumber ? `Unit ${unit.unitnumber} · ` : ''}{property?.address || ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to={`/dashboard/agreements/${agreement.id}`} className="px-4 py-2 border rounded-md text-sm hover:bg-gray-50">Agreement</Link>
          <Link to="/dashboard/agreements" className="px-4 py-2 border rounded-md text-sm hover:bg-gray-50">Back</Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {isActive && data.canSetBillingSchedule && (
            <form onSubmit={saveBillingSchedule} className="space-y-3 rounded-lg bg-white p-5 shadow">
              <h2 className="text-lg font-semibold">Monthly rent billing dates</h2>
              <p>{data.billingSchedule?.billingDay ? 'Changes apply to future invoice drafts.' :
                'Automatic invoices are paused until you confirm both dates.'}</p>
              <div className="flex flex-wrap gap-4">
                <label>Invoice day of month
                  <input className="block rounded border p-2" type="number" name="billingDay" min="1" max="31"
                    required defaultValue={data.billingSchedule?.billingDay ?? ''} />
                </label>
                <label>Payment due day of month
                  <input className="block rounded border p-2" type="number" name="paymentDueDay" min="1" max="31"
                    required defaultValue={data.billingSchedule?.paymentDueDay ?? ''} />
                </label>
              </div>
              <p className="text-sm text-gray-600">An earlier due day falls in the following month. Short months use their last day.</p>
              <button disabled={working} className="rounded bg-blue-700 px-4 py-2 text-white">Confirm billing dates</button>
            </form>
          )}
          <section className="bg-white rounded-lg shadow p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold">1. Tenant account access</h2>
                <p className="text-sm text-gray-500">Access can come from a secure invitation or an accepted rental offer linked to an existing verified account.</p>
              </div>
              <span className={`text-xs font-medium px-2 py-1 rounded-full ${rentee?.auth_id ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                {rentee?.auth_id ? 'Accepted' : invitation?.state || 'Not accepted'}
              </span>
            </div>
            <div className="text-sm text-gray-700 space-y-1">
              <p><strong>Tenant:</strong> {rentee?.name}</p>
              <p><strong>Email:</strong> {rentee?.email}</p>
              {invitation?.expires_at && !rentee?.auth_id && <p><strong>Invite expires:</strong> {formatDate(invitation.expires_at)}</p>}
            </div>
            {!rentee?.auth_id && (
              <button disabled={working} onClick={handleResendInvitation} className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50">
                {invitation ? 'Resend secure invitation' : 'Send secure invitation'}
              </button>
            )}
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">2. Property and unit assignment</h2>
            <p className="text-sm text-gray-500 mb-4">The agreement is the authoritative tenancy relationship.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="border rounded-md p-3">
                <p className="text-gray-500">Property</p>
                <p className="font-medium">{property?.name || 'Not assigned'}</p>
                <p className="text-gray-600">{property?.address}</p>
              </div>
              <div className="border rounded-md p-3">
                <p className="text-gray-500">Unit</p>
                <p className="font-medium">{unit?.unitnumber || 'Whole property / no unit'}</p>
                {unit?.floor && <p className="text-gray-600">Floor {unit.floor}</p>}
              </div>
            </div>
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">3. Advance and security deposit</h2>
            <p className="text-sm text-gray-500 mb-4">Contract amount stays on the agreement; actual collections are recorded in the tenancy ledger.</p>
            <p className="text-sm text-gray-600 mb-4">{currency ? `Agreement currency: ${currency}` : 'Currency is not recorded in this agreement. Check the signed terms before recording amounts.'}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5 text-sm">
              <div className="border rounded p-3"><p className="text-gray-500">Required security deposit</p><p className="font-semibold">{formatAmount(readiness.requiredDeposit || 0)}</p></div>
              <div className="border rounded p-3"><p className="text-gray-500">Security deposit received</p><p className="font-semibold">{formatAmount(readiness.securityDepositReceived || 0)}</p></div>
              <div className="border rounded p-3"><p className="text-gray-500">Confirmation advance</p><p className="font-semibold">{formatAmount(data.deposit?.confirmationAdvance || 0)}</p></div>
            </div>

            {!isActive && (
              <form onSubmit={handleDepositSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <select value={deposit.transactionType} onChange={(e) => setDeposit((current) => ({ ...current, transactionType: e.target.value }))} className="border rounded-md px-3 py-2">
                  <option value="security_deposit">Security deposit</option>
                  <option value="confirmation_advance">Confirmation advance</option>
                </select>
                <input required type="number" min="0.01" step="0.01" aria-label={currency ? `Amount (${currency})` : 'Amount (check agreement currency)'} placeholder={currency ? `Amount (${currency})` : 'Amount (check agreement currency)'} value={deposit.amount} onChange={(e) => setDeposit((current) => ({ ...current, amount: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input placeholder="Payment method" value={deposit.paymentMethod} onChange={(e) => setDeposit((current) => ({ ...current, paymentMethod: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input required maxLength={255} aria-label="Payment reference" placeholder="Payment reference (required)" value={deposit.paymentReference} onChange={(e) => setDeposit((current) => ({ ...current, paymentReference: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input placeholder="Notes" value={deposit.notes} onChange={(e) => setDeposit((current) => ({ ...current, notes: e.target.value }))} className="border rounded-md px-3 py-2 md:col-span-2" />
                <p className="text-sm text-gray-600 md:col-span-2">Use the same reference when retrying a payment. Check the ledger before recording another payment.</p>
                <button disabled={working} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50 md:col-span-2">Record payment</button>
              </form>
            )}
            <div className="mt-5 space-y-3">
              <FirstRent value={data.firstRentBeforeKeys}/>
              {data.firstRentReview&&<FirstRentAllocation plan={data.firstRentReview} currency={currency} working={working} save={allocateRent}/>}
              {data.canConfirmFirstRent&&!isActive&&readiness.checks.firstRentSatisfied===false&&
                (readiness.checks.agreementSigned?<form onSubmit={handleFirstRent} className="space-y-3 border rounded-lg p-4">
                  <h3 className="font-medium">First month’s rent · {formatAmount(agreement.rentamount)}</h3>
                  <p>Check the credit in your bank account. A transfer slip alone is not enough.</p>
                  <label className="block">Rent received
                    <input className="block border p-2 rounded w-full" name="amount" required type="number" min="0.01" step="0.01"/></label>
                  <RentReference key={id} transactions={data.deposit?.transactions||[]}/>
                  <label className="flex items-start gap-2"><input type="checkbox" name="received" required/>
                    I checked the full rent was credited to my account.</label>
                  <button disabled={working} className="bg-blue-700 rounded text-white px-4 py-2">Confirm first rent received</button>
                </form>:<p>Complete signing before confirming the first rent.</p>)}
              <h3 className="font-medium">Deposit ledger</h3>
              {(data.deposit?.transactions || []).length === 0 ? <p className="text-sm text-gray-500">No payments recorded.</p> : data.deposit.transactions.map(transaction => (
                <div key={transaction.id} className="border rounded-md p-3 text-sm break-words">
                  <p className="font-medium">{transaction.transaction_type === 'security_deposit' ? 'Security deposit' : 'Confirmation advance'} · {formatAmount(transaction.amount)} · {transaction.status}</p>
                  <p>{transaction.payment_reference || 'No reference recorded'} · {transaction.payment_method || 'Method not recorded'} · {formatDate(transaction.received_at)}</p>
                  {transaction.notes && <p className="text-gray-600 mt-1">{transaction.notes}</p>}
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">4. Agreement</h2>
            <p className="text-sm text-gray-500 mb-4">Use Evia signing when available. If the parties sign outside Evia, record that manual completion here before activation.</p>
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="border rounded px-3 py-2">Status: <strong>{agreement.status}</strong></span>
              <span className="border rounded px-3 py-2">Signature: <strong>{isManuallySigned ? 'manually signed' : agreement.signature_status || 'not completed'}</strong></span>
              <Link to={`/dashboard/agreements/${agreement.id}`} className="px-3 py-2 bg-gray-900 text-white rounded hover:bg-gray-800">Open agreement</Link>
              {!isActive && !readiness.checks.agreementSigned && (
                <button
                  type="button"
                  disabled={working}
                  onClick={handleManualSignature}
                  className="px-3 py-2 border border-amber-500 text-amber-800 rounded hover:bg-amber-50 disabled:opacity-50"
                >
                  Mark contract as manually signed
                </button>
              )}
            </div>
            {isManuallySigned && agreement.signature_completed_at && (
              <p className="text-xs text-amber-700 mt-3">Manual signature recorded {formatDate(agreement.signature_completed_at)}.</p>
            )}
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-semibold">5. Move-in checklist</h2>
                <p className="text-sm text-gray-500">Creates a historical snapshot from the property's checklist items.</p>
              </div>
              {checklist && <span className={`text-xs font-medium px-2 py-1 rounded-full ${readiness.checks.moveInChecklistComplete ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>{readiness.checks.moveInChecklistComplete ? 'completed' : 'open'}</span>}
            </div>

            {!checklist ? (
              <button disabled={working || !agreement.propertyid} onClick={handleCreateChecklist} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50">Create move-in checklist</button>
            ) : checklist.items?.length > 0 ? (
              <div className="space-y-2">
                {checklist.items.map((item) => (
                  <label key={item.id} className="flex items-start gap-3 border rounded-md p-3 cursor-pointer">
                    <input type="checkbox" disabled={working || isActive} checked={item.status === 'completed'} onChange={() => handleChecklistItem(item)} className="mt-1" />
                    <div>
                      <p className="text-sm font-medium text-gray-900">{item.label}</p>
                      {item.notes && <p className="text-xs text-gray-500 mt-1">{item.notes}</p>}
                    </div>
                  </label>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-amber-800">No inspection items have been recorded. An empty checklist cannot complete move-in. Add required items to the property checklist, such as keys, meter readings and room condition, then load them here.</p>
                {!isActive && <button disabled={working} onClick={handleCreateChecklist} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm disabled:opacity-50">Load property checklist items</button>}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="bg-white rounded-lg shadow p-5 lg:sticky lg:top-4">
            <h2 className="text-lg font-semibold mb-1">6. Activation readiness</h2>
            <p className="text-sm text-gray-500 mb-4">Activation is a server-controlled transition.</p>
            <div>
              <CheckRow label="Tenant assigned" complete={readiness.checks.tenantAssigned} />
              <CheckRow label="Account access confirmed" complete={readiness.checks.accountAccepted} />
              {readiness.checks.rentalReservationValid !== undefined && <CheckRow label="Accepted reservation is current" complete={readiness.checks.rentalReservationValid} />}
              <CheckRow label="Tenant membership active" complete={readiness.checks.membershipActive} />
              <CheckRow label="Property assigned" complete={readiness.checks.propertyAssigned} />
              <CheckRow label="Agreement signed" complete={readiness.checks.agreementSigned} />
              <CheckRow label="Security deposit satisfied" complete={readiness.checks.securityDepositSatisfied} />
              {data.firstRentBeforeKeys===true&&<CheckRow label="First rent received" complete={readiness.checks.firstRentSatisfied}/>}
              <CheckRow label="Move-in checklist complete" complete={readiness.checks.moveInChecklistComplete} />
            </div>

            {readiness.blockingReasons?.length > 0 && !isActive && (
              <ul className="mt-4 text-xs text-amber-800 bg-amber-50 rounded-md p-3 space-y-1">
                {readiness.blockingReasons.map((reason) => <li key={reason}>• {reason}</li>)}
              </ul>
            )}

            <button
              disabled={working || !readiness.canActivate || isActive}
              onClick={handleActivate}
              className="mt-5 w-full px-4 py-2 bg-green-600 text-white rounded-md font-medium hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {isActive ? 'Tenancy active' : 'Activate tenancy'}
            </button>

            {isActive&&data.firstRentBeforeKeys!==null&&typeof data.firstRentBeforeKeys==='boolean'&&
              globalThis.window?._env_?.VITE_LK_BROKER_COORDINATION==='true'&&
              <a href="/dashboard/enquiries" className="mt-4 block underline text-emerald-800 font-medium">
                {document.documentElement.lang.startsWith('si')?'යතුරු භාරදීමට විමසීම් වෙත යන්න':'Return to enquiries to hand over the keys'}
              </a>}
            {agreement.activated_at && <p className="text-xs text-gray-500 mt-3">Activated {formatDate(agreement.activated_at)}</p>}
          </section>
        </aside>
      </div>
    </div>
  );
};

export default TenancyOnboarding;
