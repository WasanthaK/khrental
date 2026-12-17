import { agreementCalendarDate, agreementLocale, translatedAmount } from './agreementLanguage.js';
import { agreementAmount, draftCurrency } from './agreementCurrency.js';
import { ordinalDay } from './documentFormatting.js';

/**
 * Helper function to safely display template variables in JSX
 * Prevents "Uncaught ReferenceError: variable is not defined"
 *
 * @param {string} field - The field name to display inside curly braces
 * @returns {string} - The field wrapped in double curly braces as a string
 *
 * @example
 * // Usage in JSX:
 * <div>Use the template field {templateField('unitNumber')}</div>
 * // Renders as: Use the template field {{unitNumber}}
 */
export const templateField = (field) => {
  return `{{${field}}}`;
};

/**
 * Format a date value for display
 * @param {string|Date} date - Date to format
 * @returns {string} - Formatted date string
 */
export const formatDate = (date, locale = 'en-US') => {
  if (!date) { return ''; }

  try {
    const calendarDate = typeof date === 'string' && date.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/);
    const dateObj = new Date(calendarDate ? calendarDate[1] + 'T00:00:00Z' : date);

    // Check for invalid date
    if (isNaN(dateObj.getTime())) {
      console.warn(`formatDate: Invalid date value: "${date}"`);
      return date;
    }

    return agreementCalendarDate(dateObj, locale, Boolean(calendarDate)) || dateObj.toLocaleDateString(locale, {
      ...(calendarDate ? { timeZone: 'UTC' } : {}),
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  } catch (error) {
    console.error('Error formatting date:', error, { date });
    return date;
  }
};

/**
 * Format a phone number for display
 * @param {string} phone - Phone number to format
 * @returns {string} - Formatted phone number
 */
export const formatPhone = (phone) => {
  if (!phone) { return ''; }

  try {
    // Clean input of non-digit characters
    const cleaned = ('' + phone).replace(/\D/g, '');

    // Check if it's a standard 10-digit US phone number
    const match = cleaned.match(/^(\d{3})(\d{3})(\d{4})$/);

    if (match) {
      return `(${match[1]}) ${match[2]}-${match[3]}`;
    }

    // Handle other formats
    if (cleaned.length === 11 && cleaned.startsWith('1')) {
      // Format as 1-XXX-XXX-XXXX for 11 digits starting with 1
      return `1-${cleaned.slice(1, 4)}-${cleaned.slice(4, 7)}-${cleaned.slice(7)}`;
    } else if (cleaned.length >= 7) {
      // Generic format for other lengths
      return cleaned.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3');
    }

    return phone; // Return original if not standard format
  } catch (error) {
    console.error('Error formatting phone number:', error, { phone });
    return phone;
  }
};

/**
 * Format an address for display
 * @param {string} address - Address to format
 * @returns {string} - Formatted address with HTML line breaks
 */
export const formatAddress = (address) => {
  if (!address) { return ''; }

  try {
    // Replace commas followed by whitespace with comma + <br>
    return address.replace(/,\s*/g, ',<br>');
  } catch (error) {
    console.error('Error formatting address:', error, { address });
    return address;
  }
};

/**
 * Format amenities list for display
 * @param {Array|string} amenities - Array or string of amenities
 * @returns {string} - Formatted amenities HTML
 */
export const formatAmenities = (amenities) => {
  if (!amenities) { return ''; }

  try {
    let amenitiesList = amenities;

    // Parse if it's a JSON string
    if (typeof amenities === 'string') {
      if (amenities.trim().startsWith('[')) {
        try {
          amenitiesList = JSON.parse(amenities);
        } catch (e) {
          console.warn('Error parsing amenities JSON string:', e, { amenities });
          return escapeText(amenities);
        }
      } else {
        // Simple string, return as is or split by commas
        return amenities.includes(',') 
          ? '<ul>' + amenities.split(',').map(a => `<li>${escapeText(a.trim())}</li>`).join('') + '</ul>'
          : escapeText(amenities);
      }
    }

    // Format as a list if it's an array
    if (Array.isArray(amenitiesList)) {
      if (amenitiesList.length === 0) { return ''; }

      // Filter out empty items and format as HTML list
      const filteredList = amenitiesList
        .filter(amenity => amenity && String(amenity).trim())
        .map(amenity => `<li>${escapeText(amenity)}</li>`);

      if (filteredList.length === 0) { return ''; }

      return '<ul>' + filteredList.join('') + '</ul>';
    }

    // Handle objects or other unexpected types
    if (typeof amenitiesList === 'object') {
      return escapeText(JSON.stringify(amenitiesList));
    }

    return escapeText(amenities); // Convert to string as fallback
  } catch (error) {
    console.error('Error formatting amenities:', error, { amenities });
    return escapeText(amenities);
  }
};

// First define a helper function to normalize addresses at the top of the file
/**
 * Normalize an address by removing extra newlines and standardizing formatting
 * @param {string} address - The address to normalize
 * @returns {string} - Normalized address
 */
function normalizeAddress(address) {
  if (!address) { return ''; }

  // Replace multiple newlines with a comma and space
  // Also replace single newlines with comma and space
  return String(address)
    .replace(/\r?\n+/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const EVIA_SIGNATURE_ANCHORS = Object.freeze({
  landlord: 'For Landlord:',
  tenant: 'For Tenant:'
});

const inputPattern = /\{\{input:([\p{L}\p{N}](?:[\p{L}\p{N}\p{M}\u200C ()/,.?'’-]|\u200D){0,179})\}\}/gu;

export const agreementInputLabels = content => [
  ...new Set(Array.from(String(content || '').matchAll(inputPattern), match => match[1].trim()))
];

export const hasMissingAgreementFields = html => /<mark\s+data-agreement-missing=/i.test(String(html || ''));

const escapeText = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const missing = label => '<mark data-agreement-missing="true">[Enter ' + escapeText(label) + ']</mark>';

function rentalPeriod(start, end, locale) {
  if (!start || !end) {return null;}
  const from = new Date(start);
  const to = new Date(end);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {return null;}
  if (locale) {return formatDate(start, locale) + ' – ' + formatDate(end, locale);}
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  const exactMonths = months > 0 && from.getUTCDate() === to.getUTCDate();
  // For partial months, retain the exact dates without rounding the term.
  const prefix = exactMonths ? months + (months === 1 ? ' month, from ' : ' months, from ') : 'From ';
  return prefix + formatDate(start) + ' through ' + formatDate(end);
}

// Merge once so dollar signs, braces or markup in an entered value cannot
// modify the template, trigger another substitution or introduce a new field.
export const populateMergeFields = async (templateContent, data) => {
  if (!templateContent || !data) {return templateContent || '';}
  const agreement = data.agreement || {};
  const property = data.property || {};
  const rentee = data.rentee || {};
  const unit = data.unit || {};
  const terms = data.terms || {};
  const editable = !agreement.status || ['draft', 'review'].includes(agreement.status);
  const currency = draftCurrency(terms, editable ? property : null);
  const rent = agreementAmount(terms.monthlyRent, currency);
  const deposit = agreementAmount(terms.depositAmount, currency);
  const propertyAddress = normalizeAddress(property.address);
  const tenantAddress = normalizeAddress(rentee.permanent_address);
  const address = value => formatAddress(escapeText(value));
  const locale = agreementLocale(data.language) || undefined;
  const unitLabel = locale === 'si-LK' ? 'ඒකකය' : locale === 'ta-LK' ? 'அலகு' : 'Unit';
  const due = ordinalDay(terms.paymentDueDay);
  const fields = {
    startDate: formatDate(agreement.startDate, locale),
    endDate: formatDate(agreement.endDate, locale),
    currentDate: formatDate(agreement.currentDate || new Date(), locale),
    agreementId: agreement.agreementId || 'New Agreement',
    rentalPeriod: rentalPeriod(agreement.startDate, agreement.endDate, locale),
    premises: [property.name, unit.unitnumber && unitLabel + ' ' + unit.unitnumber, propertyAddress].filter(Boolean).join(', '),
    propertyName: property.name,
    propertyAddress,
    propertyType: property.propertytype,
    propertySquareFeet: property.squarefeet,
    propertyYearBuilt: property.yearbuilt,
    propertyAmenities: property.amenities,
    propertyBankName: property.bank_name,
    propertyBankBranch: property.bank_branch,
    propertyBankAccount: property.bank_account_number,
    renteeName: rentee.name,
    renteeEmail: rentee.email,
    renteePhone: rentee.contact_details?.phone || rentee.phone || rentee.mobile,
    renteeAddress: tenantAddress,
    renteePermanentAddress: tenantAddress,
    renteeNationalId: rentee.national_id,
    renteeId: rentee.id,
    currency,
    monthlyRent: rent?.amount,
    depositAmount: deposit?.amount,
    monthlyRentInWords: translatedAmount(rent, currency, data.language),
    depositAmountInWords: translatedAmount(deposit, currency, data.language),
    paymentDueDay: terms.paymentDueDay,
    paymentDueOrdinal: locale && due ? Number(terms.paymentDueDay) : due,
    noticePeriod: terms.noticePeriod,
    specialConditions: terms.additionalTerms ?? terms.specialConditions,
    additionalTerms: terms.additionalTerms ?? terms.specialConditions,
    utilities: Array.isArray(terms.utilities) ? terms.utilities.join(', ') : terms.utilities,
    parkingSpaces: terms.parkingSpaces,
    petPolicy: terms.petPolicy,
    maintenanceContact: terms.maintenanceContact,
    emergencyContact: terms.emergencyContact,
    leaseType: terms.leaseType,
    paymentMethods: terms.paymentMethods,
    lateFees: terms.lateFees,
    insuranceRequirements: terms.insuranceRequirements,
    unitNumber: unit.unitnumber,
    unitFloor: unit.floor,
    unitBedrooms: unit.bedrooms,
    unitBathrooms: unit.bathrooms,
    unitSquareFeet: unit.squarefeet,
    unitDescription: unit.description,
    unitBankName: unit.bank_name,
    unitBankBranch: unit.bank_branch,
    unitBankAccount: unit.bank_account_number
  };
  fields.rentAmount = fields.monthlyRent;
  fields.securityDeposit = fields.depositAmount;
  const labels = new Set(agreementInputLabels(templateContent));
  const required = {
    rentalPeriod: 'valid start and end dates', premises: 'property details',
    currency: 'contract currency', monthlyRent: 'monthly rent', monthlyRentInWords: 'monthly rent',
    rentAmount: 'monthly rent', securityDeposit: 'security deposit',
    depositAmount: 'security deposit', depositAmountInWords: 'security deposit',
    paymentDueOrdinal: 'payment due day', additionalTerms: 'additional terms'
  };
  if (labels.size) {
    Object.assign(required, { renteeName: 'tenant name', renteeEmail: 'tenant email', renteePhone: 'tenant phone' });
  }
  // Preserve optional fields in older templates, including unit-less homes.
  // Imported sample prompts have no safe positional meaning. Flag them for
  // the author instead of guessing whether an amount is rent or a deposit.
  const source = templateContent.replace(/\[(amount(?: in words)?|start date|end date)\]/gi, (_, label) => missing(label));
  return source.replace(/{{([^{}<>]+)}}/g, (_token, rawKey) => {
    const key = rawKey.trim();
    const label = key.startsWith('input:') ? key.slice(6).trim() : '';
    if (labels.has(label)) {
      const inputs = terms.templateInputs || {};
      const value = Object.hasOwn(inputs, label) ? String(inputs[label] ?? '').trim() : '';
      return value ? escapeText(value).replace(/\r?\n/g, '<br>') : missing(label);
    }
    if (!Object.hasOwn(fields, key)) {return missing(key);}
    const value = fields[key];
    if (!currency && ['monthlyRent', 'rentAmount', 'depositAmount', 'securityDeposit', 'monthlyRentInWords', 'depositAmountInWords'].includes(key)) {
      const amount = ['monthlyRent', 'rentAmount'].includes(key) ? rent : ['depositAmount', 'securityDeposit'].includes(key) ? deposit : null;
      return missing('contract currency') + (amount ? ' ' + amount.figure : '');
    }
    if (value == null || !String(value).trim()) {
      return Object.hasOwn(required, key) ? missing(required[key]) : '&nbsp;';
    }
    if (['propertyAddress', 'renteeAddress', 'renteePermanentAddress'].includes(key)) {return address(value);}
    if (key === 'propertyAmenities') {return formatAmenities(value);}
    return escapeText(value).replace(/\r?\n/g, '<br>');
  });
};
