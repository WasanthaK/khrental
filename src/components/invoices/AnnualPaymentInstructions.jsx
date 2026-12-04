import React from 'react';

export default function AnnualPaymentInstructions({invoice}) {
  const destination = invoice.paymentInstructions;
  if (invoice.receivedMinor >= invoice.totalMinor) {return null;}
  if (!destination) {
    return <p className="rounded-lg bg-slate-50 p-3 text-sm">This invoice has no saved bank or QR instructions. Contact <a className="font-semibold underline" href={'mailto:support@quixo.online?subject='+encodeURIComponent('Annual payment instructions for '+invoice.invoiceRef)}>billing support</a> with the invoice reference.</p>;
  }
  return <section className="space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-4">
    <h3 className="font-semibold">How to pay this annual invoice</h3>
    <dl className="space-y-2">
      <div><dt className="text-sm text-slate-700">Payee</dt><dd className="break-words font-semibold">{destination.payee}</dd></div>
      {destination.accountNumber&&<><div><dt className="text-sm text-slate-700">Bank</dt><dd>{destination.bankName}</dd></div>
        <div><dt className="text-sm text-slate-700">Account number</dt><dd className="break-all font-mono">{destination.accountNumber}</dd></div></>}
      <div><dt className="text-sm text-slate-700">Use this transfer reference</dt><dd className="break-all font-semibold">{invoice.invoiceRef}</dd></div>
    </dl>
    {destination.qrImage&&<figure><img src={destination.qrImage} alt={'Payment QR for '+destination.payee} className="h-auto max-h-64 max-w-full rounded-lg bg-white object-contain"/>
      <a href={destination.qrImage} download="annual-payment-qr.png" className="inline-block py-2 font-semibold underline">Save payment QR</a>
      <figcaption className="mt-2 text-sm">Check the payee, balance due and invoice reference in your banking app.</figcaption></figure>}
  </section>;
}
