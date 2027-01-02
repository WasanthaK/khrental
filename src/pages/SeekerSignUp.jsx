import {brokerEntry} from '../utils/brokerEntry.js';
// Separate seeker identity registration. Never use the legacy renter signup.
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isPublicSignupUiEnabled } from '../utils/env';
import {enquiryIntentFromSearch,enquiryLoginSearch,pendingVerificationBrowseUrl} from '../utils/enquiryReturnPath.js';

export default function SeekerSignUp() {
  const location=useLocation();
  const params=new URLSearchParams(location.search);
  const retired=['country','ownerCountry'].some(key=>params.getAll(key).some(value=>value.trim().toUpperCase()==='BN'));
  const broker=brokerEntry(location.search);
  const ownerCountry=location.pathname==='/owner-sign-up'?'LK':null;
  const enquiry=enquiryIntentFromSearch(location.search);
  const returnSearch=broker?broker.query:ownerCountry?'?ownerCountry='+ownerCountry:enquiryLoginSearch(location.search);
  const enabled = isPublicSignupUiEnabled();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent,setSent]=useState(false);
  const [message, setMessage] = useState('');

  const submit = async event => {
    event.preventDefault();
    if (retired || !enabled || busy) {return;}
    setBusy(true);
    try {
      const response = await fetch('/api/public-signup/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(),...(broker?{broker:broker.task}:ownerCountry?{ownerCountry}:enquiry?{enquiry}:{}) }),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        redirect: 'error'
      });
      if (!response.ok) {throw Error('Unavailable');}
      setMessage('If registration is available for this email address, a verification email will be sent.');
      setEmail('');
      setName('');
      if(broker){
        setSent(true);
        setMessage(broker.si?'ඊමේල් පණිවිඩය බලන්න. දැනටමත් ගිණුමක් තිබේ නම් පහතින් පිවිසෙන්න.':'Check your email to continue. If you already have an account, sign in below.');
        return;
      }
      window.location.assign(ownerCountry?'/owner-start?country='+ownerCountry+'&verification=pending':pendingVerificationBrowseUrl(location.search));
    } catch {
      setMessage('Registration is unavailable right now. Please try again later.');
    } finally { setBusy(false); }
  };

  if(retired){return <main className="auth-shell flex items-center justify-center">
    <section className="auth-card space-y-5">
      <h1 className="auth-title">This registration link is no longer available</h1>
      <Link className="block underline" to="/login">Sign in to your existing account</Link>
      <a className="block underline" href="https://quixo.homes/lk/">Visit Quixo Homes Sri Lanka</a>
    </section></main>;}
  return (
    <main lang={broker?.si?'si':undefined} className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm">
        <p className="font-semibold text-blue-700">Quixo.Homes</p>
        <h1 lang={broker?.si?"si":"en"} className="mt-2 text-2xl font-semibold text-slate-900">{broker?broker.title:ownerCountry?'Start managing your property':'Find your next place'}</h1>
        {broker&&sent ? null : !enabled ? <p className="mt-4 text-slate-600">Public registration is not available yet.</p> :
          <form onSubmit={submit} className="mt-6 space-y-4">
            {ownerCountry&&!broker&&<p>Property country <strong>Sri Lanka</strong></p>}

            <p className="text-sm text-slate-600">{broker?.si?(broker.find?'අනුමත තැරැව්කරුවන් බැලීමට හිමිකරු ගිණුමක් සාදන්න.':'ගිණුමක් සාදා ඔබේ නම සහ දිස්ත්‍රික්කය අනුමැතිය සඳහා යවන්න.'):broker?(broker.find?'Create an owner account to see approved brokers.':'Create an account, then send your public name and district for review.'):ownerCountry?'Create your account to add a property, reach renters and manage your rental.':'Create your free account to contact owners, arrange viewings and keep track of your rental search.'} {broker?.si?'ඊමේල් ලිපිනය තහවුරු කර මුරපදයක් තෝරා ගැනීමට අපි ඔබට සබැඳියක් එවන්නෙමු.':'We’ll email you a link to verify your address and set a password.'}</p>
            <label className="block text-sm font-medium" htmlFor="seeker-name">{broker?.si?'සම්පූර්ණ නම':'Full name'}</label>
            <input className="w-full rounded-lg border p-3" id="seeker-name" autoComplete="name"
              maxLength={255} required value={name} onChange={e => setName(e.target.value)} />
            <label className="block text-sm font-medium" htmlFor="seeker-email">{broker?.si?'ඊමේල් ලිපිනය':'Email'}</label>
            <input className="w-full rounded-lg border p-3" id="seeker-email" type="email"
              autoComplete="email" maxLength={320} required value={email}
              onChange={e => setEmail(e.target.value)} />
            <button className="w-full rounded-lg bg-blue-700 px-4 py-3 text-white disabled:opacity-60" disabled={busy}
              type="submit">{broker?.si?(busy?'යවමින්…':'තහවුරු කිරීමේ සබැඳිය යවන්න'):busy ? 'Requesting…' : 'Send verification link'}</button>
          </form>}
        {message && <p role="status" className="mt-4 text-sm text-slate-700">{message}</p>}
        <Link to={'/login'+returnSearch} className="mt-6 inline-block text-blue-700 underline">{broker?.si?'පිවිසෙන්න':'Back to sign in'}</Link>
      </section>
    </main>
  );
}
