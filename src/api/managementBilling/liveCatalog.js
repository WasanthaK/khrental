// LK v2 is the approved Quixo pricing version. It is not a Stripe price ID.
export const pricingVersion = '1c9d8644-091e-4a9d-8392-fd430dcac691';
export const baseMinor = 150000;

export function matchesBasePrice(price, productId) {
  return price?.object === 'price' && price.livemode === true && price.active === true &&
    price.product === productId && price.currency === 'lkr' && price.unit_amount === baseMinor &&
    price.type === 'recurring' && price.billing_scheme === 'per_unit' && !price.transform_quantity &&
    price.recurring?.interval === 'month' && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' && !price.recurring.trial_period_days &&
    price.metadata?.market === 'LK' && price.metadata.pricing_version === pricingVersion;
}
