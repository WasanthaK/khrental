import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'vite';
import puppeteer from 'puppeteer';
import { agreementInputLabels, hasMissingAgreementFields, populateMergeFields } from '../src/utils/documentUtils.js';

test('localized prompts retain marks, joins, order and safe missing values', async () => {
  const html = '{{input:ශ්‍රී ලංකා ලිපිනය}} / {{input:முகவரி}} / {{input:Alamat}}';
  const labels = agreementInputLabels(html);
  assert.deepEqual(labels, ['ශ්‍රී ලංකා ලිපිනය', 'முகவரி', 'Alamat']);
  assert.ok(hasMissingAgreementFields(await populateMergeFields(html, {})));
  const terms = { templateInputs: Object.fromEntries(labels.map(name => [name, '<' + name + '>'])) };
  assert.equal(await populateMergeFields(html, { terms }), labels.map(name => '&lt;' + name + '&gt;').join(' / '));
});

test('dates and monetary words use the chosen language while the contract or property controls currency', async () => {
  const render = (language, country_code, monthlyRent, currency) => populateMergeFields(
    '{{monthlyRent}} | {{monthlyRentInWords}} | {{paymentDueOrdinal}} | {{startDate}}',
    {language, property: {country_code}, terms: {monthlyRent, currency, paymentDueDay: 5}, agreement: {startDate: '2027-02-01'}}
  );
  assert.match(await render('Sinhala','LK','20000.05'), /LKR 20,000.05 \| ශ්‍රී ලංකා රුපියල් විසිදහස සහ ශත පහ \| 5 \| 2027 පෙබරවාරි 1/);
  assert.match(await render('Tamil','LK','1500.25'), /LKR 1,500.25 \| ஆயிரத்து ஐந்நூறு இலங்கை ரூபாய் மற்றும் இருபத்து ஐந்து சதம் \| 5 \| 1 பெப்ரவரி 2027/);
  assert.match(await render('Malay','BN','1112.01'), /BND 1,112.01 \| Seribu seratus dua belas dolar Brunei dan satu sen \| 5 \| 1 Februari 2027/);
  assert.match(await render('Malay','BN','1200','USD'), /^USD 1,200.00 \| .*US dollars/);
  assert.match(await render('English','LK','100'), /5th \| February 1, 2027/);
});

test('dates stay on the specified calendar day and unit labels follow the agreement', async () => {
  for (const [language, label, period] of [
    ['Sinhala', 'ඒකකය', '2028 පෙබරවාරි 29 – 2029 ජනවාරි 31'],
    ['Tamil', 'அலகு', '29 பெப்ரவரி 2028 – 31 ஜனவரி 2029'],
    ['Malay', 'Unit', '29 Februari 2028 – 31 Januari 2029']
  ]) {
    const result = await populateMergeFields('{{premises}} | {{rentalPeriod}}', {
      language, property: {name: 'Example'}, unit: {unitnumber: '3B'},
      agreement: {startDate: '2028-02-29T23:30:00Z', endDate: '2029-01-31'}
    });
    assert.equal(result, 'Example, ' + label + ' 3B | ' + period);
  }
});

test('shaped PDF runs retain Unicode metadata and leave both signature markers searchable', async () => {
  const bundles = await build({configFile: false, logLevel: 'error', build: {
    write: false, rollupOptions: {external: ['pdf-lib'], output: {globals: {'pdf-lib': 'PDFLib'}}},
    lib: {entry: 'src/utils/agreementPdfText.js', name: 'shaper', formats: ['iife']}
  }});
  const css = readFileSync('src/index.css', 'utf8').split('\n').filter(line => line.startsWith('@font-face') && line.includes('Quixo'))
    .join('\n').replace(/\/fonts\/[\w-]+\.ttf/g, file => 'data:font/ttf;base64,' + readFileSync('public' + file).toString('base64'));
  const browser = await puppeteer.launch({headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage();
    await page.setContent('<style>' + css + '</style>');
    await page.addScriptTag({path: 'node_modules/pdf-lib/dist/pdf-lib.min.js'});
    await page.addScriptTag({content: [bundles].flat()[0].output[0].code});
    const stream = await page.evaluate(async () => {
      const {PDFDocument, StandardFonts, decodePDFRawStream} = window.PDFLib;
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const p = doc.addPage();
      const lines = ['ශ්‍රී ලංකා', 'இலங்கை', 'For Landlord:', 'For Tenant:'];
      const renderer = await window.shaper.agreementPdfText(doc, lines.join(' '));
      lines.forEach((s,i) => renderer.draw(p, s, {x: 50, y: 700 - 100*i, size: 12, font}));
      await renderer.finish();
      const saved = await PDFDocument.load(await doc.save());
      const raw = saved.getPage(0).node.Contents().asArray()[0];
      return new TextDecoder().decode(decodePDFRawStream(saved.context.lookup(raw)).decode());
    });
    assert.equal(stream.match(/\/ActualText <FEFF/g)?.length, 2);
    assert.equal(stream.match(/ Do\b/g)?.length, 2);
    for (const marker of ['For Landlord:', 'For Tenant:']) {
      assert.equal(stream.split('<' + Buffer.from(marker).toString('hex').toUpperCase() + '> Tj').length, 2);
    }
  } finally {
    await browser.close();
  }
});

test('the agreement preview keeps both local script fonts in normal and bold text', async () => {
  const shared = readFileSync('src/index.css', 'utf8').split('\n')
    .filter(line => line.includes('.agreement-preview')).join('\n');
  const form = readFileSync('src/components/agreements/AgreementFormUI.jsx', 'utf8');
  const preview = form.match(/\.agreement-preview\s*\{[^}]+\}/)?.[0];
  assert.ok(preview);
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 800 });
    await page.setContent('<style>' + shared + '</style><style>' + preview + '</style>' +
      '<div class="agreement-preview"><p>மாதிரி <strong>ආදර්ශය</strong></p></div>');
    const families = await page.$$eval('p, strong', nodes => nodes.map(node => getComputedStyle(node).fontFamily));
    assert.equal(families.length, 2);
    for (const family of families) {
      assert.match(family, /^QuixoSinhala, QuixoTamil,/);
    }
  } finally {
    await browser.close();
  }
});
