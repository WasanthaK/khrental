import {createHash} from 'node:crypto';
import {guard} from './coordination.js';
import {practiceTerm} from './privateDates.js';

// Only the fictional case uses these proposals. Never accept names, free text,
// payment details or a replacement price from a practice client.
const terms={due:[1,5],repairs:[2500,3500],notice:[1,2]};
const digits=value=>value.toLocaleString('en-US');
const label={
  due:n=>n===1?'Rent due on the 1st|කුලිය ගෙවන දිනය 1 වැනිදා':'Rent due on the 5th|කුලිය ගෙවන දිනය 5 වැනිදා',
  repairs:n=>'Repair limit of Rs. '+digits(n)+'|අලුත්වැඩියා සීමාව රු. '+digits(n),
  notice:n=>n===1?'One month’s notice|මාසයක දැනුම් දීමක්':'Two months’ notice|මාස දෙකක දැනුම් දීමක්'
};

export const nextTerm=(choice,current)=>terms[choice].find(n=>n!==current);

export function draftTerms(changes) {
  const current={due:1,repairs:2500,notice:1};
  let change;
  for(const {by,choice} of changes) {
    guard(Object.hasOwn(terms,choice)&&['owner','renter'].includes(by),409);
    const before=label[choice](current[choice]);
    current[choice]=nextTerm(choice,current[choice]);
    change={by,choice,before,after:label[choice](current[choice]),version:changes.length+1};
  }
  const options=Object.keys(terms).map(choice=>({
    choice,label:label[choice](nextTerm(choice,current[choice]))
  }));
  return {...current,options,change};
}

// The two languages form a single version. Keep every clause on screen, using the
// accepted offer and the same nine sections as the lease rehearsal.
export function resolvePrivateDraft(state,review,preparedAt,terms) {
  // The previous build retained the timestamp but used the fixed example
  // dates. Only an exact match to every stored approval can select a draft.
  const {owner,renter,legacyTerm}=review;
  if (renter!=null&&owner==null) {return null;}
  const candidates=legacyTerm||preparedAt==null?[null]:[preparedAt,null];
  for (const at of candidates) {
    const term=practiceTerm(at);
    const draft=privateDraft(state,review.changes,term,terms);
    if ((owner==null||draft.id===owner)&&(renter==null||draft.id===renter)) {
      return {draft,term,legacyTerm:at==null&&preparedAt!=null};
    }
  }
  return null;
}

function privateDraft(state,changes,term,{due,notice,repairs,options}) {
  guard(state.version===changes.length+1&&repairs===state.limit&&state.accepted?.rent===state.rent&&
    state.accepted.deposit===state.deposit,409);
  const rent=digits(state.rent),deposit=digits(state.deposit),limit=digits(state.limit);
  const day=due===1?'1st':'5th';
  const clauses=[
    ['People and home|පාර්ශ්ව සහ නිවස',
      'Maya of Kandy (owner) lets the two-bedroom sample home on Lake Road, Colombo, to Ravi of Colombo (renter).|මහනුවර පදිංචි හිමිකාරිය වන මායා, කොළඹ ලේක් පාරේ පිහිටි නිදන කාමර දෙකක් සහිත ආදර්ශ නිවස කොළඹ පදිංචි රවිට කුලියට දෙයි.'],
    ['Term and possession|කුලී කාලය සහ භාරදීම',
      'The term runs from '+term.en+'. Maya and Ravi record the condition of the home, its contents and the keys at handover.|කුලී කාලය '+term.si+' දක්වා වේ. භාරදීමේදී මායා සහ රවි නිවසේ හා එහි භාණ්ඩවල තත්ත්වය සහ යතුරු පිළිබඳ විස්තර සටහන් කරති.'],
    ['Rent and payment|කුලිය සහ ගෙවීම',
      state.firstRentBeforeKeys===false?
        `Ravi pays Rs. ${rent} each month by the ${day}, including the first month. He can receive the keys before paying the first month’s rent.|රවි පළමු මාසය ඇතුළුව සෑම මසකම ${due} වැනිදා වන විට රු. ${rent}ක කුලිය ගෙවයි. පළමු මාසයේ කුලිය ගෙවීමට පෙර යතුරු ලබා ගත හැකියි.`:
      `Ravi pays Rs. ${rent} a month by the ${day} of each month. The first month’s rent is due before keys are handed over.|රවි සෑම මසකම ${due} වැනිදා වන විට රු. ${rent}ක මාසික කුලිය ගෙවයි. පළමු මාසයේ කුලිය යතුරු භාරදීමට පෙර ගෙවිය යුතුය.`,
      'Use bank transfer or bank deposit. Maya provides her receiving account privately. Each payer provides a separate slip for each payment.|බැංකු මාරුවකින් හෝ බැංකු තැන්පතුවකින් ගෙවන්න. මායා මුදල් ලැබිය යුතු ගිණුමේ විස්තර පෞද්ගලිකව ලබා දෙයි. ගෙවන අය සෑම ගෙවීමකටම වෙනම රිසිට්පතක් ලබා දෙති.'],
    ['Deposit and refund|තැන්පතුව සහ ආපසු ගෙවීම',
      `Ravi pays a refundable deposit of Rs. ${deposit}, separate from rent. At move-out Maya lists agreed deductions and returns the balance to the account Ravi provides, with proof of payment.|රවි කුලියට අමතරව ආපසු ගෙවන රු. ${deposit}ක තැන්පතුවක් ගෙවයි. රවි නිවසින් ඉවත් වන විට මායා එකඟ වූ අඩු කිරීම් ලැයිස්තුගත කර ඉතිරිය රවි ලබා දෙන ගිණුමට ගෙවා ගෙවීමේ සාක්ෂිය ලබා දෙයි.`],
    ['Bills and repairs|බිල්පත් සහ අලුත්වැඩියා',
      'Ravi pays utility bills and reports faults promptly. Maya remains responsible for arranging repairs even if she asks someone else to do the work. Both agree on access and keep receipts.|රවි ජල හා විදුලි බිල්පත් ගෙවා දෝෂ වහාම දන්වයි. වෙනත් අයෙකුට වැඩ පැවරුවත් අලුත්වැඩියා සංවිධානය කිරීමේ වගකීම මායා සතුය. දෙදෙනාම නිවසට ඇතුළු වන වේලාවට එකඟ වී රිසිට්පත් තබා ගනිති.',
      `For a single repair including parts and labour, Ravi pays up to and including Rs. ${limit}. Above that total Maya pays the full bill for normal wear and Ravi pays the full bill for damage he caused. They can agree on a different split in writing.|කොටස් හා ශ්‍රමය ඇතුළුව එක් අලුත්වැඩියාවක මුළු වියදම රු. ${limit} හෝ ඊට අඩු නම් රවි ගෙවයි. ඊට වැඩි නම් සාමාන්‍ය භාවිතයෙන් ඇති වූ දිරාපත් වීමකට මායා මුළු බිල ගෙවයි. රවි කළ හානියක් නම් රවි මුළු බිල ගෙවයි. වෙනත් බෙදීමකට ලිඛිතව එකඟ විය හැකිය.`],
    ['Use and safety|භාවිතය සහ ආරක්ෂාව',
      'Ravi uses the home only as a residence and keeps it safe. Maya and Ravi agree on visits in advance.|රවි නිවස පදිංචිය සඳහා පමණක් භාවිත කර එය ආරක්ෂිතව තබා ගනියි. මායා සහ රවි නිවසට පැමිණීම ගැන කල් ඇතිව එකඟ වෙති.'],
    ['Ending the tenancy|කුලී කාලය අවසන් කිරීම',
      `Either party gives ${notice===1?'one month':'two months'} of written notice to end the tenancy. Both record any agreed change to the end date in writing.|කුලිය අවසන් කිරීමට ඕනෑම පාර්ශ්වයක් ${notice===1?'මාසයකට':'මාස දෙකකට'} පෙර ලිඛිතව දැනුම් දෙයි. අවසන් දිනය වෙනස් කිරීමට එකඟ වුවහොත් දෙදෙනාම එය ලිඛිතව සටහන් කරති.`],
    ['Return and disputes|ආපසු භාරදීම සහ මතභේද',
      'Ravi returns the keys at move-out. Both compare the condition with the handover record, list unpaid bills and discuss disputed charges using receipts.|පිටව යන විට රවි යතුරු ආපසු දෙයි. දෙදෙනාම භාරදීමේ සටහන සමඟ නිවසේ තත්ත්වය සසඳා, නොගෙවූ බිල්පත් ලැයිස්තුගත කර, මතභේද ඇති ගාස්තු රිසිට්පත් සමඟ සාකච්ඡා කරති.'],
    ['Approval, signing and keys|අනුමැතිය, අත්සන් සහ යතුරු',
      'Maya and Ravi must approve the same version. Any revision needs both approvals again. Approval alone does not sign the agreement.|මායා සහ රවි එකම පිටපත අනුමත කළ යුතුය. සංශෝධනයක් කළ විට දෙදෙනාම නැවත අනුමත කළ යුතුය. අනුමැතිය පමණක් අත්සන් කිරීමක් නොවේ.',
      state.route==='notary'?
        'Both sign on paper with an external notary. Maya returns the complete notarised copy for review and archiving. The copy must be accepted before proceeding. No digital signature follows.|දෙදෙනාම බාහිර නොතාරිස්වරයකු ඉදිරියේ කඩදාසි ගිවිසුමට අත්සන් කරති. මායා නොතාරිස්වරයා සහතික කළ සම්පූර්ණ පිටපත පරීක්ෂා කර සුරැකීමට ලබා දෙයි. ඉදිරියට යාමට පෙර එය පිළිගත යුතුය. නැවත ඩිජිටල් අත්සන් අවශ්‍ය නැත.':
        'Maya and Ravi each sign the simple agreement and keep a copy.|මායා සහ රවි සරල ගිවිසුමට අත්සන් කර පිටපත බැගින් තබා ගනිති.',
      state.firstRentBeforeKeys===false?
        'Maya hands over the keys after both sign and she confirms the deposit. Both confirm handover.|දෙදෙනාම අත්සන් කර තැන්පතුව ලැබුණු බව මායා තහවුරු කළ පසු ඇය යතුරු භාර දෙයි. දෙදෙනාම භාරදීම තහවුරු කරති.':
      'Maya hands over the keys only after both sign and she separately confirms receipt of the deposit and first month’s rent. Both confirm handover.|දෙදෙනාම අත්සන් කර තැන්පතුව සහ පළමු මාසයේ කුලිය ලැබුණු බව මායා වෙන වෙනම තහවුරු කළ පසුව පමණක් ඇය යතුරු භාර දෙයි. දෙදෙනාම භාරදීම තහවුරු කරති.']
  ];
  const {route,version}=state;
  const id=createHash('sha256').update(JSON.stringify([route,version,clauses])).digest('hex');
  return {route,version,id,clauses,options};
}
