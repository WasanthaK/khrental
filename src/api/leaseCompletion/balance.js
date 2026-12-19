// Booking entries belong to the case. Preserve their original version and
// payment reference even if an inventory change creates a new lease version.
export function minor(value) {
  const [whole,part='']=value.split('.');
  return Number(whole)*100+Number(part.padEnd(2,'0'));
}

export function sameAmounts(a,b) {
  return minor(a.rent)===minor(b.rent) && minor(a.deposit)===minor(b.deposit) &&
    (a.advanceMinor || 0)===(b.advanceMinor || 0);
}

export function balance(c,v) {
  const doc=v.document;
  const rent=minor(doc.rent),security=minor(doc.deposit),declared=doc.advanceMinor || 0;
  const entries=c.charges.filter(x=>x.kind==='booking' && !x.reversed);
  const credit=entries.reduce((sum,x)=>sum+x.amount,0);
  const changed=entries.some(x=>{
    const source=c.versions.find(item=>item.number===(x.checkedVersion || x.version));
    return !source || !sameAmounts(source.document,doc);
  });
  const pending=Math.max(0,declared-credit);
  const reconcile=changed || credit>rent || (declared>0 && credit>declared);
  // A proposal affects only the estimate. Never deduct it a second time
  // after a matching payment is recorded, or apply it to the deposit.
  return {currency:'LKR',rent,security,credit,pending,reconcile,
    due:credit>rent?null:rent+security-credit,
    estimate:rent+security-Math.max(declared,Math.min(rent,credit))};
}
