import {hasMissingAgreementFields,populateMergeFields} from '../../utils/documentUtils.js';
import {offerReceipt} from './offerContract.js';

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

export function handoverClause(choice,language) {
  if (typeof choice!=='boolean') {return '';}
  if (language==='Sinhala') {
    return choice?'යතුරු භාර දීමට පෙර පළමු මාසයේ කුලිය ලැබිය යුතුය.':
      'පළමු මාසයේ කුලිය එකඟ වූ දිනයට ගෙවිය යුතුය. යතුරු භාර දීමට පෙර එය ගෙවීම අවශ්‍ය නොවේ.';
  }
  if (language==='Tamil') {
    return choice?'சாவியை ஒப்படைக்கும் முன் முதல் மாத வாடகை பெறப்பட வேண்டும்.':
      'முதல் மாத வாடகையை ஒப்புக்கொண்ட தேதியில் செலுத்த வேண்டும். சாவியை ஒப்படைக்கும் முன் செலுத்த வேண்டியதில்லை.';
  }
  return choice?'The first month’s rent must be received before key handover.':
    'The first month’s rent is payable on the agreed rent due date. Payment before key handover is not required.';
}

export function draftContent(template,choice,language) {
  const clause=handoverClause(choice,language);
  if (!clause) {return template;}
  const paragraph='<p>'+clause+'</p>';
  if (/<\/body>/i.test(template)) {return template.replace(/<\/body>/i,paragraph+'$&');}
  return template+(/<[a-z][^>]*>/i.test(template)?paragraph:'\n\n'+clause);
}

// Offer-bound terms are read-only after linking. Use the signing renderer
// before creating the agreement and never infer missing answers.
export async function reviewOfferTemplate(e,o,{content,language}) {
  const offer=offerReceipt(o);
  const preview=await populateMergeFields(draftContent(content,o.firstRentBeforeKeys,language),{
    language,agreement:{startDate:offer.startDate,endDate:offer.endDate},
    property:{name:e.listing_title},unit:{unitnumber:offer.unitLabel},
    rentee:{name:e.seeker_name,email:e.seeker_email},
    terms:{monthlyRent:offer.rent,depositAmount:offer.deposit,additionalTerms:offer.terms,currency:offer.currency}
  });
  return {preview,missing:hasMissingAgreementFields(preview)};
}
