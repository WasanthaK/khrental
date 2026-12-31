// Read-only display shared by the invoice page and private rental exercise.
export function InvoiceAmounts({total,outstanding,period,si=false}){
  return <>
    <div className="rounded-lg border bg-white p-4"><div className="text-xs text-gray-500">{si?'බිල්පතේ මුළු මුදල':'Invoice total'}</div><div className="text-lg font-semibold">{total}</div></div>
    <div className="rounded-lg border bg-white p-4"><div className="text-xs text-gray-500">{si?'ගෙවීමට ඉතිරි මුදල':'Outstanding'}</div><div className="text-lg font-semibold">{outstanding}</div></div>
    <div className="rounded-lg border bg-white p-4"><div className="text-xs text-gray-500">{si?'බිල්පත් කාලය':'Billing period'}</div><div className="text-lg font-semibold">{period || 'N/A'}</div></div>
  </>;
}

export function InvoiceReceipts({receipts,formatCurrency,formatDate,si=false}){
  return <section className="rounded-lg border bg-white p-5">
    <h2 className="text-lg font-semibold mb-4">{si?'ලදුපත්':'Receipts'}</h2>
    {receipts.length > 0 ? (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {receipts.map((receipt) => (
          <div key={receipt.id} className="rounded-md border border-green-200 bg-green-50 p-3 text-sm">
            <div className="font-medium">{si?'ලදුපත':'Receipt'} {receipt.receipt_number}</div>
            <div>{formatCurrency(receipt.amount)} · {formatDate(receipt.issued_at)}</div>
            {receipt.paymentmethod && <div className="mt-1 text-gray-600">Method: {receipt.paymentmethod}</div>}
            {receipt.transactionreference && <div className="mt-1 text-gray-600">Reference: {receipt.transactionreference}</div>}
          </div>
        ))}
      </div>
    ) : <p className="text-sm text-gray-500">{si?'තවම තහවුරු කළ ලදුපත් නැහැ.':'No verified receipts yet.'}</p>}
  </section>;
}
