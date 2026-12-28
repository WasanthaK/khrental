import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {isPropertyEnquiriesEnabled} from '../../utils/env';
import '../../styles/seeker.css';

export default function SeekerLayout({active, children}) {
  const {user,isAuthenticated,loading,logout}=useAuth();
  const email=user?.email?.trim();
  const name=user?.name?.trim();
  // The profile can fall back to "User" or the part of the email before @.
  const showName=name&&(!email||!['User',email,email.split('@')[0]].includes(name));
  const sinhala=typeof document!=='undefined'&&document.documentElement.lang.startsWith('si');
  const [error,setError]=useState('');
  return <div className="seeker-space">
    <a className="seeker-skip" href="#seeker-content">Skip to content</a>
    <header className="seeker-header">
      <Link className="seeker-brand" to="/seeker?purpose=rental" aria-label="Quixo.Homes home">quixo<span>.</span>homes</Link>
      <nav aria-label="Your rental search" className="seeker-nav">
        {[['home','/seeker?purpose=rental','Overview'],['enquiries','/enquire','My enquiries'],['offers','/rental-journey','Offers & agreements']].filter(([key])=>key==='home'||isPropertyEnquiriesEnabled()).map(([key,to,label])=>
          <Link key={key} to={to} aria-current={active===key?'page':undefined}>{label}</Link>)}
      </nav>
      {isAuthenticated && <Link className="seeker-text-link" to="/owner-start">List/manage my property</Link>}
      {isAuthenticated&&!loading&&(name||email)&&<div className="seeker-account">
        <span>{sinhala?'පිවිසී ඇත්තේ':'Signed in as'}{showName&&<> <strong><bdi>{name}</bdi></strong></>}</span>
        {email&&<bdi dir="ltr" className="seeker-email">{showName?email:<strong>{email}</strong>}</bdi>}
      </div>}
      {isAuthenticated && <button type="button" className="seeker-signout" onClick={async()=>{
        try {await logout();} catch {setError('We couldn’t sign you out. Please try again.');}
      }}>Sign out</button>}
    </header>
    <main id="seeker-content" className="seeker-content">
      {error && <p role="alert" className="seeker-alert">{error}</p>}
      {children}
    </main>
    <footer className="seeker-footer"><span>quixo.homes · A place for your next chapter.</span><a href="https://quixo.homes/">Browse rentals</a></footer>
  </div>;
}
