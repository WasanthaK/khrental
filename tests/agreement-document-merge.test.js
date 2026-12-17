import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { agreementAmount, contractCurrencies, draftCurrency, propertyCurrency } from '../src/utils/agreementCurrency.js';
import { wrapCellText } from '../src/utils/documentFormatting.js';
import { agreementInputLabels, hasMissingAgreementFields, populateMergeFields } from '../src/utils/documentUtils.js';

test('agreement merge resolves property and unit shorthand fields used by KH Rentals templates', async () => {
  const template = [
    '{{startDate}}',
    '{{endDate}}',
    '{{propertyName}}',
    '{{propertyAddress}}',
    '{{propertyType}}',
    '{{propertySquareFeet}}',
    '{{renteePhone}}',
    '{{unitNumber}}',
    '{{unitFloor}}',
    '{{unitBedrooms}}',
    '{{monthlyRent}}',
    '{{depositAmount}}'
  ].join('|');

  const merged = await populateMergeFields(template, {
    agreement: {
      startDate: '2026-09-16',
      endDate: '2027-09-16',
      currentDate: new Date('2026-09-16T00:00:00Z'),
      agreementId: 'test-agreement'
    },
    property: {
      name: 'KN211',
      address: 'New No.31/64, School Avenue, Mahindarama Road, Ethul Kotte',
      propertytype: 'apartment',
      squarefeet: 1250
    },
    unit: {
      unitnumber: 'KH211',
      floor: '2',
      bedrooms: 3
    },
    rentee: {
      contact_details: { phone: '8860034973' }
    },
    terms: {
      monthlyRent: 20000,
      depositAmount: 40000,
      paymentDueDay: '5',
      noticePeriod: '30'
    }
  });

  assert.equal(/{{[^{}]+}}/.test(merged), false, `Unmerged placeholders remain: ${merged}`);
  assert.match(merged, /September 16, 2026/);
  assert.match(merged, /September 16, 2027/);
  assert.match(merged, /KN211/);
  assert.match(merged, /apartment/);
  assert.match(merged, /1250/);
  assert.match(merged, /KH211/);
  assert.match(merged, /\|2\|3\|/);
  assert.match(merged, /20,000/);
  assert.match(merged, /40,000/);
});


test('agreement merge preserves the signature wording and formatting supplied by the author', async () => {
  for (const section of [
    '<p><strong>signature on behalf of Landloard:</strong></p><p>signature on behalf of Rentee:</p>',
    '<p>For Landlord:</p><p>Renter signs here:</p>',
    '<p>Special terms only.</p>'
  ]) {
    assert.equal(await populateMergeFields(section, {}), section);
  }
});

test('unused agreement document generation wrapper stays removed', () => {
  const source = readFileSync(new URL('../src/services/agreementService.js', import.meta.url), 'utf8');

  assert.doesNotMatch(source, /export const handleDocumentGeneration\s*=/);
});

test('one template follows contract money, both dates, notice, due day and each separate amount', async () => {
  const template = [
    '{{rentalPeriod}}', '{{monthlyRent}}', '{{monthlyRentInWords}}',
    '{{depositAmount}}', '{{depositAmountInWords}}', '{{depositAmount}}',
    '{{noticePeriod}} days', '{{paymentDueOrdinal}}', '{{premises}}'
  ].join('|');
  const result = await populateMergeFields(template, {
    property: { name: 'Test home', country_code: 'LK', address: '1 Test Road' }, unit: { unitnumber: '7' },
    agreement: { startDate: '2026-12-16', endDate: '2027-12-16' },
    terms: { currency: ' inr ', monthlyRent: '20000', depositAmount: '125000.50', paymentDueDay: 21, noticePeriod: 45 }
  });
  assert.equal(result, '12 months, from December 16, 2026 through December 16, 2027|INR 20,000.00|Twenty thousand Indian rupees|INR 1,25,000.50|One lakh twenty-five thousand Indian rupees and fifty paise|INR 1,25,000.50|45 days|21st|Test home, Unit 7, 1 Test Road');
  assert.equal(await populateMergeFields('{{rentalPeriod}} {{paymentDueOrdinal}}', {
    agreement: {startDate:'2026-01-31',endDate:'2026-04-03'}, terms:{paymentDueDay:13}
  }), 'From January 31, 2026 through April 3, 2026 13th');
});

test('property suggests contract currency on editable drafts only, never relabel accepted, invalid or missing currency', async () => {
  assert.equal(propertyCurrency({country_code:'in'}),'INR');
  assert.equal(draftCurrency({currency:'BND'}, {country_code:'IN'}),'BND');
  assert.equal(draftCurrency({currency:'invalid'}, {country_code:'LK'}),null);
  assert.equal(draftCurrency({rentalOfferEnquiry:'linked'}, {country_code:'LK'}),null);
  const terms = {monthlyRent:'125000.01',depositAmount:0};
  const template = '{{monthlyRent}}|{{monthlyRentInWords}}|{{depositAmount}}|{{depositAmountInWords}}';
  const merge = (code, status = 'draft') => populateMergeFields(template, {property:{country_code:code}, agreement:{status}, terms});
  assert.equal(await merge('LK'),'LKR 125,000.01|One hundred twenty-five thousand Sri Lankan rupees and one cent|LKR 0.00|Zero Sri Lankan rupees');
  assert.match(await merge('BN'),/^BND 125,000.01\|One hundred twenty-five thousand Brunei dollars and one cent/);
  for (const result of [await merge(''),await merge('LK','signed')]) {
    assert.ok(hasMissingAgreementFields(result));
    assert.doesNotMatch(result, /LKR|INR|BND|Rs\./);
  }
  assert.equal(terms.currency,undefined);
});

test('fractional denominations follow the currency precision without rounding an amount', () => {
  assert.equal(agreementAmount('15', 'JPY').amount, 'JPY 15');
  assert.equal(agreementAmount('15.10', 'JPY'),null);
  assert.equal(agreementAmount('1.001','KWD').amount,'KWD 1.001');
  assert.equal(agreementAmount('1.001','LKR'),null);
  assert.equal(agreementAmount('100.0100','INR').words,'One hundred Indian rupees and one paisa');
  assert.equal(agreementAmount('','INR'),null);
});

test('missing details stay visible, specific to the agreement, and never become markup or a second merge', async () => {
  const template = '<p>{{input:Landlord name}} {{renteeName}} {{input:Landlord name}} {{additionalTerms}}</p>';
  assert.deepEqual(agreementInputLabels(template),['Landlord name']);
  assert.ok(hasMissingAgreementFields(await populateMergeFields(template,{})));
  assert.ok(hasMissingAgreementFields(await populateMergeFields('₹[amount] [start date] [end date]',{})));
  const terms = {templateInputs:{'Landlord name':'Lee & Co'},additionalTerms:'$& <img> {{renteeEmail}}'};
  const result = await populateMergeFields(template,{terms, rentee:{name:'Test Tenant',email:'private@example.invalid'}});
  assert.equal(result,'<p>Lee &amp; Co Test Tenant Lee &amp; Co $&amp; &lt;img&gt; {{renteeEmail}}</p>');
  assert.equal(hasMissingAgreementFields(result),false);
  assert.ok(hasMissingAgreementFields(await populateMergeFields('{{unknownKey}}',{})));
});

test('table wrapping retains paragraph breaks, measured words and entire long references', () => {
  const measure = text => text.replaceAll('W','WW').length;
  const lines = wrapCellText('WW aa\n123456789012\n\nEnd of clause', 5, measure);
  assert.deepEqual(lines,['WW','aa','12345','67890','12','','End','of','claus','e']);
  assert.ok(lines.every(line => measure(line) <= 5));
});

test('every selectable denomination and its singular and plural names fit the PDF font encoding', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const currency of contractCurrencies) {
    for (const value of ['1', '20000']) {
      const { amount, words } = agreementAmount(value, currency);
      assert.ok(amount.startsWith(currency + ' '));
      assert.doesNotThrow(() => font.encodeText(amount + ' ' + words), currency);
    }
  }
});
