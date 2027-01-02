// All money in this view comes from the invoice ledger. The move-in snapshot
// is historical context, never another payment towards the invoice.
const cents=value=>Math.round(Number(value)*100);
const days=value=>value?.slice(0,10)||'';
const issued=new Set(['paid','pending','overdue','verification_pending','rejected']);
const priority=['check','review','correct','overdue','draft','due','settled'];

export function rentStatement(rows,today) {
  let credited=0,open=0,receipts=0;
  const items=rows.map(row=>{
    const due=days(row.due),paid=cents(row.paid),balance=cents(row.total)-paid;
    const draft=row.status==='draft';
    let task;
    if((!draft&&!issued.has(row.status))||balance<0||(row.status==='paid'&&balance!==0)){task='check';}
    else if(draft){task='draft';}
    else if(row.awaiting||row.status==='verification_pending'){task='review';}
    else if(!balance){task='settled';}
    else if(row.correction||row.status==='rejected'){task='correct';}
    else {task=due&&due<today?'overdue':'due';}
    if(task!=='check'){
      credited+=paid;
      if(!draft){open+=balance;}
    }
    receipts+=row.receipts;
    return {...row,task,balance:balance/100,due};
  }).sort((a,b)=>priority.indexOf(a.task)-priority.indexOf(b.task)||a.due.localeCompare(b.due));
  return {items,credited:credited/100,open:open/100,receipts,check:items.some(r=>r.task==='check')};
}

const headings={
  en:['Home','Month','Type','Total (LKR)','Verified (LKR)','Balance (LKR)','Due date','Receipts','Awaiting review'],
  si:['නිවස','මාසය','වර්ගය','එකතුව (රු.)','තහවුරු කළ මුදල (රු.)','ශේෂය (රු.)','ගෙවිය යුතු දිනය','රිසිට්පත්','පරීක්ෂා කිරීමට']
};
const quote=value=>'"'+String(value).replaceAll('"','""')+'"';

export function statementCsv(title,items,si){
  // Never export private proof, identifiers or arbitrary spreadsheet expressions.
  const label=(si?'නිවස · ':'Home · ')+title.replace(/[\r\n\t]/g,' ');
  const table=[headings[si?'si':'en']];
  for(const row of items){
    const type=row.task==='draft'?(si?'කෙටුම්පත':'Draft'):
      row.task==='check'?(si?'පරීක්ෂා කරන්න':'Check'):(si?'ඉන්වොයිසිය':'Invoice');
    table.push([label,/^\d{4}-\d{2}$/.test(row.period)?row.period:'',type,
      ...[row.total,row.paid,row.balance].map(n=>Number(n).toFixed(2)),
      /^\d{4}-\d{2}-\d{2}$/.test(row.due)?row.due:'',Number(row.receipts),Number(row.awaiting||0)]);
  }
  return '\uFEFF'+table.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
}

export function nextDraftMonth(first,rows){
  const periods=new Set(rows.map(row=>row.period));
  let next=first;
  while(periods.has(next)){
    const [year,month]=next.split('-').map(Number);
    next=new Date(Date.UTC(year,month,1)).toISOString().slice(0,7);
  }
  return next;
}
