import {brokerEntry} from '../utils/brokerEntry.js';
import {useState,useRef,useEffect} from 'react';
import {Link,useLocation,Navigate} from 'react-router-dom';
import {useAuth} from '../hooks/useAuth';
import {getPlatformClient} from '../services/platformClient';
import {getExistingPropertyWorkspacePath,getOwnerContinuationPath} from '../utils/authRedirect.js';

export default function OwnerSetup(){
  const {user,membership,loading,isAuthenticated,refreshTenantContext}=useAuth();
  const contextUnavailable=isAuthenticated&&user?.tenantContextVerified===false;
  const existingMembership=membership||user?.membership;
  const existingProperties=getExistingPropertyWorkspacePath({user,membership:existingMembership});
  const workspaceName=existingMembership?.tenant?.name||user?.tenant?.name||'Your workspace';
  const identity=String(user?.id||'');
  const saveQueue=useRef(Promise.resolve());
  const currentIdentity=useRef(identity);currentIdentity.current=identity;
  const selected=new URLSearchParams(useLocation().search);
  const entry=brokerEntry(selected);
  const find=entry?.find;
  const si=find&&entry.si;
  const createAnotherWorkspace=selected.get('newWorkspace')==='1';
  // A signed-in account returning from a previously issued verification
  // link must keep its original property country, including a local draft.
  const lkOnly=!!find||createAnotherWorkspace;
  const continuingAccount=isAuthenticated&&!lkOnly;
  const selectedCountry=continuingAccount&&selected.get('country')==='BN'?'BN':'LK';
  const hydratedDraftKey=useRef(null);
  const [draftCountry,setCountry]=useState(selectedCountry);
  // A route transition can run before the current workspace's state is
  // cleared. Never render or submit its market for a new workspace.
  const country=lkOnly?'LK':draftCountry;
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [needsVerification,setNeedsVerification]=useState(false);
  const [verificationMessage,setVerificationMessage]=useState('');
  const [readyDraftKey,setReadyDraftKey]=useState(null);
  const [saveMessage,setSaveMessage]=useState('');
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const legacyKey='quixo.owner-setup.draft.'+identity+(createAnotherWorkspace?'.additional':'');
  const draftKey=lkOnly?legacyKey+'.LK':legacyKey;
  // The existing progress API has one primary draft slot. Never autosave
  // an additional workspace or a different market into that slot.
  const tabOnly=createAnotherWorkspace||(find&&user?.ownerOnboarding?.country==='BN');
  useEffect(()=>{
    if(contextUnavailable){return;}
    if(existingProperties&&!createAnotherWorkspace){
      hydratedDraftKey.current=null;setCountry(selectedCountry);setReadyDraftKey(null);return;
    }
    if(hydratedDraftKey.current===draftKey){return;}
    hydratedDraftKey.current=draftKey;
    const read=key=>{
      try{return identity?JSON.parse(sessionStorage.getItem(key)):null;}
      catch{return null;}
    };
    const valid=draft=>draft&&['LK','BN'].includes(draft.country)&&(!lkOnly||draft.country==='LK')&&
      typeof draft.name==='string'&&draft.name.length<=200&&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.requestId||'');
    const draft=[lkOnly&&read(draftKey),!createAnotherWorkspace&&user?.ownerOnboarding,read(legacyKey)].find(valid);
    setName(draft?.name||'');setCountry(draft?.country||selectedCountry);
    setError('');setBusy(false);setNeedsVerification(false);setVerificationMessage('');setSaveMessage('');
    setRequestId(draft?.requestId||crypto.randomUUID());setReadyDraftKey(draftKey);
  },[identity, legacyKey, lkOnly, createAnotherWorkspace, contextUnavailable, existingProperties, draftKey, user?.ownerOnboarding, selectedCountry]);
  useEffect(()=>{
    if(!identity||readyDraftKey!==draftKey){return;}
    try{sessionStorage.setItem(draftKey,JSON.stringify({name,country,requestId}));}catch{/* Keep the current form usable without storage. */}
  },[identity, readyDraftKey, name, country, requestId, draftKey]);
  useEffect(()=>{
    if(tabOnly||contextUnavailable||!identity||readyDraftKey!==draftKey||loading||busy||!isAuthenticated||(existingProperties&&!createAnotherWorkspace)){return;}
    setSaveMessage(si?'සුරකිමින්…':'Saving setup…');
    let active=true;
    const timer=setTimeout(()=>{
      saveQueue.current=saveQueue.current.catch(()=>{}).then(async()=>{
      if(!active){return;}
      setSaveMessage(si?'සුරකිමින්…':'Saving setup…');
      try{
        const {data,error:sessionError}=await getPlatformClient().auth.getSession();
        if(!active){return;}
        if(sessionError||!data?.session?.access_token||String(data.session.user?.id)!==identity){throw new Error('session changed');}
        const response=await fetch('/api/platform/owner-setup/progress',{method:'POST',
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
          credentials:'omit',cache:'no-store',body:JSON.stringify({name,country,requestId})});
        if(!response.ok){throw new Error('save');}
        if(active&&currentIdentity.current===identity){setSaveMessage(si?'සුරකින ලදී. නැවත පිවිසී ඉදිරියට යා හැකියි.':'Setup saved. You can continue after signing in again.');}
      }catch{if(active&&currentIdentity.current===identity){setSaveMessage('Your latest changes could not be saved. Keep this page open or continue below to retry.');}}
      });
    },400);
    return()=>{active=false;clearTimeout(timer);};
  },[identity,draftKey,si,tabOnly,readyDraftKey,name,country,requestId,loading,busy,isAuthenticated,existingProperties,createAnotherWorkspace,contextUnavailable]);
  const requestVerification=async()=>{
    if(busy){return;}const actorAtStart=identity;setBusy(true);setError('');setVerificationMessage('');
    try{
      const {data,error:sessionError}=await getPlatformClient().auth.getSession();
      if(sessionError||!data?.session?.access_token){throw new Error('Please sign in to continue.');}
      if(currentIdentity.current!==actorAtStart||String(data.session.user?.id)!==actorAtStart){return;}
      const response=await fetch('/api/public-signup/account-challenge',{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
        credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',body:JSON.stringify({country,...(find?{broker:entry.task}:{})})});
      const body=await response.json().catch(()=>null);
      if(currentIdentity.current!==actorAtStart){return;}
      if(!response.ok||body?.data?.accepted!==true){throw new Error(body?.error||'We couldn’t request your verification email. Please try again.');}
      setVerificationMessage(si?'ඔබේ ඊමේල් පණිවිඩ පරීක්ෂා කරන්න.':body.data.message);
    }catch(err){if(currentIdentity.current===actorAtStart){setError(err.message);}}
    finally{if(currentIdentity.current===actorAtStart){setBusy(false);}}
  };
  const submit=async event=>{
    event.preventDefault();if(busy||contextUnavailable){return;}setBusy(true);setError('');
    const actorAtStart=identity;
    try{
      await saveQueue.current;
      const client=getPlatformClient();
      const {data,error:sessionError}=await client.auth.getSession();
      if(sessionError||!data?.session?.access_token){throw new Error('Please sign in to continue.');}
      if(currentIdentity.current!==actorAtStart||String(data.session.user?.id)!==actorAtStart){throw new Error('Your signed-in account changed. Continue with the account that started this setup.');}
      const response=await fetch('/api/platform/owner-setup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
        credentials:'omit',cache:'no-store',body:JSON.stringify({name:name.trim(),country,requestId})});
      const body=await response.json().catch(()=>null);
      if(currentIdentity.current!==actorAtStart){return;}
      if(body?.code==='OWNER_VERIFICATION_REQUIRED'){setNeedsVerification(true);return;}
      if(!response.ok){throw new Error(body?.error||'We couldn’t create your workspace. Please try again.');}
      if(typeof body?.data?.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.data.id)){throw new Error('We couldn’t confirm your workspace. Please try again.');}
      const current=await client.auth.getSession();
      if(currentIdentity.current!==actorAtStart||current.error||
        current.data?.session?.access_token!==data.session.access_token||
        current.data?.session?.user?.id!==data.session.user?.id){
        throw new Error('Your signed-in account changed. It has been kept active. Continue with the account that started this setup.');
      }
      const result=await client.auth.setActiveTenant(body.data.id);
      if(result.error){throw new Error('Your workspace is ready. Please sign in again to continue.');}
      try{sessionStorage.removeItem(draftKey);}catch{/* No draft cleanup is needed when storage is unavailable. */}
      window.location.assign(find&&country==='LK'?entry.destination:'/dashboard/properties/new?country='+country);
    }catch(err){if(currentIdentity.current===actorAtStart){setError(err.message);}}finally{if(currentIdentity.current===actorAtStart){setBusy(false);}}
  };
  if(!loading&&!isAuthenticated&&selected.get('country')?.toUpperCase()==='BN'){
    return <Navigate to="/owner-sign-up?country=BN" replace/>;
  }
  if(find&&!loading&&isAuthenticated&&existingProperties&&String(existingMembership.role).toLowerCase()==='admin'){
    return <Navigate to={entry.destination} replace/>;
  }
  return <main lang={si?'si':undefined} className="auth-shell flex items-center justify-center"><section className="auth-card space-y-6">
    <a className="font-semibold text-blue-700" href="https://quixo.homes/">Quixo.Homes</a>
    <h1 className="auth-title">{find?entry.title:contextUnavailable?'Your property account':isAuthenticated&&!existingProperties?'Continue setting up your property':'Have a property to rent?'}</h1>
    <p className="auth-subtitle">{si?'අනුමත තැරැව්කරුවන් බැලීමට ඔබේ දේපළ කළමනාකරණ ගිණුම සකසන්න. සෙවීමේදී දැන්වීමක් පළ වෙන්නේ නැහැ.':find?'Set up your owner workspace to see approved brokers. Nothing is published when you search.':'Add your property, reach renters and manage the rental from one place.'}</p>
    {loading?<p role="status">Checking your account…</p>:contextUnavailable?<section aria-label="Workspace lookup unavailable" className="space-y-4">
      <p role="alert">We couldn’t load your workspace. Try again to continue with your existing account.</p>
      <button type="button" disabled={busy} className="rounded-lg bg-blue-700 p-3 text-white" onClick={async()=>{
        setBusy(true);try{await refreshTenantContext();}finally{setBusy(false);}
      }}>{busy?'Checking your account…':'Try again'}</button>
    </section>:!isAuthenticated?<div className="space-y-4">
      {selected.get('verification')==='pending'&&<p role="status">Check your email to verify your account. Your next step is adding your first property.</p>}
      <p>Property country · Sri Lanka</p>
      <a className="block rounded-lg bg-blue-700 p-3 text-center text-white" href={find?entry.signup:'/owner-sign-up?country=LK'}>Create owner account</a>
      <Link className="block underline" to={find?'/login'+entry.query:'/login?ownerCountry=LK'}>Already have an account? Sign in</Link>
    </div>:existingProperties&&!createAnotherWorkspace?<section className="space-y-4" aria-label="Your existing workspace">
      {find&&<p role="status">Select a workspace where you are the owner or an administrator to invite a broker.</p>}
      <h2 className="text-xl font-semibold">Continue in {workspaceName}</h2>
      <p>{si?'මේ ගිණුමෙන් ඔබේ සියලු දේපළ, ගිවිසුම් සහ බිල්පත් එක තැනක තබාගත හැකියි.':'A workspace is your account for managing properties. It keeps your properties, team, agreements and invoices together. One workspace can manage many properties.'}</p>
      <Link className="block rounded-lg bg-blue-700 p-3 text-center text-white" to={getOwnerContinuationPath({user,membership:existingMembership})||existingProperties}>{user?.ownerOnboarding?.step==='property'?'Continue to first property':'Open my properties'}</Link>
      {String(existingMembership?.role).toLowerCase()==='admin'&&<Link className="block underline" to={'/dashboard/properties/new?country='+country}>Add a property</Link>}
      <p className="text-sm text-slate-600">For a separately managed business, <Link className="underline" to={'/owner-start?country='+country+'&newWorkspace=1'}>set up another workspace</Link>.</p>
    </section>:readyDraftKey!==draftKey?<p role="status">{si?'රැඳී සිටින්න…':'Preparing your workspace…'}</p>:<form onSubmit={submit} className="space-y-4">
      <p className="text-sm font-medium text-blue-700">{si?'ගිණුම ✓ → ඊමේල් තහවුරු කිරීම → දේපළ විස්තර → තැරැව්කරුවෙකු සොයන්න':<>Account ✓ → Email verification → Workspace → {find?'Find a Broker':'First property'}</>}</p>
      <h2 className="text-xl font-semibold">{si?'පියවර 3/4 · ඔබේ දේපළ කළමනාකරණ ගිණුම සකසන්න':'Step 3 of 4 · Set up your workspace'}</h2>
      <p className="text-sm text-slate-600">{si?'මේ ගිණුමෙන් ඔබේ සියලු දේපළ, ගිවිසුම් සහ බිල්පත් එක තැනක තබාගත හැකියි.':'A workspace is your account for managing properties. It keeps your properties, team, agreements and invoices together. One workspace can manage many properties.'}</p>
      <p className="text-sm text-slate-600">{si?'ඔබේ නම හෝ ව්‍යාපාරයේ නම ඇතුළත් කරන්න. ඊළඟට නම හෝ දිස්ත්‍රික්කය අනුව තැරැව්කරුවෙකු සොයන්න.':<>Use your name or business name. {find?'Next, search for a broker by name or district.':'Next, add your first property and photos (step 4 of 4).'}</>}</p>
      {existingProperties&&<Link className="block underline" to={'/owner-start?country='+(selected.get('country')==='BN'?'BN':'LK')}>Back to my current workspace</Link>}
      <label className="block" htmlFor="owner-workspace">{si?'ඔබේ නම හෝ ව්‍යාපාරයේ නම':'Workspace name'}</label>
      <input id="owner-workspace" className="w-full rounded-lg border p-3" required disabled={busy} maxLength={200} value={name} onChange={e=>setName(e.target.value)} placeholder={si?'නම ඇතුළත් කරන්න':'Your name or property business'}/>
      <label className="block" htmlFor="owner-country">{si?'දේපළ පිහිටි රට':'Property country'}</label>
      <select id="owner-country" disabled={busy||country!=='BN'} className="w-full rounded-lg border p-3" value={country} onChange={e=>setCountry(e.target.value)}><option value="LK">{si?'ශ්‍රී ලංකාව':'Sri Lanka'}</option>{country==='BN'&&<option value="BN">Brunei Darussalam</option>}</select>
      {saveMessage&&<p role="status" className="text-sm text-slate-600">{saveMessage}</p>}
      {error&&<p role="alert" className="text-rose-700">{error}</p>}
      {needsVerification&&<section aria-label="Verify your existing account" className="rounded-lg border border-blue-200 bg-blue-50 p-4 space-y-3">
        <p>{si?'ඉදිරියට යාමට ඊමේල් ලිපිනය තහවුරු කරන්න. ඔබේ විස්තර මෙහි රඳවා ගන්නෙමු.':'Verify your existing account’s email address to continue. We’ll keep your workspace details here.'}</p>
        <button type="button" disabled={busy} onClick={requestVerification} className="rounded-lg border border-blue-700 p-3 text-blue-800">
          {si?(busy?'රැඳී සිටින්න…':verificationMessage?'නැවත යවන්න':'තහවුරු කිරීමේ සබැඳිය යවන්න'):busy?'Please wait…':verificationMessage?'Resend verification email':'Send verification email'}
        </button>
        {verificationMessage&&<p role="status">{verificationMessage} {find?(si?'තහවුරු කළ පසු තැරැව්කරුවෙකු සොයන්න.':'After verifying, select Continue to Find a Broker.'):'After verifying, select Continue to first property.'}</p>}
      </section>}
      <button type="submit" disabled={busy} className="w-full rounded-lg bg-blue-700 p-3 text-white">{si&&country==='LK'?(busy?'සකසමින්…':'තැරැව්කරුවෙකු සොයන්න'):busy?'Setting up…':find&&country==='LK'?'Continue to Find a Broker':'Continue to first property'}</button>
    </form>}
    <a className="block underline" href="https://quixo.homes/">{si?'කුලියට දෙන දේපළ බලන්න':'Browse rentals'}</a>
  </section></main>;
}
