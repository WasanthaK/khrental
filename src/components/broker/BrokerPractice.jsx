import {useEffect,useRef} from 'react';
import {mountLetting} from './lettingView.js';
import './letting.css';

const testId=import.meta.env.VITE_LK_BROKER_ENQUIRY;
export default function BrokerPractice({call,owner=false}) {
  const container=useRef(null);
  const enabled=import.meta.env.MODE==='test' && /^[a-f0-9-]{36}$/i.test(testId||'');
  useEffect(()=>{
    if (!enabled) {return undefined;}
    const request=async body=>{
      const post=path=>call({method:'POST',body,path:'/'+testId+'/'+path});
      if (owner) {return post('broker-journey');}
      // The server verifies each assignment. A personal URL never supplies a role.
      try {return await post('broker-journey');}
      catch (error) {
        if (error.code!=='ENQUIRY_NOT_FOUND') {throw error;}
        return post('broker-office');
      }
    };
    const si=document.documentElement.lang.startsWith('si');
    return mountLetting(container.current,{request,si});
  },[call,enabled,owner]);
  return enabled?<aside aria-label="Practice letting">
    <h2>Lake Road · Unit 2 · Practice only</h2>
    <p>Fictional data. No real offer, message, signature or payment.</p>
    <div ref={container} />
  </aside>:null;
}
