// Calendar dates for private practice only. The SQL clock supplies each instant.
// Keep the same Colombo offset as the trial preview, independent of browser locale.
export const practiceDate=at=>new Date(at+19800000).toISOString().slice(0,10);

// These words form part of the approved draft ID. Keep the original spelling,
// including for old agreements without a recorded preparation time.
const en='January February March April May June July August September October November December'.split(' ');
const si='ජනවාරි පෙබරවාරි මාර්තු අප්‍රේල් මැයි ජූනි ජූලි අගෝස්තු සැප්තැම්බර් ඔක්තෝබර් නොවැම්බර් දෙසැම්බර්'.split(' ');

export function practiceTerm(preparedAt) {
  const anchor=preparedAt==null?'2027-01-01':practiceDate(preparedAt);
  const [year,month]=anchor.split('-').map(Number);
  const start=new Date(Date.UTC(year,month,1));
  const end=new Date(Date.UTC(year+1,month,0));
  const first=start.getUTCMonth(),last=end.getUTCMonth();
  const from=start.getUTCFullYear(),until=end.getUTCFullYear(),day=end.getUTCDate();
  return {
    start:start.toISOString().slice(0,10),
    month:{en:en[first]+' '+from,si:from+' '+si[first]},
    en:'1 '+en[first]+' '+from+' to '+day+' '+en[last]+' '+until,
    si:from+' '+si[first]+' 1 සිට '+until+' '+si[last]+' '+day
  };
}
