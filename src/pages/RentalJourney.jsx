import {brokerEntry} from '../utils/brokerEntry.js';
import {Coordination,BrokerDesk} from '../components/broker/Coordination.jsx';
import BrokerPractice from '../components/broker/BrokerPractice.jsx';
import SeekerLayout from '../components/layouts/SeekerLayout';
import {useEffect,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAuth} from '../hooks/useAuth';
import {getPlatformClient} from '../services/platformClient';
import {requestSeekerEnquiries} from '../services/seekerContextClient';
import PropertyOffer from '../components/properties/PropertyOffer';

const call=options=>requestSeekerEnquiries({getSession:()=>getPlatformClient().auth.getSession(),...options});
function BrokerAccountHelp({status,entry,identity}){
  const {logout}=useAuth();
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState('');
  const t=(en,si)=>entry.si?si:en;
  async function signIn(){
    if(busy){return;}
    setBusy(true);setError('');
    try{
      const result=await logout();
      if(result?.error){throw result.error;}
      window.location.assign('/login'+entry.query);
    }catch{
      setError(t('Could not sign out. Try the account menu above.','ඉවත් වීමට නොහැකි විය. ඉහළ ගිණුම් මෙනුවෙන් නැවත උත්සාහ කරන්න.'));
      setBusy(false);
    }
  }
  async function verify(){
    if(busy||sent){return;}
    setBusy(true);setError('');
    try{
      const session=await getPlatformClient().auth.getSession();
      const current=session.data?.session;
      if(session.error||!current?.access_token||String(current.user?.id)!==identity){throw new Error();}
      const res=await fetch('/api/public-signup/account-challenge',{
        method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+current.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({country:'LK',broker:entry.task})
      });
      if(res.status===429){
        setError(t('Check your inbox or wait before requesting another link.','ඊමේල් බලන්න. නැවත ඉල්ලීමට ටිකක් රැඳී සිටින්න.'));return;
      }
      if(!res.ok||!(await res.json()).data?.accepted){throw new Error();}
      setSent(true);
    }catch{
      setError(t('We couldn’t send a link. Sign in again with the account you want to use.','සබැඳිය යැවිය නොහැකි විය. ඔබට අවශ්‍ය ගිණුමෙන් නැවත පිවිසෙන්න.'));
    }finally{setBusy(false);}
  }
  return <div className="space-y-4" data-broker-recovery>
    <p role="status">{sent?t('Open the link in your email to continue your broker application.','තැරැව්කරු අයදුම්පත දිගටම කරගෙන යාමට ඊමේල් සබැඳිය විවෘත කරන්න.'):
      status===401?t('Your session has ended. Sign in again to continue.','ඔබේ සැසිය අවසන්. නැවත පිවිසෙන්න.'):
        t('We couldn’t confirm this account. Verify your email or sign in with another account.','මෙම ගිණුම තහවුරු කළ නොහැක. ඊමේල් ලිපිනය තහවුරු කරන්න හෝ වෙනත් ගිණුමකින් පිවිසෙන්න.')}</p>
    {status===403&&!sent&&<button type="button" className="block rounded-lg bg-blue-700 p-3 text-white" disabled={busy} onClick={verify} data-verify-account>
      {t('Send verification email','තහවුරු කිරීමේ සබැඳිය යවන්න')}</button>}
    <button type="button" className="block underline py-3" disabled={busy} onClick={signIn} data-switch-account>
      {t('Sign out and sign in again','ඉවත් වී නැවත පිවිසෙන්න')}</button>
    {error&&<p role="alert">{error}</p>}
    <a href="mailto:support@quixo.online" className="block underline py-2">{t('Contact support','සහාය ලබාගන්න')}</a>
  </div>;
}

const RentalJourney=()=>{
  const {user,isAuthenticated,loading}=useAuth();
  const [practiceRole,setPracticeRole]=useState();
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[offset,setOffset]=useState(0);
  const entry=brokerEntry(useLocation().search);
  const joining=entry&&!entry.find;
  const identity=String(user?.id||'');
  useEffect(()=>{
    let active=true;setSnapshot(null);setError('');
    if(loading||!isAuthenticated||joining){return()=>{active=false;};}
    call({path:'/journey?offset='+offset}).then(data=>{if(active){setSnapshot({identity,...data});}})
      .catch(err=>{if(active){setError(err.message||'Unable to load your rental journey.');}});
    return()=>{active=false;};
  },[identity,loading,isAuthenticated,offset,joining]);
  if(joining){return <SeekerLayout active="offers" practiceRole={practiceRole}>
    <section lang={entry.si?'si':'en'} className="max-w-2xl mx-auto space-y-4">
      <h1 className="text-2xl font-semibold">{entry.title}</h1>
      {loading?<p role="status">{entry.si?'රැඳී සිටින්න…':'Checking your account…'}</p>:
        isAuthenticated&&identity?<BrokerDesk key={identity+entry.task} entry={entry} call={call} onPracticeRole={setPracticeRole}
          accountRecovery={status=><BrokerAccountHelp {...{status,entry,identity}}/>}/>:
          <Link className="underline" to={'/login'+entry.query}>{entry.si?'පිවිසෙන්න':'Sign in to continue'}</Link>}
      <Link className="underline" to="/rental-journey">{entry.si?'මගේ කුලී කටයුතු':'Go to my rental journey'}</Link>
    </section>
  </SeekerLayout>;}
  const current=snapshot?.identity===identity&&isAuthenticated?snapshot:null;
  return <SeekerLayout active="offers" practiceRole={current?practiceRole:undefined}><div className="space-y-5">
    <div className="seeker-page-heading"><div><p className="seeker-kicker">Your next chapter</p><h1>Offers & agreements</h1>
    <p className="seeker-intro">Review offers from property owners and follow your agreement’s next steps.</p></div><Link className="seeker-button seeker-button-secondary" to="/enquire">My enquiries</Link></div>
    {!loading&&!isAuthenticated&&<Link to="/login" className="underline">Sign in to continue</Link>}
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {isAuthenticated&&!current&&!error&&<p role="status">Loading rental journey…</p>}
    {current&&<BrokerDesk key={'broker:'+identity} call={call} onPracticeRole={setPracticeRole}/>}
    {current&&<BrokerPractice key={identity} call={call}/> }
    {current?.items.length===0&&<div className="seeker-empty"><div className="seeker-empty-icon" aria-hidden="true">⌂</div><h2>{offset>0?'You’ve reached the end':'A place to plan your next move'}</h2><p>{offset>0?'Go back to see earlier enquiries and offers.':'When an owner makes you a rental offer, you can review its terms here. Start by finding a property and contacting its owner.'}</p><Link className="seeker-button" to="/seeker?purpose=rental#browse-rentals">Find a rental</Link></div>}
    {current?.items.map(item=><article key={identity+':'+item.id} className="seeker-card space-y-3">
      <h2 className="text-xl font-semibold">{item.title}</h2><p>Enquiry: {item.status}</p>
      <p className="whitespace-pre-wrap">{item.message}</p>{item.response&&<p className="whitespace-pre-wrap">Owner response: {item.response}</p>}
      {item.country==='LK'&&<Coordination id={item.id} call={call}/>}
      <PropertyOffer enquiry={item} call={call} />
    </article>)}
    {current&&(offset>0||current.hasMore)&&<div className="seeker-pagination"><button disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-50))}>Previous</button>
      <button disabled={!current.hasMore} onClick={()=>setOffset(n=>n+50)}>Next</button></div>}
    </div></SeekerLayout>;
};
export default RentalJourney;
