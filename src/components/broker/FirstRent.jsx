const words={
  en:['Require the first month’s rent before handing over the keys',
    'Leave unticked to collect rent on the agreed due date.',
    'The first month’s rent must be received before key handover.',
    'First rent is due on the agreed date. Keys can be handed over before that payment.'],
  si:['යතුරු භාර දීමට පෙර පළමු මාසයේ කුලිය අය කරන්න',
    'එකඟ වූ දිනයට කුලිය අය කිරීමට මෙය හිස්ව තබන්න.',
    'යතුරු භාර දීමට පෙර පළමු මාසයේ කුලිය ලැබිය යුතුයි.',
    'පළමු මාසයේ කුලිය එකඟ වූ දිනයට ගෙවිය යුතුයි. ඊට පෙර යතුරු භාර දිය හැකියි.'],
  ta:['சாவியை ஒப்படைக்கும் முன் முதல் மாத வாடகையைப் பெற வேண்டும்',
    'ஒப்புக்கொண்ட தேதியில் வாடகையைப் பெற இதைத் தேர்வு செய்யாமல் விடுங்கள்.',
    'சாவியை ஒப்படைக்கும் முன் முதல் மாத வாடகையைப் பெற வேண்டும்.',
    'முதல் மாத வாடகையை ஒப்புக்கொண்ட தேதியில் செலுத்த வேண்டும். அதற்கு முன்பே சாவியை ஒப்படைக்கலாம்.']
};
export default function FirstRent({value,onChange,disabled,language}) {
  const [label,hint,required,later]=words[(language||document.documentElement.lang).split('-')[0]]||words.en;
  if (!onChange) {return typeof value==='boolean'?<p data-rent-rule>{value?required:later}</p>:null;}
  return <label className="flex items-start gap-3 rounded-lg bg-slate-50 p-3">
    <input name="firstRentBeforeKeys" type="checkbox" className="mt-1 shrink-0" disabled={disabled}
      checked={value===true} onChange={e=>onChange(e.target.checked)}/>
    <span>{label}<small className="block mt-1">{hint}</small></span>
  </label>;
}
