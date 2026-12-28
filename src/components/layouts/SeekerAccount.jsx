import {useEffect,useId,useRef,useState} from 'react';
import {ArrowRightOnRectangleIcon,ChevronDownIcon} from '@heroicons/react/24/outline';

const roles={
  broker:['Broker','තැරැව්කරු'],
  owner:['Owner','හිමිකාරිය'],
  renter:['Renter','කුලී නිවැසියා']
};

export default function SeekerAccount({user,practiceRole,sinhala,signOut}) {
  const [open,setOpen]=useState(false);
  const container=useRef(null),button=useRef(null);
  const panel=useId();
  const email=user.email?.trim();
  const name=user.name?.trim();
  // The auth profile can use a generic label or just the part before @.
  const named=name&&!['User',email,email?.split('@')[0]].includes(name);
  const profile=sinhala?'මගේ පැතිකඩ':'My profile';
  const identity=(named?name:email)||profile;
  const signedIn=sinhala?'පිවිසී ඇත':'Signed in';
  const role=roles[practiceRole]?.[sinhala?1:0];
  const detail=role?role+(sinhala?' · පුහුණුව':' · Private test'):signedIn;
  const preference=named&&email&&user.id?'quixo.header.showEmail.'+user.id:null;
  const [showEmail,setShowEmail]=useState(()=>{
    try {return !!preference&&localStorage.getItem(preference)==='1';}
    catch {return false;}
  });
  const [saveFailed,setSaveFailed]=useState(false);
  function changeEmailVisibility(checked) {
    try {
      if (checked) {localStorage.setItem(preference,'1');}
      else {localStorage.removeItem(preference);}
      setShowEmail(checked);
      setSaveFailed(false);
    } catch {setSaveFailed(true);}
  }

  useEffect(()=>{
    if (!open) {return undefined;}
    const outside=event=>{
      if (!container.current?.contains(event.target)) {setOpen(false);}
    };
    const escape=event=>{
      if (event.key==='Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('focusin',outside);
      document.removeEventListener('keydown',escape);
    };
  },[open]);

  return <div ref={container} className="seeker-account" data-role={practiceRole}>
    <button ref={button} type="button" className="seeker-account-toggle" aria-expanded={open}
      aria-controls={open?panel:undefined} onClick={()=>setOpen(!open)}>
      <span className="seeker-avatar" aria-hidden="true">{Array.from(identity)[0].toUpperCase()}</span>
      <span className="seeker-account-label">
        <strong><bdi>{identity}</bdi></strong>
        <span>{detail}</span>
        {preference&&showEmail&&<bdi dir="ltr">{email}</bdi>}
      </span>
      <ChevronDownIcon aria-hidden="true"/>
    </button>
    {open&&<div id={panel} className="seeker-account-panel">
      <div className="seeker-profile-title"><strong>{profile}</strong><span>{signedIn}</span></div>
      {named&&<strong><bdi>{name}</bdi></strong>}
      {email&&<bdi className="seeker-email" dir="ltr">{email}</bdi>}
      {role&&<span className="seeker-profile-role">{detail}</span>}
      {preference&&<fieldset>
        <legend>{sinhala?'ගිණුම් සැකසුම්':'Account settings'}</legend>
        <label>
          <input type="checkbox" checked={showEmail} onChange={e=>changeEmailVisibility(e.target.checked)}/>
          {sinhala?'මෙම උපාංගයේ මගේ නම සමඟ ඊමේල් ලිපිනයත් පෙන්වන්න':'Show my email with my name on this device'}
        </label>
        {saveFailed&&<p role="alert">{sinhala?'සැකසුම සුරැකීමට නොහැකි විය.':'This browser couldn’t save your setting.'}</p>}
      </fieldset>}
      <button className="seeker-signout" type="button" onClick={()=>{setOpen(false);signOut();}}>
        <ArrowRightOnRectangleIcon aria-hidden="true"/>{sinhala?'ඉවත් වන්න':'Sign out'}
      </button>
    </div>}
  </div>;
}
