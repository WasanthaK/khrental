import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {isPropertyEnquiriesEnabled} from '../../utils/env';
import SeekerAccount from './SeekerAccount';
import '../../styles/seeker.css';

export default function SeekerLayout({active, children, practiceRole}) {
  const {user,isAuthenticated,loading,logout}=useAuth();
  const sinhala=typeof document!=='undefined'&&document.documentElement.lang.startsWith('si');
  const [error,setError]=useState('');
  const signOut=async()=>{
    setError('');
    try {
      const result=await logout();
      if (!result?.error) {return;}
    } catch { /* Display the same safe message for a rejected request. */ }
    setError(sinhala?'ඉවත් වීමට නොහැකි විය. නැවත උත්සාහ කරන්න.':'We couldn’t sign you out. Please try again.');
  };
  return <div className="seeker-space">
    <a className="seeker-skip" href="#seeker-content">Skip to content</a>
    <header className="seeker-header">
      <Link className="seeker-brand" to="/seeker?purpose=rental" aria-label="Quixo.Homes home">quixo<span>.</span>homes</Link>
      <nav aria-label="Your rental search" className="seeker-nav">
        {[['home','/seeker?purpose=rental','Overview'],['enquiries','/enquire','My enquiries'],['offers','/rental-journey','Offers & agreements']].filter(([key])=>key==='home'||isPropertyEnquiriesEnabled()).map(([key,to,label])=>
          <Link key={key} to={to} aria-current={active===key?'page':undefined}>{label}</Link>)}
      </nav>
      {isAuthenticated && <Link className="seeker-text-link" to="/owner-start">List/manage my property</Link>}
      {isAuthenticated&&!loading&&user&&<SeekerAccount key={user.id||user.email} user={user}
        practiceRole={practiceRole} sinhala={sinhala} signOut={signOut}/>}
    </header>
    <main id="seeker-content" className="seeker-content">
      {error && <p role="alert" className="seeker-alert">{error}</p>}
      {children}
    </main>
    <footer className="seeker-footer"><span>quixo.homes · A place for your next chapter.</span><a href="https://quixo.homes/">Browse rentals</a></footer>
  </div>;
}
