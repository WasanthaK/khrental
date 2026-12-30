// The issued snapshot is versioned and immutable. Never infer a choice for a legacy offer.
export async function readOfferTerms(q,row) {
  if (!row) {return row;}
  const [issue]=await q(`SELECT TOP (1) snapshot FROM dbo.property_rental_offer_events
    WHERE enquiry_id=@id AND event_type='issue' AND version<=@version ORDER BY version DESC`,
  {id:row.enquiry_id,version:row.version});
  if (issue) {
    const {firstRentBeforeKeys}=JSON.parse(issue.snapshot);
    if (typeof firstRentBeforeKeys==='boolean') {row.firstRentBeforeKeys=firstRentBeforeKeys;}
  }
  return row;
}

export function handoverClause(choice) {
  if (typeof choice!=='boolean') {return '';}
  return choice?'The first month’s rent must be received before key handover.':
    'The first month’s rent is payable on the agreed rent due date. Payment before key handover is not required.';
}

export function draftContent(template,choice) {
  const clause=handoverClause(choice);
  if (!clause) {return template;}
  const paragraph='<p>'+clause+'</p>';
  if (/<\/body>/i.test(template)) {return template.replace(/<\/body>/i,paragraph+'$&');}
  return template+( /<[a-z][^>]*>/i.test(template)?paragraph:'\n\n'+clause);
}
