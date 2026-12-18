// Called only by the disposable onboarding SQL Server suite.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createEviaPreparationRouter } from '../src/api/evia/prepareAgreementRouter.js';
import { rehearsalColumn } from '../src/api/leaseRehearsal.js';
import { runSingleQuery } from '../src/api/mssql/query.js';
import { createTenantContextMiddleware } from '../src/api/tenant/context.js';
import { initialLeaseAnswers, leaseDraft } from '../src/utils/leaseDraft.js';

export function installLeaseSignatureProbe(app) {
  let externalCalls = 0;
  const forbidden = () => {
    externalCalls++;
    throw new Error('Unexpected provider or document call');
  };
  app.use('/api/evia', createEviaPreparationRouter({
    requireApiSession: (req, res, next) => req.authSession ? next() : res.sendStatus(401),
    resolveTenantContext: createTenantContextMiddleware({requireUser: true, requireTenant: true}),
    loadAgreement: (agreementId, tenantId) => runSingleQuery(
      `SELECT status, documenturl, processedcontent, eviasignreference, signatories_status, ${rehearsalColumn()}
       FROM dbo.agreements WHERE id=@agreementId AND tenant_id=@tenantId`, { agreementId, tenantId }),
    readPdf: forbidden, fetchImpl: forbidden
  }));
  return async ({ practice, ordinary, request, domainSnapshot }) => {
    const before = await domainSnapshot();
    const prepare = id => request('/api/evia/agreements/' + id + '/prepare-signatures', {});
    const denied = await prepare(practice);
    assert.equal(denied.status, 409, JSON.stringify(denied.json));
    assert.equal(denied.json.error.code, 'LEASE_REHEARSAL_ONLY');
    const control = await prepare(ordinary);
    assert.equal(control.status, 409);
    assert.match(control.json.error, /no longer ready/);
    assert.equal(externalCalls, 0);
    assert.deepEqual(await domainSnapshot(), before);
    console.log('LEASE_PREPARATION_SQL=PASS rehearsal_refused ordinary_readiness no_document_or_provider_call');
  };
}

export async function verifyLeaseDraft({a, app, origin, tenancyFixture, one, q, onboardingAt, ordinary,
  domainSnapshot, deniedWithoutWrites, deniedForOthers, denyExpired}) {
  const {tenantId} = a;
  const route = '/practice-draft';
  const read = async id => {
    const result = await onboardingAt(id, route);
    assert.equal(result.status, 200, JSON.stringify(result.json));
    return result.json.data;
  };
  const put = (id, revision, answers, who = a.owner, scope = tenantId) =>
    onboardingAt(id, route, {revision, answers}, who, scope, 'PUT');
  const create = async (label, apartment) => {
    const id = await tenancyFixture(label, 'draft', null);
    const {propertyid} = await one('SELECT propertyid FROM agreements WHERE id=@id', {id});
    const terms = JSON.stringify({ rentalOfferEnquiry: crypto.randomUUID(), currency: 'LKR',
      monthlyRent: 75000, depositAmount: 75000, feesAmount: 0, paymentDueDay: 31,
      startDate: '2027-02-01', endDate: '2028-01-31', paymentMethods: apartment ? 'Bank transfer' : 'Cash',
      noticePeriod: 'One month in writing.', utilities: 'The tenant pays for water and electricity.' });
    await q(`UPDATE properties SET country_code='LK',address='12 Example Road',
      propertytype=@type,bank_name='Example Bank',bank_account_number='1234567890' WHERE id=@propertyid`,
    {propertyid, type: apartment ? 'apartment' : 'house'});
    const unit = apartment && await one(`INSERT property_units(tenant_id,propertyid,unitnumber,bank_name,bank_account_number)
      OUTPUT INSERTED.id VALUES(@tenantId,@propertyid,'Unit 4B','Example Bank','9876543210')`, {tenantId,propertyid});
    await q(`UPDATE agreements SET terms=@terms,startdate='2027-02-01',enddate='2028-01-31',
      rentamount=75000,depositamount=75000,unitid=@unit WHERE id=@id`, {id,terms,unit: unit?.id || null});
    await q(`INSERT tenancy_lifecycle_events(tenant_id,agreement_id,event_type)
      VALUES(@tenantId,@id,'lease_rehearsal_started')`, {id,tenantId});
    return id;
  };
  await q("UPDATE app_users SET name='Sample tenant',permanent_address='3 Example Lane' WHERE id=@id",{id:a.renter.id});
  const house = await create('Palm House', false);
  const flat = await create('Palm Court', true);
  const source = await read(house);
  assert.equal(source.revision, 0);
  assert.equal(source.unitRequired, false);
  assert.equal(source.rentee.name, 'Sample tenant');
  assert.equal(source.rentee.permanent_address, '3 Example Lane');
  assert.equal(initialLeaseAnswers(source).landlord, '');
  assert.equal(source.property.address, '12 Example Road');
  const apartment = await read(flat);
  assert.equal(apartment.unitRequired, true);
  assert.deepEqual(apartment.accounts.map(item => item.key), ['property', 'unit']);
  assert.doesNotMatch(JSON.stringify(apartment), /1234567890|9876543210|tenant_id|renteeid/);
  const answers = {...initialLeaseAnswers(apartment), landlord: 'Example owner', capacity: 'agent'};
  const preview = leaseDraft(apartment, answers);
  assert.equal(preview.premises, 'Palm Court, Unit 4B, 12 Example Road');
  assert.ok(preview.issues.some(line => line.includes('written authority')));
  assert.ok(preview.issues.some(line => line.includes('bank details')));
  assert.doesNotMatch(JSON.stringify(preview.clauses), /ending in/);
  assert.match(JSON.stringify(leaseDraft(apartment, {...answers, account: 'unit'}).clauses), /ending in 3210/);
  await deniedForOthers('draft read', (who, scope) => onboardingAt(flat, route, null, who, scope));
  await deniedForOthers('draft save', (who, scope) => put(flat, 0, answers, who, scope));
  await deniedWithoutWrites('ordinary draft save', 404, () => put(ordinary, 0, answers));
  await deniedWithoutWrites('forged status', 400, () => put(flat, 0, {...answers, status: 'signed'}));
  await denyExpired('draft save after expiry', () => put(flat, 0, answers));
  await q('UPDATE agreements SET rentamount=80000 WHERE id=@flat', {flat});
  await deniedWithoutWrites('changed rent read', 409, () => onboardingAt(flat, route));
  await deniedWithoutWrites('changed rent save', 409, () => put(flat, 0, answers));
  await q('UPDATE agreements SET rentamount=75000 WHERE id=@flat', {flat});
  const changeMarket = country => q(`UPDATE p SET country_code=@country FROM properties p
    JOIN agreements a ON a.propertyid=p.id WHERE a.id=@flat`, {country,flat});
  await changeMarket('BN');
  await deniedWithoutWrites('changed country read', 409, () => onboardingAt(flat, route));
  await deniedWithoutWrites('changed country save', 409, () => put(flat, 0, answers));
  await changeMarket('LK');
  const before = await domainSnapshot();
  const edits = ['First edit', 'Second edit'].map(additionalTerms => ({...answers, additionalTerms, account:'unit'}));
  const results = await Promise.all(edits.map(edit => put(flat, 0, edit)));
  assert.deepEqual(results.map(result => result.status).sort(), [200,409], JSON.stringify(results));
  const winner = results.findIndex(result => result.status === 200);
  const reopened = await read(flat);
  assert.equal(reopened.revision, 1);
  assert.deepEqual(reopened.saved, {...edits[winner], account:''});
  await deniedWithoutWrites('stale revision', 409, () => put(flat, 0, answers));
  assert.equal((await read(house)).revision, 0);
  await verifyBrowser({app,origin,house,a});
  const partial = await read(house);
  assert.equal(partial.revision, 1);
  assert.equal(partial.saved.monthlyRent, '76000');
  assert.equal(partial.saved.depositAmount, '');
  assert.equal(partial.terms.monthlyRent, 75000);
  assert.equal(partial.terms.depositAmount, 75000);
  const after = await domainSnapshot();
  const events = after.tenancy_lifecycle_events.filter(row => row.event_type === 'lease_rehearsal_saved');
  assert.equal(events.length, 2);
  for (const row of events) {
    assert.equal(row.actor_user_id, a.owner.id);
    assert.doesNotMatch(row.metadata, /1234567890|9876543210/);
  }
  after.tenancy_lifecycle_events = after.tenancy_lifecycle_events.filter(row => row.event_type !== 'lease_rehearsal_saved');
  assert.deepEqual(after, before, 'Only the two successful revision events may change domain state');
  console.log('LEASE_DRAFT_SQL=PASS house apartment masked_accounts authority access expiry source_mismatch concurrent_save stale_revision unchanged_agreement');
}

async function verifyBrowser({app,origin,house,a}) {
  const {build} = await import('vite');
  const {default: puppeteer} = await import('puppeteer');
  const entry = process.cwd() + '/draft-sql-entry.js';
  const fixture = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {MemoryRouter,Route,Routes} from 'react-router-dom';
    import './src/index.css';
    import AgreementFormPage from './src/pages/AgreementFormPage.jsx';
    const h = React.createElement;
    const path = '/dashboard/agreements/' + ${JSON.stringify(house)};
    createRoot(document.querySelector('#app')).render(h(MemoryRouter, {initialEntries:[path]},
      h(Routes, null, h(Route, {path:'/dashboard/agreements/:id', element:h(AgreementFormPage)}))));
  `;
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: 'error', envFile: false, esbuild: {jsx:'automatic'},
    plugins: [{name:'draft-sql', resolveId: id => id === entry ? id : null, load: id => id === entry ? fixture : null}],
    build: {write: false, rollupOptions: {input: entry, output:{inlineDynamicImports:true, format:'iife'}}}
  });
  // Full Chrome requests the site icon automatically. Keep the HTTP error
  // assertion below strict for every response from the test server.
  app.get('/favicon.ico', (_req,res) => res.sendStatus(204));
  app.get('/lease-fixture', (_req,res) => res.send('<!doctype html><meta charset="utf-8"><main id="app"></main>'));
  const browser = await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', res => {
      if (res.status() >= 400) {errors.push('HTTP ' + res.status() + ' for ' + new URL(res.url()).pathname);}
    });
    page.setDefaultTimeout(10000);
    await page.setRequestInterception(true);
    page.on('request', req => new URL(req.url()).origin === origin ? req.continue() : req.abort());
    const rent = 'input[name=monthlyRent]';
    const deposit = 'input[name=depositAmount]';
    const open = async width => {
      await page.setViewport({width,height:860});
      await page.goto(origin + '/lease-fixture');
      await page.evaluate((token,tenantId) => {
        window._env_ = {VITE_API_ENDPOINT:window.location.origin, VITE_USE_MSSQL_API:'true'};
        localStorage.setItem('khrental.local.session',JSON.stringify({access_token:token}));
        localStorage.setItem('khrental.activeTenantId',tenantId);
      },a.owner.token,a.tenantId);
      for (const file of bundle.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css')) {await page.addStyleTag({content:file.source});}
      }
      await page.addScriptTag({content:bundle.output.find(file => file.isEntry).code});
      try {
        await page.waitForSelector(rent);
      } catch (error) {
        assert.deepEqual(errors, []);
        throw error;
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    };
    const capture = async name => {
      if (process.env.LEASE_SCREEN_DIR) {
        await page.screenshot({path:process.env.LEASE_SCREEN_DIR + '/' + name + '.png', fullPage:true});
      }
    };
    await open(360);
    assert.ok(await page.$eval('[name=utilities]', el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
    assert.doesNotMatch(await page.$eval('body', el => el.innerText), /Send for signature|Save for signing/);
    assert.match(await page.$eval('aside', el => el.innerText), /LKR 150,000\.00/);
    await capture('sql-initial');
    await page.click(rent,{clickCount:3});
    await page.keyboard.type('76000');
    assert.match(await page.$eval('aside', el => el.innerText), /LKR 151,000\.00/);
    await capture('sql-summary');
    await page.focus('button[aria-pressed=false]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('article');
    const text = await page.$eval('article', el => el.innerText);
    assert.match(text, /LKR 76,000\.00/);
    assert.match(text, /31st or the last day of a shorter month/);
    assert.match(text, /February 28, 2027/);
    assert.equal((await page.$$('article section')).length, 9);
    await capture('sql-wording');
    await page.click('button[aria-pressed=false]');
    await page.click(deposit, {clickCount:3});
    await page.keyboard.press('Backspace');
    await page.click('button[type=submit]');
    await page.waitForFunction(() => document.querySelector('[role=status]').innerText.includes('Draft saved'));
    await open(1280);
    assert.equal(await page.$eval(rent, el => el.value), '76000');
    assert.equal(await page.$eval(deposit, el => el.value), '');
    assert.match(await page.$eval('aside', el => el.innerText), /To confirm/);
    await capture('sql-resume');
    assert.deepEqual(errors, []);
    console.log('LEASE_BROWSER_SQL=PASS agreement_editor 360px summary wording edit partial_save reload 1280px');
  } finally {
    await browser.close();
  }
}
