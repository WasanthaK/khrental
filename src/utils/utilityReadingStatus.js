/** Older readings store a review decision in billing_data before updating the base status. */
export const utilityReadingStatus = (reading) => {
  if (!reading) {return 'unknown';}
  let details = reading.billing_data;
  if (typeof details === 'string' && details.trim()) {
    try { details = JSON.parse(details); }
    catch { return 'unknown'; }
  }
  const effective = details?.effective_status;
  const billing = reading.billing_status;
  if (reading.invoice_id || billing === 'invoiced' || reading.status === 'billed') {return 'invoiced';}
  if (billing === 'rejected' || reading.status === 'rejected') {return 'rejected';}
  if (effective && effective !== 'pending') {return effective;}
  if (reading.status === 'approved') {return 'approved';}
  if (billing && billing !== 'pending') {return billing;}
  return reading.status || 'unknown';
};
