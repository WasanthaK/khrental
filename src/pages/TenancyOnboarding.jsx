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

const sinhala=()=>document.documentElement.lang.startsWith('si');
const tr=(en,si)=>sinhala()?si:en;
const stateText=state=>tr(state,({
  draft:'කෙටුම්පත',pending:'බලාපොරොත්තුවෙන්',review:'පරීක්ෂා කරමින්',signed:'අත්සන් කළා',
  sent:'යැව්වා',pending_signature:'අත්සන් අවශ්‍යයි',active:'සක්‍රියයි',closed:'අවසන්',
  fully_signed:'අත්සන් කළා',completed:'සම්පූර්ණයි',complete:'සම්පූර්ණයි',received:'ලැබුණා',
  expired:'කල් ඉකුත් වී ඇත',accepted:'පිළිගත්තා',cancelled:'අවලංගුයි',failed:'අසාර්ථකයි',
  declined:'ප්‍රතික්ෂේප කළා',open:'විවෘතයි',not_sent:'යවා නැහැ',unsigned:'අත්සන් කර නැහැ'
})[state]||'විස්තර බලන්න');
const showDate=value=>sinhala()&&value?new Intl.DateTimeFormat('si-LK',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Colombo'}).format(new Date(value)):formatDate(value);

const CheckRow = ({ label, complete }) => (
  <div className="flex items-center justify-between py-2 border-b border-gray-100 last:border-b-0">
    <span className="text-sm text-gray-700">{label}</span>
    <span className={`text-xs font-medium px-2 py-1 rounded-full ${complete ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
      {complete ? tr("Complete","සම්පූර්ණයි") : tr("Required","අවශ්‍යයි")}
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
    <label className="block">{tr("Rent payment reference","කුලී ගෙවීමේ බැංකු යොමුව")}
      <input className="block border p-2 rounded w-full" name="reference" maxLength={255} required
        value={reference} onChange={event=>setReference(event.target.value)}/></label>
    {shared&&<label className="block">{tr("This reference matches the deposit. Enter the full bank credit for both payments.","මෙම යොමුව තැන්පතුවටත් අදාළයි. ගෙවීම් දෙකටම බැර වූ මුළු මුදල ඇතුළත් කරන්න.")}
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
      toast.error(tr(result.error.message || 'Failed to load tenancy onboarding','පදිංචි වීමේ විස්තර ලබාගත නොහැක.'));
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
      toast.error(tr(result.error.message || 'Billing dates could not be saved','බිල්පත් දින සුරැකිය නොහැක.'));
    } else {
      toast.success(tr('Billing dates saved','බිල්පත් දින සුරැකුණා.'));
      await load();
    }
    setWorking(false);
  };

  const handleResendInvitation = async () => {
    if (!data?.rentee?.id) {return;}
    setWorking(true);
    const result = await resendInvitation(data.rentee.id, false);
    if (result.success) {
      toast.success(tr(result.message || 'Invitation sent','ආරාධනය යැව්වා.'));
      await load();
    } else {
      toast.error(tr(result.error || 'Invitation could not be sent','ආරාධනය යැවිය නොහැක.'));
    }
    setWorking(false);
  };

  const allocateRent=async event=>{
    event.preventDefault();
    setWorking(true);
    try{await approveFirstRentSplit(id,data.firstRentReview.version);await load();}
    catch(error){toast.error(tr(error.message||'Review the current payment.','දැනට ලැබුණු ගෙවීම පරීක්ෂා කරන්න.'));}
    finally{setWorking(false);}
  };

  const handleFirstRent=async event=>{
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    setWorking(true);
    try {
      await confirmFirstRent(id,{amount:values.get('amount'),reference:values.get('reference'),received:values.has('received'),
        ...(values.has('combinedTotal')?{combinedTotal:values.get('combinedTotal')}:{})});
      toast.success(tr('First rent confirmed','පළමු කුලිය තහවුරු කළා.'));
      await load();
    } catch(error) {toast.error(tr(error.message||'Check the payment and try again.','යොමුව සහ මුදල පරීක්ෂා කරන්න. නැවත ගෙවන්න එපා.'));}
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
      toast.error(tr(result.error.message || 'Failed to record payment','ගෙවීම සටහන් කළ නොහැක. යොමුව හා මුදල බලන්න.'));
    } else {
      toast.success(tr('Payment recorded','ගෙවීම සටහන් කළා.'));
      setDeposit((current) => ({ ...current, amount: '', paymentReference: '', notes: '' }));
      await load();
    }
    setWorking(false);
  };

  const handleManualSignature = async () => {
    const confirmed = window.confirm(
      tr("Have you and the renter both signed this agreement outside Evia?","ඔබත් කුලී නිවැසියාත් Evia වෙතින් පිටත මෙම ගිවිසුම අත්සන් කළාද?")
    );

    if (!confirmed) {return;}

    setWorking(true);
    const result = await recordManualAgreementSignature(id);
    if (result.error) {
      toast.error(tr(result.error.message || 'Failed to record manual signature','අත්සන සටහන් කළ නොහැක.'));
    } else {
      toast.success(tr('Contract marked as manually signed','අතින් අත්සන් කළ බව සටහන් කළා.'));
      setData(result.data);
    }
    setWorking(false);
  };

  const handleCreateChecklist = async () => {
    setWorking(true);
    const result = await initializeMoveInChecklist(id);
    if (result.error) {
      toast.error(tr(result.error.message || 'Failed to create move-in checklist','පරීක්ෂණ ලැයිස්තුව සෑදිය නොහැක.'));
    } else {
      toast.success(tr('Move-in checklist created from the property checklist','නිවසේ පරීක්ෂණ ලැයිස්තුව සෑදුවා.'));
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
      toast.error(tr(result.error.message || 'Failed to update checklist item','පරීක්ෂණ ලැයිස්තුව යාවත්කාලීන කළ නොහැක.'));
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
      toast.error(tr(Array.isArray(reasons) && reasons.length > 0 ? reasons.join(' ') : result.error.message || 'Tenancy could not be activated','සක්‍රිය කිරීමට පෙර අවශ්‍ය පියවර නැවත පරීක්ෂා කරන්න.'));
    } else {
      toast.success(tr('Tenancy activated','කුලී ගිවිසුම සක්‍රිය කළා.'));
      await load();
    }
    setWorking(false);
  };

  if (loading) {
    return <div className="p-8 text-gray-600">{tr("Loading tenancy onboarding...","පදිංචි වීමේ විස්තර පූරණය වෙමින් පවතී…")}</div>;
  }

  if (!data) {
    return (
      <div className="p-8">
        <p className="text-red-700">{tr("Tenancy onboarding could not be loaded.","පදිංචි වීමේ විස්තර ලබාගත නොහැක.")}</p>
        <Link to="/dashboard/agreements" className="text-blue-600 hover:text-blue-800">{tr("Back to agreements","ගිවිසුම් වෙත ආපසු")}</Link>
      </div>
    );
  }

  const { agreement, rentee, property, unit, invitation, readiness, checklist } = data;
  if (agreement?.lease_rehearsal) {
    return <PracticeLease key={id} agreementId={id} request={requestMssqlApi} />;
  }

  const currency = getAgreementCurrency(agreement);
  const formatAmount = amount => sinhala()&&currency?new Intl.NumberFormat('si-LK',{style:'currency',currency}).format(amount):formatCurrency(amount,currency);
  const isActive = agreement?.status === 'active';
  const isManuallySigned = agreement?.signature_status === 'manual_signed';

  return (
    <div className="container mx-auto px-4 py-8 max-w-6xl">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-gray-500 mb-1">{tr("Move-in and tenancy activation","පදිංචියට පැමිණීම හා කුලී ගිවිසුම සක්‍රිය කිරීම")}</p>
          <h1 className="text-2xl font-bold text-gray-900">{rentee?.name || tr("Tenant","කුලී නිවැසියා")} · {property?.name || tr("Property not assigned","දේපළ තෝරා නැහැ")}</h1>
          <p className="text-gray-600 mt-1">
            {unit?.unitnumber ? tr('Unit','ඒකකය')+' '+unit.unitnumber+' · ' : ''}{property?.address || ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to={`/dashboard/agreements/${agreement.id}`} className="px-4 py-2 border rounded-md text-sm hover:bg-gray-50">{tr("Agreement","ගිවිසුම")}</Link>
          <Link to="/dashboard/agreements" className="px-4 py-2 border rounded-md text-sm hover:bg-gray-50">{tr("Back","ආපසු")}</Link>
        </div>
      </div>

      {isActive&&data.handoverEnquiry&&globalThis.window?._env_?.VITE_LK_BROKER_COORDINATION==='true'&&
        <section className="mb-5 rounded-lg bg-white p-4">
          <a className="block text-center rounded-lg bg-blue-800 text-white p-3 font-semibold" data-continue-keys
            href={'/dashboard/enquiries?handover='+encodeURIComponent(data.handoverEnquiry)}>
            {tr('Continue to key handover','යතුරු භාරදීමට ඉදිරියට යන්න')}
          </a>
          <p className="mt-2">{tr('Check the renter’s payment slips together before handing over keys.',
            'යතුරු භාරදීමට පෙර කුලී නිවැසියාගේ ගෙවීම් පත්‍රිකා එක්ව පරීක්ෂා කරන්න.')}</p>
        </section>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {isActive && data.canSetBillingSchedule && (
            <form onSubmit={saveBillingSchedule} className="space-y-3 rounded-lg bg-white p-5 shadow">
              <h2 className="text-lg font-semibold">{tr("Monthly rent billing dates","මාසික කුලී බිල්පත් දින")}</h2>
              <p>{data.billingSchedule?.billingDay ? tr("Changes apply to future invoice drafts.","වෙනස්කම් ඉදිරි බිල්පත් කෙටුම්පත්වලට අදාළ වේ.") :
                tr("Automatic invoices are paused until you confirm both dates.","දින දෙකම තහවුරු කරන තුරු බිල්පත් ඉබේ සකසන්නේ නැහැ.")}</p>
              <div className="flex flex-wrap gap-4">
                <label>{tr("Invoice day of month","බිල්පත සකසන මාසයේ දිනය")}
                  <input className="block rounded border p-2" type="number" name="billingDay" min="1" max="31"
                    required defaultValue={data.billingSchedule?.billingDay ?? ''} />
                </label>
                <label>{tr("Payment due day of month","ගෙවිය යුතු මාසයේ දිනය")}
                  <input className="block rounded border p-2" type="number" name="paymentDueDay" min="1" max="31"
                    required defaultValue={data.billingSchedule?.paymentDueDay ?? ''} />
                </label>
              </div>
              <p className="text-sm text-gray-600">{tr("An earlier due day falls in the following month. Short months use their last day.","ගෙවිය යුතු දිනය කලින් දිනයක් නම් එය ඊළඟ මාසයට යෙදේ. දින අඩු මාසවල අවසන් දිනය භාවිත වේ.")}</p>
              <button disabled={working} className="rounded bg-blue-700 px-4 py-2 text-white">{tr("Confirm billing dates","බිල්පත් දින තහවුරු කරන්න")}</button>
            </form>
          )}
          <section className="bg-white rounded-lg shadow p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold">{tr("1. Tenant account access","1. කුලී නිවැසියාගේ ගිණුම")}</h2>
                <p className="text-sm text-gray-500">{tr("Access can come from a secure invitation or an accepted rental offer linked to an existing verified account.","ආරාධනයක් පිළිගැනීමෙන් හෝ තහවුරු කළ ගිණුමකින් කුලී යෝජනාව පිළිගැනීමෙන් පිවිසිය හැක.")}</p>
              </div>
              <span className={`text-xs font-medium px-2 py-1 rounded-full ${rentee?.auth_id ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                {rentee?.auth_id ? tr("Accepted","පිළිගත්තා") : invitation?.state?stateText(invitation.state):tr("Not accepted","පිළිගෙන නැහැ")}
              </span>
            </div>
            <div className="text-sm text-gray-700 space-y-1">
              <p><strong>{tr("Tenant:","කුලී නිවැසියා")}</strong> {rentee?.name}</p>
              <p><strong>{tr("Email:","ඊමේල්")}</strong> {rentee?.email}</p>
              {invitation?.expires_at && !rentee?.auth_id && <p><strong>{tr("Invite expires:","ආරාධනය අවසන් වන දිනය")}</strong> {showDate(invitation.expires_at)}</p>}
            </div>
            {!rentee?.auth_id && (
              <button disabled={working} onClick={handleResendInvitation} className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50">
                {invitation ? tr("Resend secure invitation","ආරාධනය නැවත යවන්න") : tr("Send secure invitation","ආරාධනය යවන්න")}
              </button>
            )}
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">{tr("2. Property and unit assignment","2. නිවස හා ඒකකය")}</h2>
            <p className="text-sm text-gray-500 mb-4">{tr("Check the home against the signed agreement.","අත්සන් කළ ගිවිසුමේ නිවසම දැයි බලන්න.")}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="border rounded-md p-3">
                <p className="text-gray-500">{tr("Property","දේපළ")}</p>
                <p className="font-medium">{property?.name || tr("Not assigned","තෝරා නැහැ")}</p>
                <p className="text-gray-600">{property?.address}</p>
              </div>
              <div className="border rounded-md p-3">
                <p className="text-gray-500">{tr("Unit","ඒකකය")}</p>
                <p className="font-medium">{unit?.unitnumber || tr("Whole property / no unit","සම්පූර්ණ දේපළ")}</p>
                {unit?.floor && <p className="text-gray-600">{tr("Floor","මහල")} {unit.floor}</p>}
              </div>
            </div>
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">{tr("3. Advance and security deposit","3. අත්තිකාරම හා ආරක්ෂක තැන්පතුව")}</h2>
            <p className="text-sm text-gray-500 mb-4">{tr("Record only the amount credited to your bank. Check the renter’s slip at handover.","බැංකුවට බැර වූ මුදල පමණක් සටහන් කරන්න. යතුරු භාරදීමේදී කුලී නිවැසියාගේ පත්‍රිකාව බලන්න.")}</p>
            <p className="text-sm text-gray-600 mb-4">{currency ? tr(`Agreement currency: ${currency}`,`ගිවිසුමේ මුදල් ඒකකය · ${currency}`) : tr("Currency is not recorded in this agreement. Check the signed terms before recording amounts.","මුදල් ඒකකය සඳහන් කර නැහැ. මුදල් සටහන් කිරීමට පෙර අත්සන් කළ කොන්දේසි බලන්න.")}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5 text-sm">
              <div className="border rounded p-3"><p className="text-gray-500">{tr("Required security deposit","අවශ්‍ය ආරක්ෂක තැන්පතුව")}</p><p className="font-semibold">{formatAmount(readiness.requiredDeposit || 0)}</p></div>
              <div className="border rounded p-3"><p className="text-gray-500">{tr("Security deposit received","ලැබුණු ආරක්ෂක තැන්පතුව")}</p><p className="font-semibold">{formatAmount(readiness.securityDepositReceived || 0)}</p></div>
              <div className="border rounded p-3"><p className="text-gray-500">{tr("Confirmation advance","වෙන් කිරීමේ අත්තිකාරම")}</p><p className="font-semibold">{formatAmount(data.deposit?.confirmationAdvance || 0)}</p></div>
            </div>

            {!isActive && (
              <form onSubmit={handleDepositSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <select value={deposit.transactionType} onChange={(e) => setDeposit((current) => ({ ...current, transactionType: e.target.value }))} className="border rounded-md px-3 py-2">
                  <option value="security_deposit">{tr("Security deposit","ආරක්ෂක තැන්පතුව")}</option>
                  <option value="confirmation_advance">{tr("Confirmation advance","වෙන් කිරීමේ අත්තිකාරම")}</option>
                </select>
                <input required type="number" min="0.01" step="0.01" aria-label={currency ? tr('Amount','මුදල')+' ('+currency+')' : tr("Amount (check agreement currency)","මුදල (ගිවිසුමේ මුදල් ඒකකය බලන්න)")} placeholder={currency ? tr('Amount','මුදල')+' ('+currency+')' : tr("Amount (check agreement currency)","මුදල (ගිවිසුමේ මුදල් ඒකකය බලන්න)")} value={deposit.amount} onChange={(e) => setDeposit((current) => ({ ...current, amount: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input placeholder={tr("Payment method","ගෙවූ ආකාරය")} value={deposit.paymentMethod} onChange={(e) => setDeposit((current) => ({ ...current, paymentMethod: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input required maxLength={255} aria-label={tr("Payment reference","ගෙවීම් යොමුව")} placeholder={tr("Payment reference (required)","ගෙවීම් යොමුව (අවශ්‍යයි)")} value={deposit.paymentReference} onChange={(e) => setDeposit((current) => ({ ...current, paymentReference: e.target.value }))} className="border rounded-md px-3 py-2" />
                <input placeholder={tr("Notes","සටහන්")} value={deposit.notes} onChange={(e) => setDeposit((current) => ({ ...current, notes: e.target.value }))} className="border rounded-md px-3 py-2 md:col-span-2" />
                <p className="text-sm text-gray-600 md:col-span-2">{tr("Use the same reference when retrying a payment. Check the ledger before recording another payment.","නැවත උත්සාහ කරන විට එම යොමුවම භාවිත කරන්න. තවත් ගෙවීමක් සටහන් කිරීමට පෙර ලැබුණු ගෙවීම් බලන්න.")}</p>
                <button disabled={working} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50 md:col-span-2">{tr("Record payment","ගෙවීම සටහන් කරන්න")}</button>
              </form>
            )}
            <div className="mt-5 space-y-3">
              <FirstRent value={data.firstRentBeforeKeys}/>
              {data.firstRentReview&&<FirstRentAllocation plan={data.firstRentReview} currency={currency} working={working} save={allocateRent}/>}
              {data.canConfirmFirstRent&&!isActive&&readiness.checks.firstRentSatisfied===false&&
                (readiness.checks.agreementSigned?<form onSubmit={handleFirstRent} className="space-y-3 border rounded-lg p-4">
                  <h3 className="font-medium">{tr("First month’s rent ·","පළමු මාසයේ කුලිය ·")} {formatAmount(agreement.rentamount)}</h3>
                  <p>{tr("Check the credit in your bank account. A transfer slip alone is not enough.","බැංකු ගිණුමට මුදල් බැර වී දැයි බලන්න. පත්‍රිකාව පමණක් ප්‍රමාණවත් නැහැ.")}</p>
                  <label className="block">{tr("Rent received","ලැබුණු කුලිය")}
                    <input className="block border p-2 rounded w-full" name="amount" required type="number" min="0.01" step="0.01"/></label>
                  <RentReference key={id} transactions={data.deposit?.transactions||[]}/>
                  <label className="flex items-start gap-2"><input type="checkbox" name="received" required/>
                    {tr("I checked the full rent was credited to my account.","සම්පූර්ණ කුලිය මගේ ගිණුමට බැර වී ඇති බව පරීක්ෂා කළා.")}</label>
                  <button disabled={working} className="bg-blue-700 rounded text-white px-4 py-2">{tr("Confirm first rent received","පළමු කුලිය ලැබුණු බව තහවුරු කරන්න")}</button>
                </form>:<p>{tr("Complete signing before confirming the first rent.","පළමු කුලිය තහවුරු කිරීමට පෙර අත්සන් කර අවසන් කරන්න.")}</p>)}
              <h3 className="font-medium">{tr("Deposit ledger","තැන්පතු වාර්තාව")}</h3>
              {(data.deposit?.transactions || []).length === 0 ? <p className="text-sm text-gray-500">{tr("No payments recorded.","ගෙවීම් සටහන් කර නැහැ.")}</p> : data.deposit.transactions.map(transaction => (
                <div key={transaction.id} className="border rounded-md p-3 text-sm break-words">
                  <p className="font-medium">{transaction.transaction_type === 'security_deposit' ? tr("Security deposit","ආරක්ෂක තැන්පතුව") : tr("Confirmation advance","වෙන් කිරීමේ අත්තිකාරම")} · {formatAmount(transaction.amount)} · {stateText(transaction.status)}</p>
                  <p>{transaction.payment_reference || tr("No reference recorded","යොමුවක් නැහැ")} · {transaction.payment_method || tr("Method not recorded","ගෙවූ ආකාරය සටහන් කර නැහැ")} · {showDate(transaction.received_at)}</p>
                  {transaction.notes && <p className="text-gray-600 mt-1">{transaction.notes}</p>}
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <h2 className="text-lg font-semibold mb-1">{tr("4. Agreement","4. ගිවිසුම")}</h2>
            <p className="text-sm text-gray-500 mb-4">{tr("Use Evia signing when available. If the parties sign outside Evia, record that manual completion here before activation.","හැකි විට Evia හරහා අත්සන් කරන්න. වෙනත් ආකාරයකින් අත්සන් කළේ නම් සක්‍රිය කිරීමට පෙර මෙහි සටහන් කරන්න.")}</p>
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="border rounded px-3 py-2">{tr("Status:","තත්ත්වය")} <strong>{stateText(agreement.status)}</strong></span>
              <span className="border rounded px-3 py-2">{tr("Signature:","අත්සන")} <strong>{isManuallySigned ? tr("manually signed","අතින් අත්සන් කළා") : agreement.signature_status?stateText(agreement.signature_status):tr("not completed","සම්පූර්ණ නැහැ")}</strong></span>
              <Link to={`/dashboard/agreements/${agreement.id}`} className="px-3 py-2 bg-gray-900 text-white rounded hover:bg-gray-800">{tr("Open agreement","ගිවිසුම බලන්න")}</Link>
              {!isActive && !readiness.checks.agreementSigned && (
                <button
                  type="button"
                  disabled={working}
                  onClick={handleManualSignature}
                  className="px-3 py-2 border border-amber-500 text-amber-800 rounded hover:bg-amber-50 disabled:opacity-50"
                >
                  {tr("Mark contract as manually signed","අතින් අත්සන් කළ බව සටහන් කරන්න")}
                </button>
              )}
            </div>
            {isManuallySigned && agreement.signature_completed_at && (
              <p className="text-xs text-amber-700 mt-3">{tr("Manual signature recorded","අතින් අත්සන් කළ බව සටහන් කළ දිනය")} {showDate(agreement.signature_completed_at)}.</p>
            )}
          </section>

          <section className="bg-white rounded-lg shadow p-5">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-semibold">{tr("5. Move-in checklist","5. පදිංචි වීමට පෙර පරීක්ෂා කළ යුතු දේ")}</h2>
                <p className="text-sm text-gray-500">{tr("Check each item with the renter before you tick it.","සලකුණු කිරීමට පෙර කුලී නිවැසියා සමඟ එක් එක් කරුණ බලන්න.")}</p>
              </div>
              {checklist && <span className={`text-xs font-medium px-2 py-1 rounded-full ${readiness.checks.moveInChecklistComplete ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>{stateText(readiness.checks.moveInChecklistComplete ? 'completed' : 'open')}</span>}
            </div>

            {!checklist ? (
              <button disabled={working || !agreement.propertyid} onClick={handleCreateChecklist} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm hover:bg-blue-700 disabled:opacity-50">{tr("Create move-in checklist","පරීක්ෂණ ලැයිස්තුව සාදන්න")}</button>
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
                <p className="text-sm text-amber-800">{tr("No inspection items have been recorded. An empty checklist cannot complete move-in. Add required items to the property checklist, such as keys, meter readings and room condition, then load them here.","පරීක්ෂා කළ යුතු දේ සටහන් කර නැහැ. නිවසේ ලැයිස්තුවට යතුරු, මීටර් කියවීම් හා කාමරවල තත්ත්වය වැනි දේ එක් කර මෙහි ලබාගන්න.")}</p>
                {!isActive && <button disabled={working} onClick={handleCreateChecklist} className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm disabled:opacity-50">{tr("Load property checklist items","නිවසේ පරීක්ෂණ ලැයිස්තුව ලබාගන්න")}</button>}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="bg-white rounded-lg shadow p-5 lg:sticky lg:top-4">
            <h2 className="text-lg font-semibold mb-1">{tr("6. Activation readiness","6. සක්‍රිය කිරීමට පෙර")}</h2>
            <p className="text-sm text-gray-500 mb-4">{tr("Complete the required steps, then activate the tenancy. Check payment slips before giving the keys.","අවශ්‍ය පියවර සම්පූර්ණ කර කුලී ගිවිසුම සක්‍රිය කරන්න. යතුරු දීමට පෙර ගෙවීම් පත්‍රිකා බලන්න.")}</p>
            <div>
              <CheckRow label={tr("Tenant assigned","කුලී නිවැසියා තෝරා ඇත")} complete={readiness.checks.tenantAssigned} />
              <CheckRow label={tr("Account access confirmed","ගිණුමට පිවිසීම තහවුරු වී ඇත")} complete={readiness.checks.accountAccepted} />
              {readiness.checks.rentalReservationValid !== undefined && <CheckRow label={tr("Accepted reservation is current","වෙන් කිරීම වලංගුයි")} complete={readiness.checks.rentalReservationValid} />}
              <CheckRow label={tr("Tenant membership active","කුලී නිවැසියාගේ සාමාජිකත්වය සක්‍රියයි")} complete={readiness.checks.membershipActive} />
              <CheckRow label={tr("Property assigned","නිවස තෝරා ඇත")} complete={readiness.checks.propertyAssigned} />
              <CheckRow label={tr("Agreement signed","ගිවිසුම අත්සන් කර ඇත")} complete={readiness.checks.agreementSigned} />
              <CheckRow label={tr("Security deposit satisfied","තැන්පතුව සම්පූර්ණයි")} complete={readiness.checks.securityDepositSatisfied} />
              {data.firstRentBeforeKeys===true&&<CheckRow label={tr("First rent received","පළමු කුලිය ලැබී ඇත")} complete={readiness.checks.firstRentSatisfied}/>}
              <CheckRow label={tr("Move-in checklist complete","පරීක්ෂණ ලැයිස්තුව සම්පූර්ණයි")} complete={readiness.checks.moveInChecklistComplete} />
            </div>

            {readiness.blockingReasons?.length > 0 && !isActive && (
              <ul className="mt-4 text-xs text-amber-800 bg-amber-50 rounded-md p-3 space-y-1">
                {sinhala()?<li>ඉහත “අවශ්‍යයි” ලෙස දැක්වෙන පියවර සම්පූර්ණ කරන්න. වෙන් කිරීම වෙනස් වී ඇත්නම් වත්මන් යෝජනාව බලන්න.</li>:readiness.blockingReasons.map((reason) => <li key={reason}>• {reason}</li>)}
              </ul>
            )}

            <button
              disabled={working || !readiness.canActivate || isActive}
              onClick={handleActivate}
              className="mt-5 w-full px-4 py-2 bg-green-600 text-white rounded-md font-medium hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {isActive ? tr("Tenancy active","කුලී ගිවිසුම සක්‍රියයි") : tr("Activate tenancy","කුලී ගිවිසුම සක්‍රිය කරන්න")}
            </button>

            {agreement.activated_at && <p className="text-xs text-gray-500 mt-3">{tr("Activated","සක්‍රිය කළ දිනය")} {showDate(agreement.activated_at)}</p>}
          </section>
        </aside>
      </div>
    </div>
  );
};

export default TenancyOnboarding;
