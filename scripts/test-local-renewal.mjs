import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {once} from 'node:events';
import express from 'express';
import {BILLING_ACCOUNT} from '../src/api/managementBilling/contract.js';
import {createManagementBillingRouter, createManagementBillingWebhook} from '../src/api/managementBilling/router.js';

export async function verifyLocalRenewal({store, q, tenantId, versionId, laterIssuer, provider, fixture, ruleId,
  accountExists = false}) {
  const quantity = fixture.rents.length;
  const baseTotal = fixture.baseMinor * quantity;
  const customer = provider?.customer ?? 'cus_fixtureLK';
  const subscription = provider?.subscription ?? 'sub_fixtureLK';
  const item = provider?.item ?? 'si_fixtureLK';
  const price = provider?.price ?? 'price_fixtureLK';
  if (!accountExists) {
    await q(`INSERT dbo.management_billing_accounts
      (tenant_id,stripe_account_id,stripe_customer_id,stripe_subscription_id,stripe_item_id,
       stripe_price_id,pricing_version_id,market,inventory_json)
      VALUES (@tenantId,@account,@customer,@subscription,@item,@price,@versionId,'LK','[]')`,
    {tenantId, account: BILLING_ACCOUNT, customer, subscription, item, price, versionId});
  } else {
    const [account] = await q(`SELECT stripe_account_id,stripe_customer_id,stripe_subscription_id,stripe_item_id,
      stripe_price_id,pricing_version_id FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId`, {tenantId});
    assert.deepEqual([account.stripe_account_id, account.stripe_customer_id, account.stripe_subscription_id,
      account.stripe_item_id, account.stripe_price_id, account.pricing_version_id.toLowerCase()],
    [BILLING_ACCOUNT, customer, subscription, item, price, versionId.toLowerCase()]);
  }

  const invoice = provider?.invoice ?? {
    object: 'invoice', id: 'in_fixtureLK', livemode: false, billing_reason: 'subscription_cycle',
    subscription, customer, currency: 'lkr', status: 'draft', created: Math.floor(Date.now() / 1000),
    lines: {has_more: false, data: [{currency: 'lkr', quantity, amount: baseTotal,
      parent: {subscription_item_details: {subscription_item: item, proration: false}},
      pricing: {price_details: {price}}}]}
  };
  const event = provider?.event ?? {id: 'evt_fixtureLK', type: 'invoice.created', livemode: false, data: {object: structuredClone(invoice)}};
  let writes = 0;
  const stripe = provider?.stripe ?? {
    configured: () => true,
    assertAccount: async () => BILLING_ACCOUNT,
    async request(method, path, body, key) {
      if (method === 'GET' && path === '/v1/events/' + event.id) { return structuredClone(event); }
      if (method === 'GET' && path === '/v1/invoices/' + invoice.id) { return structuredClone(invoice); }
      assert.equal(method, 'POST');
      assert.equal(path, '/v1/invoiceitems');
      assert.equal(key, 'quixo-lk-renewal-' + invoice.id);
      assert.deepEqual([body.customer, body.invoice, body.currency, body.amount], [customer, invoice.id, 'lkr', fixture.totalMinor - baseTotal]);
      writes++;
      invoice.lines.data.push({...body, parent: {type: 'invoice_item_details'}});
      throw Object.assign(new Error('Synthetic lost response'), {status: 503, code: 'FIXTURE_RESPONSE_LOST'});
    }
  };
  // The outer SQL fixture owns the transaction and rolls back account, issuer and journal changes.
  const fixtureStore = accountExists ? store :
    {...store, read: q, account: id => store.account(id, q), locked: (_id, action) => action(q)};
  const env = {MANAGEMENT_BILLING_SCHEMA_READY: 'true', MANAGEMENT_LK_SANDBOX_INVOICE_TENANT: tenantId,
    MANAGEMENT_LK_SANDBOX_ISSUER_MARKET: 'LK',
    STRIPE_SANDBOX_WEBHOOK_SECRET: randomUUID()};
  const app = express();
  app.use('/events', createManagementBillingWebhook({env, store: fixtureStore, stripe}));
  const owner = randomUUID();
  let role = 'admin';
  app.use('/billing', createManagementBillingRouter({env, store: fixtureStore, stripe,
    resolveContext(req, _res, next) {
      Object.assign(req, {tenantId, authSession: {}, user: {id: owner}, membership: {tenant_id: tenantId, status: 'active', role}});
      next();
    }
  }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    if (!provider) {
      const [bound] = await q('SELECT version FROM dbo.management_pricing_versions WHERE id=@versionId', {versionId});
      await q(`INSERT dbo.management_pricing_versions
        (id,market,version,rules_json,status,stripe_price_id,created_by,published_at)
        SELECT NEWID(),market,version+1,JSON_MODIFY(rules_json,'$.baseFeeMinor',20000),
          status,'price_newer_fixture',created_by,SYSUTCDATETIME()
        FROM dbo.management_pricing_versions WHERE id=@versionId`, {versionId});
      const status = await fetch(origin + '/billing/status');
      assert.equal(status.status, 200);
      const summary = (await status.json()).data;
      assert.deepEqual(summary.checkoutBaseFee, {
        version: bound.version, effectiveAt: '2026-11-27T00:00:00.000Z', currency: 'LKR', perDwellingMinor: fixture.baseMinor
      });
      assert.equal(summary.proposedInventoryQuantity, quantity);
      console.log('PASS: owner billing status kept the assigned LK base fee and effective date after a newer price was published');
    }
    const body = JSON.stringify(event);
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', env.STRIPE_SANDBOX_WEBHOOK_SECRET).update(time + '.' + body).digest('hex');
    const deliver = () => fetch(origin + '/events', {method: 'POST', body,
      headers: {'Content-Type': 'application/json', 'Stripe-Signature': 't=' + time + ',v1=' + signature}});
    const receipt = () => fetch(origin + '/billing/invoices/' + invoice.id + '/local-fee');
    if (!provider) {assert.equal((await (await deliver()).json()).code, 'FIXTURE_RESPONSE_LOST');}
    assert.equal((await deliver()).status, 200);
    assert.equal((await (await deliver()).json()).data.duplicate, true);
    if (!provider) {assert.equal(writes, 1);}
    assert.equal((await (await receipt()).json()).code, 'BILLING_LOCAL_INVOICE_REVIEW');
    if (provider) {
      const issued = await provider.finalize();
      assert.deepEqual([issued.id, issued.livemode, issued.currency, issued.status, issued.total],
        [invoice.id, false, 'lkr', 'open', fixture.totalMinor]);
      assert.equal(issued.lines.has_more, false);
      assert.equal(issued.lines.data.filter(line => line.metadata?.quixo_fee === 'lk_recurring_fee_v1').length, 1);
      assert.ok(issued.hosted_invoice_url && issued.invoice_pdf);
      if (fixture.name === 'one-vacant-dwelling') {
        const paid = await provider.pay();
        assert.deepEqual([paid.id, paid.livemode, paid.status, paid.amount_paid, paid.amount_remaining],
          [invoice.id, false, 'paid', fixture.totalMinor, 0]);
      }
    } else {
      invoice.status = 'open';
      invoice.status_transitions = {finalized_at: invoice.created + 1};
    }
    const before = (await (await receipt()).json()).data;
    assert.equal(before.issuer.legalName, 'Quixo Inc.');
    assert.equal(before.issuer.country, 'US');
    assert.equal(before.monthlyFeeMinor, fixture.totalMinor);
    assert.equal(before.invoiceTotalMinor, fixture.totalMinor);
    assert.equal(before.tax.ruleId,ruleId);
    assert.deepEqual([before.tax.vat.status,before.tax.withholding.status],['disabled','disabled']);
    assert.deepEqual([before.tax.vat.amountMinor,before.tax.withholding.amountMinor,
      before.tax.grossInvoiceMinor,before.tax.netCashMinor],[0,0,fixture.totalMinor,fixture.totalMinor]);
    await laterIssuer(new Date((invoice.created + 1) * 1000));
    assert.deepEqual((await (await receipt()).json()).data, before);
    role = 'viewer';
    assert.equal((await receipt()).status, 403);
    if (provider) {
      console.log('R5_LKR_REAL_PROVIDER_INVOICE=PASS',fixture.name,'finalized amount and tax snapshot reconciled after rule and issuer cutover, viewer denied');
    } else {
      role = 'admin';
      invoice.customer = 'cus_other';
      assert.equal((await receipt()).status, 404);
      console.log('PASS: signed synthetic renewal replay, one LKR adjustment, historical owner HTTP receipt after issuer cutover, role and customer isolation');
    }
    return before;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
