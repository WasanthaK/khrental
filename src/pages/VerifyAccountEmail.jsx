import {brokerEntry} from '../utils/brokerEntry.js';
import {useState} from 'react';
import {ownerSetupPath} from '../utils/enquiryReturnPath.js';
import {isPublicSignupUiEnabled} from '../utils/env.js';

export default function VerifyAccountEmail({initialContext}) {
  const entry=brokerEntry(initialContext.enquirySearch);
  const si=entry?.si;
  // Re-enter through sign-in so the current session and role are checked
  // independently of the account whose email was just verified.
  const destination=entry?'/login'+entry.query:ownerSetupPath(initialContext.enquirySearch)||'/owner-start';
  const [busy,setBusy]=useState(false);
  const [verified,setVerified]=useState(false);
  const [error,setError]=useState('');
  const submit=async event=>{
    event.preventDefault();if(busy||verified){return;}setBusy(true);setError('');
    try{
      const response=await fetch('/api/public-signup/account-redeem',{method:'POST',
        headers:{'Content-Type':'application/json'},credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
        body:JSON.stringify({token:initialContext.token,challengeId:initialContext.accountChallenge})});
      const body=await response.json().catch(()=>null);
      if(!response.ok||body?.data?.verified!==true){throw new Error(body?.error||'We couldn’t verify your email. Please try again.');}
      setVerified(true);
    }catch(error){setError(error.message);}finally{setBusy(false);}
  };
  return <main lang={si?'si':'en'} className="auth-shell flex items-center justify-center"><section className="auth-card space-y-5">
    <p className="font-semibold text-blue-700">Quixo.Homes</p>
    <h1 className="auth-title">{si?(verified?'ඊමේල් ලිපිනය තහවුරු කළා':'ඔබේ ඊමේල් ලිපිනය තහවුරු කරන්න'):verified?'Email verified':'Verify your email'}</h1>
    {!isPublicSignupUiEnabled()?<p>Account verification is unavailable.</p>:verified?<>
      <p>{entry?(si?'තහවුරු කළ ගිණුමෙන් ඉදිරියට යන්න. වෙනත් ගිණුමකින් පිවිසී ඇත්නම් පළමුව ඉවත් වන්න.':'Continue with the account you verified. If another account is open, sign out of it first.'):'Your existing account’s email is verified. Return to your property setup tab and continue, or open setup here.'}</p>
      <a className="block rounded-lg bg-blue-700 p-3 text-center text-white" href={destination}>{entry?.title||'Continue property setup'}</a>
      {!entry&&<p className="text-sm">Using another browser? <a className="underline" href={'/login'+initialContext.enquirySearch}>Sign in to your existing account</a>.</p>}
    </>:<form onSubmit={submit} className="space-y-5">
      <p>{entry?(si?'ඉදිරියට යාමට ඔබේ ගිණුමේ ඊමේල් ලිපිනය තහවුරු කරන්න. ඔබේ මුරපදය වෙනස් නොවේ.':'Verify the email on your existing account to continue. Your password and signed-in account will stay the same.'):'Confirm this email address for your existing account to continue property setup. Your password and signed-in account will stay the same.'}</p>
      {error&&<p role="alert" className="text-rose-700">{si?'ඊමේල් ලිපිනය තහවුරු කළ නොහැක. නැවත උත්සාහ කරන්න හෝ අලුත් සබැඳියක් ඉල්ලන්න.':error}</p>}
      <button className="w-full rounded-lg bg-blue-700 p-3 text-white" disabled={busy} type="submit">{si?(busy?'තහවුරු කරමින්…':'ඊමේල් ලිපිනය තහවුරු කරන්න'):busy?'Verifying…':'Verify email'}</button>
      <a className="block underline" href={destination}>{entry?.title||'Return to property setup'}</a>
    </form>}
  </section></main>;
}
