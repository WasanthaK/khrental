// Each pair uses plain language for the task and the party responsible.
export const roles={
  owner:'Owner|හිමිකරු',broker:'Broker|තැරැව්කරු',renter:'Renter|කුලී නිවැසියා',
  both:'Owner and renter|හිමිකරු සහ කුලී නිවැසියා'
};
export const tasks={
  brokerConsent:'Choose who will help you through signing.|ගිවිසුම අත්සන් කරන තෙක් ඔබට සහාය වන්නේ කවුදැයි තෝරන්න.',
  invitation:'Check the appointment and fee|පත්වීම හා ගාස්තුව බලන්න',
  scheduled:'Appointment accepted. Work starts on the agreed date.|පත්වීම පිළිගත්තා. එකඟ වූ දිනයේ වැඩ ඇරඹේ.',
  viewing:'Arrange the viewing|නිවස බලන වේලාව සකසන්න',
  apply:'Complete the application in Quixo|Quixo තුළ අයදුම්පත පුරවන්න',
  recommend:'Send the owner a recommendation|හිමිකරුට නිර්දේශයක් යවන්න',
  choose:'Review the application|අයදුම්පත බලන්න',
  terms:'Decide whether to make an offer|යෝජනාවක් යවනවාදැයි තීරණය කරන්න',
  offer:'Review the current offer|දැනට ඇති යෝජනාව බලන්න',
  relay:'Pass the rent request to the owner|කුලිය ගැන ඉල්ලීම හිමිකරුට යවන්න',
  respond:'Review the request. Only a new offer changes the rent.|ඉල්ලීම බලන්න. කුලිය වෙනස් වන්නේ අලුත් යෝජනාවකින් පමණයි.',
  correctDraft:'Check the amounts and send a corrected draft to the owner.|මුදල් නැවත පරීක්ෂා කර නිවැරදි කළ කෙටුම්පත හිමිකරුට යවන්න.',
  reviewProposal:'Refresh the rental offer below and review the broker’s draft.|පහත කුලී යෝජනාව යාවත්කාලීන කර තැරැව්කරුගේ කෙටුම්පත පරීක්ෂා කරන්න.',
  draft:'Prepare the lease from the accepted offer|පිළිගත් යෝජනාව අනුව ගිවිසුම සකසන්න',
  prepare:'Check the agreed amounts for the draft|කෙටුම්පතට එකඟ වූ මුදල් බලන්න',
  checkDraft:'Check the draft in the agreement editor|ගිවිසුමේ කෙටුම්පත බලන්න',
  review:'Review the latest lease|අලුත්ම ගිවිසුම බලන්න',
  signing:'Coordinate signing with both parties|දෙපාර්ශ්වය සමඟ අත්සන් කරන වේලාව සකසන්න',
  signature:'Complete the outstanding signature|ඉතිරි අත්සන තබන්න',
  handover:'Both have signed. The owner checks the final copy and required payments before handing over the keys.|දෙදෙනාම අත්සන් කළා. යතුරු භාර දීමට පෙර හිමිකරු අවසන් පිටපත සහ අවශ්‍ය ගෙවීම් පරීක්ෂා කරයි.',
  paused:'Review on hold. Wait for clearance.|සමාලෝචනය තාවකාලිකව නවතා ඇත. අවසරය ලැබෙන තුරු ඉන්න.',
  stopped:'This enquiry is no longer open for broker work.|මෙම විමසීමේ තැරැව්කරුගේ වැඩ අවසන්.'
};
export const labels={
  allowBroker:'Agree to this broker|මෙම තැරැව්කරුට එකඟ වෙමි',keepOwner:'Continue with the owner|හිමිකරු සමඟ ඉදිරියට යන්න',
  invite:'Find a Broker|තැරැව්කරුවෙකු සොයන්න',replace:'Change broker|තැරැව්කරු මාරු කරන්න',
  acceptWork:'Accept appointment|පත්වීම පිළිගන්න',declineWork:'Decline|ප්‍රතික්ෂේප කරන්න',
  takeOver:'Take over myself|මමම භාරගන්නම්',ask:'Ask for an update|ප්‍රගතිය විමසන්න',
  update:'Reply to the owner|හිමිකරුට පිළිතුරු දෙන්න',recommend:'Send recommendation|නිර්දේශය යවන්න',
  counter:'Ask for a different rent|වෙනත් කුලියක් ඉල්ලන්න',relay:'Send request to owner|ඉල්ලීම හිමිකරුට යවන්න',
  proposeDraft:'Prepare a draft for the owner|හිමිකරුට කෙටුම්පතක් සකසන්න',
  prepare:'Send draft checks|කෙටුම්පතේ පරීක්ෂාව යවන්න',schedule:'Suggest a signing time|අත්සන් කිරීමට වේලාවක් යෝජනා කරන්න',
  remind:'Add a private reminder|පෞද්ගලික මතක් කිරීමක් එක් කරන්න',viewing:'Viewing|නිවස බැලීම'
};
export const outcomes={
  allowBroker:'Renter agreed to this broker|කුලී නිවැසියා මෙම තැරැව්කරුට එකඟ වුණා',
  keepOwner:'Renter chose the owner|කුලී නිවැසියා හිමිකරු තෝරා ගත්තා',
  homeEnquiry:'Sent to the appointed broker|පත් කළ තැරැව්කරුට යැව්වා',stopHome:'Appointment ended|පත්වීම අවසන් කළා',
  invite:'Invitation sent|ඇරයුම යැව්වා',replace:'New broker invited|නව තැරැව්කරුට ඇරයුම යැව්වා',
  acceptWork:'Appointment accepted|පත්වීම පිළිගත්තා',declineWork:'Invitation declined|ඇරයුම ප්‍රතික්ෂේප කළා',
  takeOver:'Owner took over|හිමිකරු වැඩ භාරගත්තා',ask:'Update requested|ප්‍රගතිය විමසුවා',
  counter:'Renter requested a change|කුලී නිවැසියා වෙනසක් ඉල්ලුවා',relay:'Rent request received|කුලිය ගැන ඉල්ලීම ලැබුණා',
  schedule:'A time has been suggested|වේලාවක් යෝජනා කළා',remind:'Reminder added|මතක් කිරීම එක් කළා',
  viewing:'Viewing updated|නිවස බැලීමේ තොරතුරු වෙනස් කළා',
  proceed:'Recommend proceeding|ඉදිරියට යාම නිර්දේශ කරනවා',
  check:'Details need checking|විස්තර පරීක්ෂා කළ යුතුයි',wait:'Still waiting for information|තවම තොරතුරු ලැබී නැහැ',
  ready:'Amounts match|මුදල් ගැළපෙනවා',correction:'Amounts need checking|මුදල් නැවත බලන්න'
};
export const fields={
  recommend:{key:'result',choices:['proceed','check','wait']},update:{key:'note',choices:['onTime','waiting','delayed']},
  proposeDraft:{key:'checklist',choices:['ready','correction']},
  prepare:{key:'checklist',choices:['ready','correction']}
};
export const toInput=value=>new Date(value+19800000).toISOString().slice(0,16);
export function sriTime(value,si=false) {
  if (si&&!Intl.DateTimeFormat.supportedLocalesOf('si-LK').length) {return toInput(value).replace('T',' ');}
  return new Intl.DateTimeFormat(si?'si-LK':'en-GB',{timeZone:'Asia/Colombo',dateStyle:'medium',timeStyle:'short'}).format(value);
}
export const fromInput=value=>Date.parse(value+':00+05:30');
export const rupees=n=>'Rs. '+n.toLocaleString('en-LK');

export const timeline={
  ...outcomes,
  update:'Broker replied|තැරැව්කරු පිළිතුරු දුන්නා',
  proposeDraft:'Draft sent to the owner|කෙටුම්පත හිමිකරුට යැව්වා',
  prepare:'Draft checks sent|කෙටුම්පතේ පරීක්ෂාව යැව්වා',
  recommend:'Recommendation sent|නිර්දේශය යැව්වා',
  view_requested:'Viewing requested|නිවස බලන්න ඉල්ලුවා',
  view_proposed:'Viewing time proposed|නිවස බලන්න වේලාවක් යෝජනා කළා',
  view_confirmed:'Viewing confirmed|නිවස බලන වේලාව තහවුරු කළා',
  view_cancelled:'Viewing cancelled|නිවස බැලීම අවලංගු කළා',
  view_completed:'Viewing completed|නිවස බලා අවසන්',
  view_no_show:'Viewing missed|නිවස බලන්න පැමිණියේ නැහැ',
  apply_submitted:'Application received|අයදුම්පත ලැබුණා',
  apply_needs_information:'Details requested|තව විස්තර ඉල්ලුවා',
  apply_accepted:'Applicant chosen|අයදුම්කරු තෝරා ගත්තා',
  apply_declined:'Application declined|අයදුම්පත ප්‍රතික්ෂේප කළා',
  apply_withdrawn:'Application withdrawn|අයදුම්පත ඉවත් කළා',
  offer_issue:'Offer sent|යෝජනාව යැව්වා',
  offer_accept:'Renter accepted. Home reserved.|කුලී නිවැසියා පිළිගත්තා. නිවස වෙන් කළා.',
  offer_agreement:'Agreement draft created|ගිවිසුමේ කෙටුම්පත සකස් කළා',
  offer_withdraw:'Offer withdrawn|යෝජනාව ඉවත් කළා',
  offer_decline:'Offer declined|යෝජනාව ප්‍රතික්ෂේප කළා',
  offer_expired:'Offer expired|යෝජනාව කල් ඉකුත් වුණා',
  offer_invalidated:'Offer no longer available|යෝජනාව තවදුරටත් වලංගු නැහැ',
  offer_tenancy_closed:'Tenancy ended|කුලී කාලය අවසන්'
};

// Observers hear who is acting and what is happening. Only the responsible
// party gets an instruction, even when two different accounts view one case.
export const waitingFor={
  owner:'Waiting for the owner|හිමිකරුගේ වාරයයි',
  broker:'Waiting for the broker|තැරැව්කරුගේ වාරයයි',
  renter:'Waiting for the renter|කුලී නිවැසියාගේ වාරයයි',
  both:'Waiting for the owner and renter|හිමිකරු සහ කුලී නිවැසියාගේ වාරයයි'
};
export const updates={
  brokerConsent:'The renter decides next. You remain responsible until both agree.|මීළඟ තීරණය කුලී නිවැසියාගේ. දෙදෙනාම එකඟ වන තෙක් වගකීම ඔබ සතුයි.',
  invitation:'The broker needs to accept the appointment.|තැරැව්කරු පත්වීම පිළිගත යුතුයි.',
  scheduled:tasks.scheduled,
  viewing:'The viewing time needs confirmation.|නිවස බලන වේලාව තහවුරු කළ යුතුයි.',
  apply:'The rental application is due in Quixo.|කුලී අයදුම්පත Quixo වෙත ඉදිරිපත් කළ යුතුයි.',
  recommend:'The broker will send a recommendation to the owner.|තැරැව්කරු හිමිකරුට නිර්දේශයක් යවයි.',
  choose:'The owner will review the application.|හිමිකරු අයදුම්පත පරීක්ෂා කරයි.',
  terms:'The owner will decide whether to make an offer.|යෝජනාවක් එවනවාදැයි හිමිකරු තීරණය කරයි.',
  offer:'The renter needs to reply to the offer.|කුලී නිවැසියා යෝජනාවට පිළිතුරු දිය යුතුයි.',
  relay:'The broker will pass the rent request to the owner.|තැරැව්කරු කුලිය ගැන ඉල්ලීම හිමිකරුට යවයි.',
  respond:'The owner will consider the requested rent.|හිමිකරු ඉල්ලූ කුලිය ගැන සලකා බලයි.',
  correctDraft:'The broker needs to correct the draft and send it again.|තැරැව්කරු කෙටුම්පත නිවැරදි කර නැවත එවිය යුතුයි.',
  reviewProposal:'The owner needs to review the broker’s draft.|හිමිකරු තැරැව්කරුගේ කෙටුම්පත පරීක්ෂා කළ යුතුයි.',
  draft:'The owner will prepare the lease.|හිමිකරු ගිවිසුම සකස් කරයි.',
  prepare:'The agreed amounts need checking.|එකඟ වූ මුදල් පරීක්ෂා කළ යුතුයි.',
  checkDraft:'The owner will check the draft. No action needed from you.|හිමිකරු කෙටුම්පත බලයි. දැන් ඔබට කළ යුතු දෙයක් නැහැ.',
  review:'The latest lease needs review.|අලුත්ම ගිවිසුම පරීක්ෂා කළ යුතුයි.',
  signing:'A signing time needs to be arranged.|අත්සන් කරන වේලාව සකස් කළ යුතුයි.',
  signature:'One signature is still needed.|තවත් එක් අත්සනක් අවශ්‍යයි.',
  handover:'Both have signed. The owner checks the final copy and required payments before handing over the keys.|දෙදෙනාම අත්සන් කළා. යතුරු භාර දීමට පෙර හිමිකරු අවසන් පිටපත සහ අවශ්‍ය ගෙවීම් පරීක්ෂා කරයි.',
  paused:tasks.paused,stopped:tasks.stopped
};
// Names come only from this viewer's current enquiry and appointment.
// In particular, a broker must never be given the owner's private enquiry receipt.
function visibleName(view,renterName) {
  const raw=view.turn==='broker'?view.broker:
    view.turn==='renter'&&view.role==='owner'?renterName:null;
  const name=typeof raw==='string'?raw.trim():'';
  return name!=='Seeker'&&name.length<=200&&/^[\p{L}\p{M}\p{Zs}.'’ʼ–\p{Join_Control}-]+$/u.test(name)&&/\p{L}/u.test(name)?name:null;
}
const namedUpdates={
  invitation:'{name} needs to accept the appointment.|{name} පත්වීම පිළිගත යුතුයි.',
  viewing:'{name} needs to confirm the viewing time.|{name} නිවස බලන වේලාව තහවුරු කළ යුතුයි.',
  apply:'{name} needs to submit the application in Quixo.|{name} Quixo හරහා අයදුම්පත යැවිය යුතුයි.',
  recommend:'{name} will send a recommendation to the owner.|{name} හිමිකරුට නිර්දේශයක් යවයි.',
  offer:'{name} needs to reply to the offer.|{name} යෝජනාවට පිළිතුරු දිය යුතුයි.',
  relay:'{name} will pass the rent request to the owner.|{name} කුලිය ගැන ඉල්ලීම හිමිකරුට යවයි.',
  correctDraft:'{name} needs to correct the draft and send it again.|{name} කෙටුම්පත නිවැරදි කර නැවත එවිය යුතුයි.',
  prepare:'{name} needs to check the agreed amounts.|{name} එකඟ වූ මුදල් පරීක්ෂා කළ යුතුයි.',
  review:'{name} needs to review the latest agreement.|{name} නවතම ගිවිසුම පරීක්ෂා කළ යුතුයි.',
  signing:'{name} needs to arrange signing.|{name} අත්සන් කිරීමට වේලාවක් යොදා ගත යුතුයි.',
  signature:'{name} needs to sign the agreement.|{name} ගිවිසුමට අත්සන් කළ යුතුයි.'
};

export function guidance(view,renterName) {
  const mine=view.turn===view.role || (view.turn==='both' && view.role!=='broker');
  const reply=view.role==='broker' && view.actions.includes('update') && !mine;
  const name=mine||reply?null:visibleName(view,renterName);
  const message=view.phase==='draft'&&view.turn==='broker'?
    '{name} needs to prepare the draft for the owner.|{name} හිමිකරුට කෙටුම්පත සකස් කළ යුතුයි.':view.phase==='viewing'&&view.turn==='broker'?
    '{name} needs to arrange a viewing.|{name} නිවස පෙන්වීමට වේලාවක් යොදා ගත යුතුයි.':namedUpdates[view.phase];
  const fallback=view.phase==='draft'&&view.turn==='broker'?
    'The broker will prepare the draft for the owner.|තැරැව්කරු හිමිකරුට කෙටුම්පත සකස් කරයි.':updates[view.phase];
  const missing=view.phase==='correctDraft'&&view.draftMissing;
  const proposed=view.phase==='signing'&&view.meeting;
  const signingUpdate=name?
    '{name} will confirm the signing details with both parties.|{name} දෙපාර්ශ්වය සමඟ අත්සන් කිරීමේ විස්තර තහවුරු කරයි.'.replaceAll('{name}',()=>name):
    'The broker will confirm the signing details with both parties.|තැරැව්කරු දෙපාර්ශ්වය සමඟ අත්සන් කිරීමේ විස්තර තහවුරු කරයි.';
  return {
    heading:mine||reply?'Your turn|ඔබේ වාරයයි':waitingFor[view.turn]||'For your information|ඔබේ දැනගැනීමට',
    detail:missing?
      'Choose a suitable template with all required details and resend the draft.|අවශ්‍ය තොරතුරු ඇති සුදුසු ආකෘතියක් තෝරා කෙටුම්පත නැවත යවන්න.':
      reply?labels.update:proposed?(mine?
      'Confirm the signing details with the owner and renter.|හිමිකරු සහ කුලීකරු සමඟ අත්සන් කිරීමේ විස්තර තහවුරු කරගන්න.':signingUpdate):
      mine?tasks[view.phase]:name&&message?message.replaceAll('{name}',()=>name):fallback,
    primary:reply?'update':mine?({invitation:'acceptWork',recommend:'recommend',draft:'proposeDraft',correctDraft:'proposeDraft',prepare:'prepare',relay:'relay',signing:'schedule'})[view.phase]:null
  };
}
