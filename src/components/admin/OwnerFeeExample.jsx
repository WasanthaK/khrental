import React, {useId, useState} from 'react';
import {CalculatorIcon} from '@heroicons/react/24/outline';
import {dwellingRenewalFeeMinor} from '../../utils/managementDwellingFee';

export function formatPrice(minor, currency) {
  const amount = (minor / 100).toLocaleString('en-GB', {
    minimumFractionDigits:minor % 100 ? 2 : 0, maximumFractionDigits:2
  });
  return currency + ' ' + amount;
}

export function hasRentAdjustment(rules) {
  return rules.excessPolicy === 'agreed_rent_excess' &&
    rules.billingCurrency === rules.rentCurrency &&
    Number.isSafeInteger(rules.includedRentMinor) && Number.isSafeInteger(rules.excessRateBasisPoints);
}

export default function OwnerFeeExample({rules}) {
  const [rent, setRent] = useState('50,000');
  const id = useId();
  const variable = hasRentAdjustment(rules);
  const digits = rent.replaceAll(',','');
  const validRent = /^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(rent) && Number(digits) <= 1000000000;
  const [whole, fraction = ''] = digits.split('.');
  const rentMinor = validRent ? Number(whole) * 100 + Number(fraction.padEnd(2,'0')) : null;
  const knownTotal = rules.excessPolicy === 'none' || (variable && validRent);
  const total = variable && validRent ? dwellingRenewalFeeMinor(rules,rentMinor) : rules.baseFeeMinor;
  const price = amount => formatPrice(amount,rules.billingCurrency);
  return <section className="pricing-example" aria-labelledby={id + '-title'}>
    <div className="pricing-example-title"><CalculatorIcon aria-hidden="true"/><h3 id={id + '-title'}>Try an owner’s bill</h3></div>
    {variable && <div className="pricing-rent-input">
      <label htmlFor={id}>Agreed monthly rent for one dwelling</label>
      <div><span>{rules.rentCurrency}</span><input id={id} type="text" inputMode="decimal" value={rent}
        maxLength={16} aria-invalid={!validRent} aria-describedby={validRent ? undefined : id + '-error'}
        onChange={e=>setRent(e.target.value)}/></div>
      {!validRent && <p id={id + '-error'}>Enter 0 for a vacant dwelling, or a rent up to 1 billion with up to two decimals.</p>}
    </div>}
    <dl aria-live="polite" aria-atomic="true" className="pricing-receipt">
      <div><dt>First payment</dt><dd>{price(rules.baseFeeMinor)}</dd></div>
      {variable && <div>
        <dt>Additional management fee
          <span className="pricing-fee-basis">{rules.excessRateBasisPoints / 100}% of the portion of monthly rent above {formatPrice(rules.includedRentMinor, rules.rentCurrency)}</span>
        </dt>
        <dd>{validRent ? '+ ' + price(total-rules.baseFeeMinor) : '—'}</dd>
      </div>}
      <div className="pricing-total"><dt>Monthly renewal</dt><dd>{knownTotal ? price(total) : '—'}</dd></div>
    </dl>
    <p className="pricing-footnote">{rules.excessPolicy === 'pending' ? 'The renewal adjustment is awaiting a decision.' : 'Example for one dwelling, before tax.'}</p>
  </section>;
}
