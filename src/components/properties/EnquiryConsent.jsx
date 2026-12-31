export default function EnquiryConsent({broker,si,consent,busy,helpId,onChange}) {
  return <label className="enquiry-consent"><input type="checkbox" required checked={consent} disabled={busy}
  aria-describedby={helpId}
  onChange={e=>{onChange(e.target.checked);}} />
  <span>{broker?(si?'මගේ නම, තහවුරු කළ ඊමේල් ලිපිනය සහ පණිවිඩය හිමිකරුට ලබා දීමටත්, '+broker.name+' තැරැව්කරුට නිවස බැලීමේ සිට ගිවිසුම අත්සන් කරන තෙක් කටයුතු සම්බන්ධීකරණය කිරීමටත් මම එකඟ වෙමි.':
    'I agree to share my name, verified email and message with the owner and let '+broker.name+' coordinate my viewing and next steps through signing.'):
    (si?'පිළිතුරක් ලබා ගැනීමට මගේ නම, තහවුරු කළ ඊමේල් ලිපිනය සහ පණිවිඩය හිමිකරුට ලබා දීමට එකඟ වෙමි.':'I agree to share my name, verified email and this message with the property owner so they can reply.')}</span>
</label>;
}
