import {useRef,useState} from 'react';
import {choose} from './lettingText.js';

const t=pair=>choose(pair,document.documentElement.lang.startsWith('si'));

export default function BankSlip({send,payment,remaining,evidence=false,operation='addEvidence',credit}) {
  const reviewing=operation==='verifyCredit',claim=operation==='reportUnpaid';
  const canvas=useRef(),anchor=useRef(),serial=useRef(0);
  const [ready,setReady]=useState(false),[problem,setProblem]=useState(false);
  const select=async e=>{
    const file=e.target.files?.[0],ticket=++serial.current;
    setReady(false);setProblem(false);
    try {
      if (!file||file.size>10000000||!['image/jpeg','image/png'].includes(file.type)) {throw Error();}
      const photo=await createImageBitmap(file);
      if (ticket!==serial.current||!canvas.current) {photo.close();return;}
      const scale=Math.min(1,1150/Math.max(photo.width,photo.height));
      const c=canvas.current;
      c.width=Math.round(photo.width*scale);c.height=Math.round(photo.height*scale);
      const ctx=c.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(photo,0,0,c.width,c.height);photo.close();
      if (c.width<120||c.height<80) {throw Error();}
      setReady(true);
    } catch {if(ticket===serial.current){setProblem(true);}}
  };
  const point=e=>{
    const c=canvas.current,r=c.getBoundingClientRect();
    return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height];
  };
  const submit=e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    let image=canvas.current.toDataURL('image/jpeg',0.76).split(',')[1];
    if (image.length>220000) {image=canvas.current.toDataURL('image/jpeg',0.54).split(',')[1];}
    if (image.length>220000) {setProblem(true);return;}
    if(credit){
      send(operation,{amount:Number(data.get('amount')),reference:data.get('reference').trim(),
        creditedOn:data.get('creditedOn'),image,...(reviewing?{text:data.get('note').trim()}:{received:true})});
      return;
    }
    if(evidence){send(operation,{text:data.get('note').trim(),image});return;}
    send(payment?'sendMoveSlip':'sendSlip',{...(payment?{amount:payment.amount,kind:payment.kind}:{amount:Number(data.get('amount'))}),method:data.get('method'),reference:data.get('reference').trim(),image});
  };
  return <form className="lk-form" onSubmit={submit}>
    {credit&&<>
      <p>{t(reviewing?'Check the bank record independently. Attach the redacted credit entry for this transfer only.|බැංකු වාර්තාව වෙනම පරීක්ෂා කරන්න. මෙම ගනුදෙනුවේ බැර වූ මුදල පෙන්වන පිටපත පමණක් අමුණන්න.':
        'Check your bank account and attach the credit entry for this payment. Hide all other transactions.|ඔබේ ගිණුම පරීක්ෂා කර මෙම ගෙවීම බැර වූ සටහන අමුණන්න. අනෙක් ගනුදෙනු සඟවන්න.')}</p>
      <label>{t('Date credited|බැර වූ දිනය')}<input type="date" name="creditedOn" required/></label>
      <label>{t('Amount received (Rs.)|ලැබුණු මුදල (රු.)')}<input name="amount" type="number" min="1" required defaultValue={credit.amount}/></label>
      <label>{t('Bank reference on the credit|බැරවීමේ බැංකු යොමුව')}<input name="reference" required maxLength={64} defaultValue={credit.reference}/></label>
      {reviewing&&<label>{t('Explain how you verified the credit. Omit account details.|බැරවීම තහවුරු කළ ආකාරය සඳහන් කරන්න. ගිණුම් විස්තර ලියන්න එපා.')}<textarea name="note" required minLength={4} maxLength={500}/></label>}
    </>}
    {claim&&<p>{t('Attach a redacted statement or bank letter for the period checked. We include the bill and existing receipts. Say if you received nothing.|පරීක්ෂා කළ කාලයට අදාළ බැංකු ප්‍රකාශයක් හෝ ලිපියක් අමුණන්න. බිල හා රිසිට්පත් අපි එක් කරමු. කිසිවක් නොලැබුණේ නම් එය සඳහන් කරන්න.')}</p>}
    {!credit&&(evidence?<label>{t('Explain the proof|සාක්ෂිය විස්තර කරන්න')}<textarea name="note" required minLength={4} maxLength={500}/></label>:<>
    {remaining&&<label>{t('Amount on this slip (Rs.)|මෙම පත්‍රිකාවේ මුදල (රු.)')}<input required name="amount" type="number" min="1" max={remaining} defaultValue={remaining}/></label>}
    <label>{t('How did you pay?|ගෙවූ ආකාරය')}<select name="method">
      <option value="transfer">{t('Bank transfer|බැංකු හුවමාරුව')}</option>
      <option value="deposit">{t('Bank deposit|බැංකු තැන්පතුව')}</option>
    </select></label>
    <label>{t('Bank reference|බැංකු යොමුව')}<input name="reference" required minLength={payment?1:4} maxLength={payment?255:64} pattern={payment?undefined:"[a-zA-Z0-9][a-zA-Z0-9._\\/\\-]{3,63}"}/></label>
    </>)}
    <label>{t(evidence||credit?'Redacted bank proof (JPG or PNG)|රහස් විස්තර වැසූ බැංකු සාක්ෂිය (JPG හෝ PNG)':'Transfer or deposit slip (JPG or PNG)|බැංකු ගෙවීම් පත්‍රිකාව (JPG හෝ PNG)')}
      <input type="file" accept="image/jpeg,image/png" onChange={select} required/></label>
    <p>{t('Drag over private details to hide them. Leave the date, amount and reference visible. Only you and the assigned reviewer can open the image. The other party sees the payment summary and your message.|රහස් තොරතුරු මත ඇද සඟවන්න. දිනය, මුදල හා යොමුව පෙනෙන්නට තබන්න. පින්තූරය බැලිය හැක්කේ ඔබට හා පත් කළ පරීක්ෂකයාට පමණි. අනෙක් පාර්ශ්වයට සාරාංශය හා පණිවිඩය පෙනේ.')}</p>
    <canvas aria-label={t('Slip preview|පත්‍රිකාව බලන්න')} ref={canvas} hidden={!ready} className="max-w-full touch-none"
      onPointerDown={e=>{anchor.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerCancel={()=>{anchor.current=null;}}
      onPointerUp={e=>{
        if (!anchor.current) {return;}
        const [x,y]=anchor.current,[a,b]=point(e),ctx=canvas.current.getContext('2d');
        ctx.fillStyle='black';ctx.fillRect(x,y,a-x,b-y);anchor.current=null;
      }}/>
    {problem&&<p role="alert">{t('Choose a clear, smaller JPG or PNG.|කුඩා පැහැදිලි JPG හෝ PNG ගොනුවක් තෝරන්න.')}</p>}
    <button type="reset" onClick={()=>{
      serial.current++;anchor.current=null;canvas.current.width=0;setReady(false);setProblem(false);
    }}>{t('Clear photo and details|ඡායාරූපය හා විස්තර මකන්න')}</button>
    <button data-send-slip data-credit={credit?true:undefined} data-unpaid={claim||undefined} className="lk-primary" disabled={!ready}>
      {t(credit?'Confirm this credit and issue a receipt|බැරවීම තහවුරු කර රිසිට්පත දෙන්න':claim?'Report unpaid balance|නොගෙවූ ශේෂය දන්වන්න':
        evidence?'Add evidence|සාක්ෂි එක් කරන්න':'Send payment proof|ගෙවීමේ සාක්ෂි යවන්න')}</button>
  </form>;
}
