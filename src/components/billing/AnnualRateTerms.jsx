import React from 'react';
import {formatPrice} from '../admin/OwnerFeeExample';

export default function AnnualRateTerms({rate,showTotal=false}){
  if(!rate){return <p>Annual pricing is temporarily unavailable. Check again before choosing how to pay.</p>;}
  const currency=rate.market==='LK'?'LKR':'BND';
  const money=minor=>formatPrice(minor,currency);
  return <div className="space-y-1">
    <p><strong>{money(rate.baseMinor)} per dwelling per year</strong></p>
    <p>{rate.rateBps?
      'Add '+(rate.rateBps/100)+'% of the portion of each dwelling’s agreed monthly rent above '+money(rate.thresholdMinor)+', multiplied by 12. Vacant dwellings pay the base fee.':
      'The annual base covers the full fee. There is no rent-based surcharge.'}</p>
    {showTotal&&(Number.isSafeInteger(rate.totalMinor)?<>
      <p className="pt-2"><strong>Estimated annual fee for this workspace · {money(rate.totalMinor)}</strong></p>
      <p>Annual base {money(rate.baseTotalMinor)} + rent-based fee {money(rate.surchargeMinor)}</p>
    </>:<p>{rate.message}</p>)}
  </div>;
}
