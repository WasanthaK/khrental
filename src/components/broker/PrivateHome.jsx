import {useId,useState} from 'react';
import EnquiryConsent from '../properties/EnquiryConsent.jsx';
import {InvoiceAmounts,InvoiceReceipts} from '../invoices/InvoiceAmounts.jsx';
import HomeAppointments from './HomeAppointments.jsx';
import BrokerChoice from './BrokerChoice.jsx';

export const homePrompts={
  invite:'{owner} chooses {broker} and agrees to the sample fee.|{owner} විසින් {broker} තෝරා ආදර්ශ ගාස්තුවට එකඟ විය යුතුයි.',
  acceptWork:'{broker} accepts the appointment and sends the advert to {owner} for review.|{broker} පැවරීම පිළිගෙන දැන්වීම පරීක්ෂා කිරීමට {owner}ට යැවිය යුතුයි.',
  approveAdvert:'{owner} checks the rent, title and area before approving the private advert.|පෞද්ගලික දැන්වීම අනුමත කිරීමට පෙර {owner} කුලිය, මාතෘකාව සහ ප්‍රදේශය පරීක්ෂා කළ යුතුයි.',
  publish:'{broker} shares the approved advert with this test group only.|{broker} අනුමත දැන්වීම මෙම පරීක්ෂණ කණ්ඩායමට පමණක් පෙන්විය යුතුයි.',
  enquire:'{renter} opens the private advert and agrees to let {broker} arrange the viewing.|{renter} පෞද්ගලික දැන්වීම විවෘත කර නිවස බැලීමට කටයුතු සලසන්න {broker}ට අවසර දිය යුතුයි.'
};

export function HomeStep({action,t,si,busy,send,appointmentExpires}) {
  const [consent,setConsent]=useState(false);
  const id=useId();
  // Only a fixed decision crosses the private boundary, never the live form payload.
  const confirm=step=>send('home',{step,confirmed:true});
  const broker={id:'sample-broker',name:t('{broker}'),district:t('Colombo|කොළඹ')};
  if(action==='enquire'){
    return <form className="lk-form" data-private-enquiry onSubmit={e=>{
      e.preventDefault();
      if(consent&&!busy){confirm('consent');}
    }}>
      <p id={id}>{t('Sample enquiry for {owner} and {broker} only. No contact details will be sent.|මෙය {owner} සහ {broker} සඳහා ආදර්ශ විමසීමක් පමණි. සම්බන්ධතා තොරතුරු යවන්නේ නැත.')}</p>
      <blockquote>{t('May I visit this home?|මට මේ නිවස බැලීමට පැමිණිය හැකිද?')}</blockquote>
      <EnquiryConsent {...{broker,si,consent,busy}} helpId={id} onChange={setConsent}/>
      <button className="lk-primary" disabled={busy||!consent}>{t('Send practice enquiry|ආදර්ශ විමසීම යවන්න')}</button>
    </form>;
  }
  const home={id:'sample-home',name:t('Sample home in Colombo|කොළඹ ආදර්ශ නිවස'),rent:50000,private:true};
  const row={...home,title:t('Colombo house for rent|කොළඹ නිවසක් කුලියට'),area:broker.district,
    broker:broker.name,fee:50000,expires:appointmentExpires,
    status:action==='acceptWork'?'invited':'accepted'};
  const placements=action==='invite'?{items:[],homes:[home]}:{items:[row],homes:[]};
  // The broker's read-only title and area are translated default values.
  // Reload those fields on a language switch while retaining Maya's selections.
  return <HomeAppointments key={action==='acceptWork'?row.title:home.id} practice {...{si,busy,placements}} owner={action!=='acceptWork'} brokers={[broker]}
    submit={data=>{
      if(busy){return;}
      if(action==='invite'&&data.action==='appoint'&&data.property===home.id&&data.broker===broker.id&&
        data.agree&&data.days===30&&data.fee===row.fee){confirm('appoint');}
      if(action==='acceptWork'&&data.action==='acceptHome'&&data.headline===row.title&&data.locationLabel===row.area){confirm('acceptHome');}
      if(action==='approveAdvert'&&data.action==='publishHome'){confirm('publishHome');}
    }}/>;
}

function Replacement({role,t,busy,send,replacement}) {
  const {decision,choices}=replacement;
  const propose=step=>send('replacement',{step});
  const pending=decision==='replace';
  const mine=pending&&role==='renter';
  if(decision==='keepOwner'||decision==='allowBroker'){
    return <p role="status" data-private-replacement>
      {t('Separate enquiry|වෙනම විමසීම')} · {t(decision==='keepOwner'?
        '{renter} chose to stay with {owner}. Anu has no access.|{renter} දිගටම {owner} සමඟ කටයුතු කිරීමට තෝරා ගත්තා. අනුට ප්‍රවේශය නැත.':
        '{renter} agreed to let Anu arrange the visit.|නිවස බැලීමට කටයුතු සලසන්න {renter} අනුට අවසර දුන්නා.')}
    </p>;
  }
  return <details data-private-replacement open={mine}>
    <summary>{mine?t('Your turn · {renter}, choose whether to work with Anu|ඔබේ වාරය · {renter}, අනු සමඟ කටයුතු කරනවාදැයි තෝරන්න'):
      pending?t('Broker change · Waiting for {renter}|තැරැව්කරු වෙනස් කිරීම · {renter}ගේ තීරණය බලාපොරොත්තුවෙන්'):
        t('Separate example · Changing brokers|වෙනම උදාහරණයක් · තැරැව්කරු වෙනස් කිරීම')}</summary>
    <p>{t('This is another enquiry. It does not change the agreement above.|මෙය වෙනත් විමසීමකි. ඉහත ගිවිසුම වෙනස් නොවේ.')}</p>
    {!decision&&(role==='owner'?
      <button className="lk-primary" type="button" disabled={busy} onClick={()=>propose('replace')}>
        {t('Ask {renter} to work with Anu instead of {broker}|{broker} වෙනුවට අනු සමඟ කටයුතු කිරීමට {renter}ගෙන් අසන්න')}
      </button>:<p>{t('Waiting for {owner} to propose another broker.|වෙනත් තැරැව්කරුවකු යෝජනා කරන තෙක් {owner}ගෙන් පිළිතුරක් බලාපොරොත්තුවෙන්.')}</p>)}
    {pending&&(mine?
      <BrokerChoice broker={t('Anu|අනු')} {...{t,busy,choices}} send={propose}/>:
      <p>{t('Waiting for {renter} to choose Anu or stay with you.|අනු තෝරාගන්නවාද ඔබ සමඟ දිගටම කටයුතු කරනවාද යන්න {renter} තීරණය කළ යුතුයි.')}</p>)}
  </details>;
}

export function PrivateAccount({account,t,si,...props}){
  const money=value=>t('Rs. |රු. ')+value.toLocaleString('en-LK');
  const date=value=>{
    const shown=si&&!Intl.DateTimeFormat.supportedLocalesOf('si-LK').length?value:
      new Date(value).toLocaleDateString(si?'si-LK':'en-GB',{timeZone:'Asia/Colombo',dateStyle:'medium'});
    return account.legacyDate?t('Example date|ආදර්ශ දිනය')+' · '+shown:shown;
  };
  const month=account.month?.[si?'si':'en']??account.period;
  const day=account.dueDay;
  const showFirst=props.role==='renter'&&!!props.replacement.decision;
  return <section data-private-account>
    {showFirst&&<Replacement {...props} t={t}/>}
    <h3>{t('Sample rent account · No real charges|ආදර්ශ කුලී ගිණුම · සැබෑ අය කිරීම් නැත')}</h3>
    <p data-rent-summary>{account.receipts.length?
      t('{owner} confirmed that {renter} paid the '+month+' rent in full.|{renter} '+month+' මාසයේ කුලිය සම්පූර්ණයෙන් ගෙවූ බව {owner} තහවුරු කළා.'):
      day?t('{renter} must pay the first month’s rent by '+day+' '+month+'. The deposit is separate.|{renter} '+month+' '+day+' වැනිදා වන විට පළමු මාසයේ කුලිය ගෙවිය යුතුයි. තැන්පතුව වෙනමයි.'):
        t('{renter} pays the first rent on the agreed date. The deposit is separate.|{renter} එකඟ වූ දිනයට පළමු කුලිය ගෙවිය යුතුයි. තැන්පතුව වෙනමයි.')}</p>
    <p data-private-credit>{t('Rent received|ලැබුණු කුලිය')} · <strong>{money(account.credited)}</strong></p>
    <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
      <InvoiceAmounts total={money(account.total)} outstanding={money(account.outstanding)} period={account.period} si={si}/>
    </div>
    <InvoiceReceipts receipts={account.receipts} formatCurrency={money} formatDate={date} si={si}/>
    {!showFirst&&<Replacement {...props} t={t}/>}
  </section>;
}
