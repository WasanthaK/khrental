// Default currency for the property country list, from ICU 78.3 / CLDR 48
// (ucurr_forLocale, und_CC). Only used while drafting a new or editable contract.
const byCountry = Object.freeze({
  AD: 'EUR', AE: 'AED', AF: 'AFN', AG: 'XCD', AI: 'XCD', AL: 'ALL', AM: 'AMD', AO: 'AOA',
  AR: 'ARS', AS: 'USD', AT: 'EUR', AU: 'AUD', AW: 'AWG', AX: 'EUR', AZ: 'AZN', BA: 'BAM',
  BB: 'BBD', BD: 'BDT', BE: 'EUR', BF: 'XOF', BG: 'EUR', BH: 'BHD', BI: 'BIF', BJ: 'XOF',
  BL: 'EUR', BM: 'BMD', BN: 'BND', BO: 'BOB', BQ: 'USD', BR: 'BRL', BS: 'BSD', BT: 'BTN',
  BV: 'NOK', BW: 'BWP', BY: 'BYN', BZ: 'BZD', CA: 'CAD', CC: 'AUD', CD: 'CDF', CF: 'XAF',
  CG: 'XAF', CH: 'CHF', CI: 'XOF', CK: 'NZD', CL: 'CLP', CM: 'XAF', CN: 'CNY', CO: 'COP',
  CR: 'CRC', CU: 'CUP', CV: 'CVE', CW: 'XCG', CX: 'AUD', CY: 'EUR', CZ: 'CZK', DE: 'EUR',
  DJ: 'DJF', DK: 'DKK', DM: 'XCD', DO: 'DOP', DZ: 'DZD', EC: 'USD', EE: 'EUR', EG: 'EGP',
  EH: 'MAD', ER: 'ERN', ES: 'EUR', ET: 'ETB', FI: 'EUR', FJ: 'FJD', FK: 'FKP', FM: 'USD',
  FO: 'DKK', FR: 'EUR', GA: 'XAF', GB: 'GBP', GD: 'XCD', GE: 'GEL', GF: 'EUR', GG: 'GBP',
  GH: 'GHS', GI: 'GIP', GL: 'DKK', GM: 'GMD', GN: 'GNF', GP: 'EUR', GQ: 'XAF', GR: 'EUR',
  GS: 'GBP', GT: 'GTQ', GU: 'USD', GW: 'XOF', GY: 'GYD', HK: 'HKD', HM: 'AUD', HN: 'HNL',
  HR: 'EUR', HT: 'HTG', HU: 'HUF', ID: 'IDR', IE: 'EUR', IL: 'ILS', IM: 'GBP', IN: 'INR',
  IO: 'USD', IQ: 'IQD', IR: 'IRR', IS: 'ISK', IT: 'EUR', JE: 'GBP', JM: 'JMD', JO: 'JOD',
  JP: 'JPY', KE: 'KES', KG: 'KGS', KH: 'KHR', KI: 'AUD', KM: 'KMF', KN: 'XCD', KP: 'KPW',
  KR: 'KRW', KW: 'KWD', KY: 'KYD', KZ: 'KZT', LA: 'LAK', LB: 'LBP', LC: 'XCD', LI: 'CHF',
  LK: 'LKR', LR: 'LRD', LS: 'ZAR', LT: 'EUR', LU: 'EUR', LV: 'EUR', LY: 'LYD', MA: 'MAD',
  MC: 'EUR', MD: 'MDL', ME: 'EUR', MF: 'EUR', MG: 'MGA', MH: 'USD', MK: 'MKD', ML: 'XOF',
  MM: 'MMK', MN: 'MNT', MO: 'MOP', MP: 'USD', MQ: 'EUR', MR: 'MRU', MS: 'XCD', MT: 'EUR',
  MU: 'MUR', MV: 'MVR', MW: 'MWK', MX: 'MXN', MY: 'MYR', MZ: 'MZN', NA: 'NAD', NC: 'XPF',
  NE: 'XOF', NF: 'AUD', NG: 'NGN', NI: 'NIO', NL: 'EUR', NO: 'NOK', NP: 'NPR', NR: 'AUD',
  NU: 'NZD', NZ: 'NZD', OM: 'OMR', PA: 'PAB', PE: 'PEN', PF: 'XPF', PG: 'PGK', PH: 'PHP',
  PK: 'PKR', PL: 'PLN', PM: 'EUR', PN: 'NZD', PR: 'USD', PS: 'ILS', PT: 'EUR', PW: 'USD',
  PY: 'PYG', QA: 'QAR', RE: 'EUR', RO: 'RON', RS: 'RSD', RU: 'RUB', RW: 'RWF', SA: 'SAR',
  SB: 'SBD', SC: 'SCR', SD: 'SDG', SE: 'SEK', SG: 'SGD', SH: 'SHP', SI: 'EUR', SJ: 'NOK',
  SK: 'EUR', SL: 'SLE', SM: 'EUR', SN: 'XOF', SO: 'SOS', SR: 'SRD', SS: 'SSP', ST: 'STN',
  SV: 'USD', SX: 'XCG', SY: 'SYP', SZ: 'SZL', TC: 'USD', TD: 'XAF', TF: 'EUR', TG: 'XOF',
  TH: 'THB', TJ: 'TJS', TK: 'NZD', TL: 'USD', TM: 'TMT', TN: 'TND', TO: 'TOP', TR: 'TRY',
  TT: 'TTD', TV: 'AUD', TW: 'TWD', TZ: 'TZS', UA: 'UAH', UG: 'UGX', UM: 'USD', US: 'USD',
  UY: 'UYU', UZ: 'UZS', VA: 'EUR', VC: 'XCD', VE: 'VES', VG: 'USD', VI: 'USD', VN: 'VND',
  VU: 'VUV', WF: 'XPF', WS: 'WST', YE: 'YER', YT: 'EUR', ZA: 'ZAR', ZM: 'ZMW', ZW: 'ZWG'
});

export const contractCurrencies = [...new Set([
  ...Object.values(byCountry), ...(Intl.supportedValuesOf?.('currency') || [])
])].sort();

export function propertyCurrency(property) {
  const country = String(property?.country_code || property?.countryCode || '').trim().toUpperCase();
  return Object.hasOwn(byCountry, country) ? byCountry[country] : null;
}

export function draftCurrency(terms, property) {
  const explicit = String(terms?.currency ?? '').trim().toUpperCase();
  if (explicit) {return contractCurrencies.includes(explicit) ? explicit : null;}
  return terms?.rentalOfferEnquiry ? null : propertyCurrency(property);
}

export const currencyDecimals = code => code
  ? new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits
  : 2;

const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const indianScales = [[1e7, 'crore'], [1e5, 'lakh'], [1000, 'thousand'], [100, 'hundred']];
const standardScales = [[1e15, 'quadrillion'], [1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1000, 'thousand'], [100, 'hundred']];

function numberWords(value, scales) {
  if (value < 20) {return small[value];}
  for (const [scale, name] of scales) {
    if (value >= scale) {
      const rest = value % scale;
      return numberWords(Math.floor(value / scale), scales) + ' ' + name + (rest ? ' ' + numberWords(rest, scales) : '');
    }
  }
  return tens[Math.floor(value / 10)] + (value % 10 ? '-' + small[value % 10] : '');
}

const subunits = {
  INR: ['paisa', 'paise'], GBP: ['penny', 'pence'], MYR: ['sen', 'sen'],
  AED: ['fils', 'fils'], KWD: ['fils', 'fils'], BHD: ['fils', 'fils'],
  OMR: ['baisa', 'baisa'], SAR: ['halala', 'halalas']
};
const cents = new Set(['LKR', 'BND', 'USD', 'SGD', 'EUR', 'AUD', 'NZD', 'CAD', 'HKD', 'ZAR']);

// Use the same decimal digits for the figure and its English wording. Never
// convert denominations or round a contractual amount to make it fit.
export function agreementAmount(value, currency) {
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim());
  if (!parts || !Number.isSafeInteger(Number(parts[1]))) {return null;}
  const places = currencyDecimals(currency);
  const decimal = parts[2] || '';
  if (/[1-9]/.test(decimal.slice(places))) {return null;}
  const fraction = decimal.slice(0, places).padEnd(places, '0');
  const whole = Number(parts[1]);
  const units = Number(fraction);
  const figure = whole.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US') + (places ? '.' + fraction : '');
  if (!currency) {return { figure };}
  const major = new Intl.NumberFormat('en', {
    style: 'currency', currency, currencyDisplay: 'name', minimumFractionDigits: 0
  }).formatToParts(whole).find(part => part.type === 'currency')?.value || currency;
  const scales = currency === 'INR' ? indianScales : standardScales;
  // CLDR's Tongan paʻanga uses a modifier letter absent from the standard
  // document fonts. Use a printable apostrophe in the generated name only.
  let words = numberWords(whole, scales) + ' ' + major.replaceAll('\u02bb', '‘');
  if (units) {
    const names = cents.has(currency) ? ['cent', 'cents'] : subunits[currency];
    words += ' and ' + (names ? numberWords(units, scales) + ' ' + names[units === 1 ? 0 : 1] : fraction + '/' + 10 ** places);
  }
  return { figure, amount: currency + ' ' + figure, words: words[0].toUpperCase() + words.slice(1) };
}
