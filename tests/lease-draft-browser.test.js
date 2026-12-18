import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';
import puppeteer from 'puppeteer';

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import PracticeLease from './src/components/agreements/LeaseDraftReview.jsx';
const source = {
  property: { country_code: 'LK', name: 'Palm House', address: '12 Example Road' },
  rentee: { name: 'Sample tenant', permanent_address: '3 Example Road' },
  terms: { currency: 'LKR', monthlyRent: 75000, depositAmount: 75000, feesAmount: 0,
    paymentDueDay: 5, startDate: '2027-02-01', endDate: '2028-01-31', paymentMethods: 'Cash',
    utilities: 'The tenant pays for water and electricity.', noticePeriod: 'One month in writing.' },
  saved: { landlord: 'Example owner', landlordAddress: '1 Test Lane', capacity: 'owner' },
  accounts: [], revision: 0
};
const request = async (url, options) => {
  if (url !== '/api/tenancies/example/practice-draft') {throw new Error('Unexpected route');}
  if (!options) {return structuredClone(source);}
  if (window.failSave || options.method !== 'PUT') {throw new Error('Failed save');}
  source.saved = options.body.answers;
  return { revision: ++source.revision };
};
const root = createRoot(document.querySelector('#app'));
let count = 0;
window.reopen = () => root.render(React.createElement(PracticeLease, {key: ++count, agreementId:'example', request}));
window.reopen();
`;

test('practice lease • phone review, keyboard, save failure, partial resume and desktop', async t => {
  const entry = process.cwd() + '/practice-entry.js';
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [{ name: 'practice-fixture', resolveId: id => id === entry ? id : null, load: id => id === entry ? fixture : null }],
    build: { write: false, rollupOptions: { input: entry }, minify: false }
  });
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewport = width => page.setViewport({ width, height: 860 });
  const fits = async () => assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth), true);
  const capture = async name => {
    if (process.env.LEASE_SCREEN_DIR) {
      await page.screenshot({ path: process.env.LEASE_SCREEN_DIR + '/' + name + '.png', fullPage: true });
    }
  };
  await viewport(360);
  await page.setContent('<body style="margin:0;background:#edf2f5"><main id="app"></main></body>');
  for (const file of result.output) {
    if (file.type === 'asset' && file.fileName.endsWith('.css')) {await page.addStyleTag({content: file.source});}
  }
  await page.addScriptTag({ content: result.output.find(file => file.isEntry).code });
  const rent = 'input[name=monthlyRent]';
  await page.waitForSelector(rent, {timeout: 5000});
  await fits();
  assert.match(await page.$eval('aside', el => el.innerText), /LKR 150,000.00/);
  await capture('lease-phone');
  await page.click(rent, {clickCount: 3});
  await page.keyboard.type('76000');
  assert.match(await page.$eval('aside', el => el.innerText), /LKR 151,000.00/);
  await page.focus('button[aria-pressed=false]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('article');
  await fits();
  assert.match(await page.$eval('article', el => el.innerText), /LKR 76,000.00/);
  assert.equal((await page.$$('article section')).length, 9);
  await capture('lease-wording');
  await page.click('button[aria-pressed=false]');
  await page.click('input[name=depositAmount]', {clickCount: 3});
  await page.keyboard.press('Backspace');
  await page.evaluate(() => {window.failSave = true;});
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('[role=status]').innerText.includes('Try again'));
  assert.equal(await page.$eval(rent, el => el.value), '76000');
  await page.evaluate(() => {window.failSave = false;});
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('[role=status]').innerText.includes('Draft saved'));
  const initial = await page.$(rent);
  await page.evaluate(() => window.reopen());
  await page.waitForFunction(field => !field.isConnected, {}, initial);
  await page.waitForSelector(rent);
  assert.equal(await page.$eval(rent, el => el.value), '76000');
  assert.equal(await page.$eval('input[name=depositAmount]', el => el.value), '');
  await viewport(1280);
  await fits();
  await capture('lease-desktop');
  assert.deepEqual(errors, []);
});
