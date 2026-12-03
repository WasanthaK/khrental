// Round the rent adjustment once per dwelling, half up to the nearest minor unit.
export function dwellingRenewalFeeMinor(rules, rentMinor) {
  const excess = BigInt(Math.max(0, rentMinor - rules.includedRentMinor));
  const adjustment = (excess * BigInt(rules.excessRateBasisPoints) + 5000n) / 10000n;
  return rules.baseFeeMinor + Number(adjustment);
}
