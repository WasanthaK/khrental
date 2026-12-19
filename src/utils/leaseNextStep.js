export const referral={
  'country-review':'Local review is needed before you continue.',
  'registered-title':'Ask a professional to check the registered title.',
  'unknown-title':'Confirm the type of title with a professional.',
  'district-review':'Confirm which office can handle this property.',
  'signer-review':'Check the arrangements for signing from abroad.',
  'premises-review':'Ask about a lease for this type of property.',
  'language-review':'The wording needs a language review.',
  'amount-review':'Check the rent and deposit against the wording.',
  'rule-review':'A professional needs to check the current requirements.'
};

// Only use the participant's own review and the shared milestones. A pause
// on the other side must never identify the requester or their adviser.
export function nextStep(r) {
  const other=r.viewer==='owner'?'renter':'owner';
  const yours=(task,message)=>({title:'Your turn',message,actor:r.viewer,task});
  const wait=(who,message,actor='neutral',office=null)=>({title:'Waiting for '+who,message,actor,office});
  const office=(role,name,message)=>wait(name,message,'neutral',role);
  const task=name=>r.required.find(t=>t.name===name)?.status;
  if (r.active) {return {title:'Complete',message:'Move-in checks are complete. Open your copy below.',actor:r.viewer};}
  if (r.paused) {return {title:'Lease paused',message:'No action is needed now. You can still read the lease and check for updates.',actor:'neutral'};}
  if (r.referral) {return {title:'Professional review needed',message:referral[r.referral],actor:'neutral'};}
  if (r.next==='Professional correction required') {return office('notary','the notary','A correction needs review before this lease can continue.');}
  if (r.advice==='requested') {
    const review=r.privateReview;
    if (r.notes?.length) {return yours('note','Read your private note and decide whether to finish the review.');}
    if (!review || ['conflict','declined','expired','suspended'].includes(review.status)) {
      return r.lawyers?.length ? yours('choose-lawyer','Choose a lawyer for a conflict check. Your lease stays private.') :
        {title:'Review paused',message:'No lawyer is available yet. Check again later or withdraw your request.',actor:'neutral'};
    }
    if (review.status==='quoted' && review.quoteExpired) {
      return office('lawyer','your lawyer','The quote expired. A new quote is needed.');
    }
    if (review.status==='quoted' && review.quote && !review.quote.accepted.includes(review.quote.terms.client)) {
      return yours('quote','Check the fee and decide whether to accept. Your lease stays private.');
    }
    if (review.status==='engaged') {
      return review.grant ? office('lawyer','your lawyer','Your lawyer has access to this version. You can stop sharing below.') :
        yours('release','Decide whether to share this version with your lawyer.');
    }
    return office('lawyer','your lawyer',review.status==='screening'?'The conflict check is in progress.':'Your lawyer needs to confirm the quote.');
  }
  if (r.next==='Review in progress') {
    return {title:'Review in progress',message:'Signing is paused. No action is needed from you right now.',actor:'neutral'};
  }
  if (r.costs?.hold) {return office('finance','the finance team','A payment needs checking. Do not pay again.');}
  if (r.costs?.pending || r.costs?.reconcile) {
    return office('finance','the finance team','The advance needs confirmation before approval. Do not pay again.');
  }
  if (!r.approved) {
    const context=r.otherApproved?'The '+other+' approved this version. ':r.previous?'The lease has changed. ':'';
    return yours('review',context+(r.advice==='undecided'?'Read the lease and decide if you want a lawyer.':'Check the wording and attachments, then approve if you agree.'));
  }
  if (!r.bothApproved) {
    return wait('the '+other,'You approved version '+r.version+'. The '+other+' still needs to review it.',other);
  }
  if (r.signingReview) {
    return office(r.signingReview,r.signingReview==='notary'?'the notary':'the property team',
      'The signing appointment needs review. Recorded signatures are kept. Wait for new instructions.');
  }
  if (r.appointment && !r.atMeeting) {
    return {title:'Owner and renter',task:'attend',message:'Attend the appointment together with the original documents.',actor:'neutral'};
  }
  if (r.locked && r.signing==='both') {
    const filing=task('filing');
    if (filing==='registered') {return office('operations','the property team','Filing is complete. The team must confirm the move-in checks.');}
    if (filing==='submitted') {return wait('the registry','The notary submitted the lease and will record the result.');}
    if (filing==='rejected') {return office('notary','the notary','The filing was returned. The notary needs to correct and resubmit it.');}
    return office('notary','the notary',task('notary')==='attested'?'The notary needs to complete the filing.':'Both signatures are recorded. The notary must confirm the signed copy.');
  }
  if (r.signing==='signed') {return wait('the '+other,'Your signature is recorded. The '+other+' still needs to sign with the notary.',other);}
  if (r.signing==='attended') {return yours('sign','Sign with the notary at the appointment.');}
  if (r.reschedule || task('notary')==='reschedule' || task('notary')==='booked') {return office('operations','the property team','The appointment needs to be rescheduled.');}
  if (r.notaryChoice==='different') {return yours('match-notary','You chose different notaries. Agree on one together and update your choice.');}
  if (r.notaryChoice==='waiting') {return wait('the '+other,'Both people approved. The '+other+' needs to choose a notary.',other);}
  if (r.notaryChoice==='agreed') {return office('operations','the property team','You chose the same notary. The team must confirm the assignment.');}
  if (r.notaryChoice!=='assigned') {
    return r.notaries?.length ? yours('choose-notary','Both people approved. Choose a notary for this version.') :
      office('operations','the property team','Both people approved. The team needs to confirm an available notary.');
  }
  if (task('authority')!=='verified') {return office('notary','the notary','The notary needs to check the owner’s authority.');}
  if (task('duty')==='pending') {return office('finance','the finance team','The team needs to assess stamp duty.');}
  if (task('duty')==='awaiting-proof') {
    if (r.dutyProofReceived) {return office('notary','the notary','The duty evidence is ready for the notary to check.');}
    const payer=r.costs?.duty?.payer;
    if (payer===r.viewer) {return yours('duty','Confirm the practice duty evidence with the finance team. No payment is taken here.');}
    if (payer===other) {return wait('the '+other,'The '+other+' needs to confirm the duty evidence with the finance team.',other);}
  }
  return office('notary','the notary',['verified','exempt'].includes(task('duty'))?
    'The notary needs to arrange the appointment.':'The notary needs to verify the stamp duty details.');
}
