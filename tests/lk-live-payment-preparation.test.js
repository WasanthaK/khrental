import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { verifyStripeSignature } from '../src/api/managementBilling/contract.js';
import { inspectLiveDelivery, inspectLiveLkCatalog, lkLivePriceDraft } from '../scripts/prepare-lk-live-payments.mjs';

const env = {
  STRIPE_LIVE_READ_ONLY_KEY: ['rk', 'live', 'fixture'].join('_'),
  QUIXO_LK_LIVE_ACCOUNT_ID: 'acct_fixture', QUIXO_LK_LIVE_PRODUCT_ID: 'prod_fixture',
  QUIXO_LK_LIVE_PRICE_ID: 'price_fixture'
};
const draft = lkLivePriceDraft(env.QUIXO_LK_LIVE_PRODUCT_ID);
const fixtures = {
  account: { object: 'account', id: 'acct_fixture', charges_enabled: true, payouts_enabled: true },
  product: { object: 'product', id: 'prod_fixture', active: true, livemode: true },
  price: { ...draft, id: 'price_fixture', object: 'price', type: 'recurring', active: true, livemode: true }
};

async function inspect(overrides = {}, config = env) {
  const calls = [];
  const objects = {
    '/v1/account': { ...fixtures.account, ...overrides.account },
    '/v1/products/prod_fixture': { ...fixtures.product, ...overrides.product },
    '/v1/prices/price_fixture': { ...fixtures.price, ...overrides.price }
  };
  const report = await inspectLiveLkCatalog({
    env: config,
    fetchImpl: async (url, options) => {
      const { origin, pathname } = new URL(url);
      calls.push({ origin, pathname, method: options.method, redirect: options.redirect, body: options.body });
      if (!objects[pathname]) { throw new Error('unexpected path'); }
      return { ok: true, json: async () => objects[pathname] };
    }
  });
  return { calls, report };
}

test('the live price draft and inspection match the approved LK v2 base and perform only bound reads', async () => {
  assert.equal(draft.unit_amount, 150000);
  assert.equal(draft.currency, 'lkr');
  assert.deepEqual(draft.recurring, { interval: 'month', interval_count: 1, usage_type: 'licensed' });
  assert.equal(draft.metadata.market, 'LK');
  assert.equal(draft.metadata.pricing_version, '1c9d8644-091e-4a9d-8392-fd430dcac691');
  const { calls, report } = await inspect();
  assert.equal(report.catalogVerified, true);
  assert.equal(report.charges, 'enabled');
  assert.equal(report.payouts, 'enabled');
  assert.deepEqual(calls.map(x => x.pathname), [
    '/v1/account', '/v1/products/prod_fixture', '/v1/prices/price_fixture'
  ]);
  for (const call of calls) {
    assert.equal(call.origin, 'https://api.stripe.com');
    assert.equal(call.method, 'GET');
    assert.equal(call.redirect, 'error');
    assert.equal(call.body, undefined);
  }
});

test('missing or inappropriate credentials, mismatched merchant and missing product stop further reads', async () => {
  for (const key of ['', 'rk_test_fixture', 'sk_live_fixture']) {
    const { calls, report } = await inspect({}, { ...env, STRIPE_LIVE_READ_ONLY_KEY: key });
    assert.equal(report.catalogVerified, false);
    assert.equal(calls.length, 0);
  }
  const wrong = await inspect({ account: { id: 'acct_other' } });
  assert.equal(wrong.calls.length, 1);
  assert.equal(wrong.report.account, 'account_mismatch');
  const missing = await inspect({}, { ...env, QUIXO_LK_LIVE_PRODUCT_ID: '' });
  assert.equal(missing.calls.length, 1);
  assert.equal(missing.report.product, 'approved_product_required');
  const product = await inspect({ product: { livemode: false } });
  assert.equal(product.calls.length, 2);
  assert.equal(product.report.product, 'product_mismatch');
  const payout = await inspect({ account: { payouts_enabled: false } });
  assert.equal(payout.report.payouts, 'unconfirmed');
});

test('a wrong price, mode, terms or version cannot match the LK base', async () => {
  for (const price of [
    { id: 'price_other' }, { product: 'prod_other' }, { active: false }, { livemode: false },
    { currency: 'usd' }, { unit_amount: 1500 }, { billing_scheme: 'tiered' }, { type: 'one_time' },
    { transform_quantity: { divide_by: 2 } }, { metadata: { ...draft.metadata, market: 'BN' } },
    { metadata: { ...draft.metadata, pricing_version: 'other' } },
    ...[{ interval: 'year' }, { interval_count: 2 }, { trial_period_days: 7 }, { usage_type: 'metered' }]
      .map(fields => ({ recurring: { ...draft.recurring, ...fields } }))
  ]) {
    const { report } = await inspect({ price });
    assert.equal(report.basePrice, 'price_mismatch');
    assert.equal(report.catalogVerified, false);
  }
});

test('provider failures disclose only the stage and local drafts require a valid product', async () => {
  const report = await inspectLiveLkCatalog({ env, fetchImpl: async () => {
    throw new Error('private provider response');
  } });
  assert.equal(report.account, 'provider_read_failed');
  assert.doesNotMatch(JSON.stringify(report), /private provider response|rk_live|acct_fixture/);
  assert.throws(() => lkLivePriceDraft('prod_fixture/other'), /approved live product/);
});

test('a signed live event is matched to its merchant and provider record without acknowledging it', async () => {
  const event = { object: 'event', id: 'evt_fixture', type: 'invoice.paid', livemode: true,
    data: { object: { id: 'in_fixture', object: 'invoice' } } };
  const timestamp = 1800000000;
  const secret = 'synthetic-local-signature';
  const body = Buffer.from(JSON.stringify(event));
  const signature = 't=' + timestamp + ',v1=' +
    createHmac('sha256', secret).update(timestamp + '.').update(body).digest('hex');
  const input = { body, now: timestamp * 1000, env: { ...env,
    STRIPE_LIVE_WEBHOOK_SECRET: secret, STRIPE_DELIVERY_SIGNATURE: signature } };
  const calls = [];
  const run = (options = {}, remote = event, account = fixtures.account) => inspectLiveDelivery({
    ...input, ...options, fetchImpl: async (url, req) => {
      calls.push([new URL(url).pathname, req.method]);
      return { ok: true, json: async () => url.endsWith('/account') ? account : remote };
    }
  });
  assert.equal(await run(), 'matched');
  assert.deepEqual(calls, [['/v1/account', 'GET'], ['/v1/events/evt_fixture', 'GET']]);
  assert.equal(await run({}, { ...event, livemode: false }), 'provider_event_mismatch');
  assert.equal(await run({}, { ...event, data: { object: { id: 'in_other', object: 'invoice' } } }),
    'provider_event_mismatch');
  assert.equal(await run({}, event, { ...fixtures.account, id: 'acct_other' }), 'account_mismatch');
  const before = calls.length;
  assert.equal(await run({ now: (timestamp + 301) * 1000 }), 'signed_delivery_mismatch');
  assert.equal(await run({ body: Buffer.from('{}') }), 'signed_delivery_mismatch');
  for (const changes of [{ livemode: false }, { account: 'acct_other' }]) {
    const changed = Buffer.from(JSON.stringify({ ...event, ...changes }));
    const signed = createHmac('sha256', secret).update(timestamp + '.').update(changed).digest('hex');
    assert.equal(await run({ body: changed, env: { ...input.env,
      STRIPE_DELIVERY_SIGNATURE: 't=' + timestamp + ',v1=' + signed } }), 'signed_delivery_mismatch');
  }
  assert.equal(calls.length, before);
  assert.throws(() => verifyStripeSignature({ body, signature, secret, now: input.now }),
    { code: 'STRIPE_EVENT_INVALID' });
});
