import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {completeStripeTestCheckout} from './complete-stripe-test-checkout.mjs';
import {verifyLocalRenewal} from './test-local-renewal.mjs';
import {createBillingService} from '../src/api/managementBilling/service.js';
import {BILLING_ACCOUNT, hash} from '../src/api/managementBilling/contract.js';
import {objectId} from '../src/api/managementBilling/stripe.js';

export async function verifyLocalCheckout({store, q, tenantId, actorId, versionId, versionNumber,
  laterIssuer, provider, fixture, ruleId}) {
  const price = await provider.createPrice(versionId);
  await q(`UPDATE dbo.management_pricing_versions SET status='sandbox_published',stripe_price_id=@price,
    published_at=SYSUTCDATETIME() WHERE id=@versionId`, {versionId, price});
  const inventory = await store.inventory(tenantId, q);
  assert.equal(inventory.length, 1);
  await q(`INSERT dbo.management_billing_accounts
    (tenant_id,stripe_account_id,stripe_customer_id,stripe_price_id,pricing_version_id,market,inventory_json)
    VALUES (@tenantId,@account,@customer,@price,@versionId,'LK',@inventory)`,
  {tenantId, account: BILLING_ACCOUNT, customer: provider.customer, price, versionId, inventory: JSON.stringify(inventory)});

  const env = {MANAGEMENT_BILLING_SCHEMA_READY: 'true', MANAGEMENT_RECOVERY_SCHEMA_READY: 'true',
    MANAGEMENT_LK_SANDBOX_INVOICE_TENANT: tenantId, MANAGEMENT_LK_SANDBOX_ISSUER_MARKET: 'LK',
    PUBLIC_APP_URL: 'https://app.quixo.homes/'};
  const service = createBillingService({store, stripe: provider.stripe, env});
  const displayed = await service.summary(tenantId);
  assert.deepEqual(displayed.checkoutBaseFee, {version: versionNumber, effectiveAt: '2026-11-27T00:00:00.000Z',
    currency: 'LKR', perDwellingMinor: 150000});
  assert.deepEqual([displayed.proposedInventoryQuantity, displayed.inventoryQuantity, displayed.billedQuantity], [1, 1, 0]);

  const notice = fs.readFileSync('src/pages/ManagementSubscription.jsx', 'utf8');
  for (const wording of ['The current month is billed in full, with no prorated refund or credit for the removal.',
    'If no dwellings remain at renewal, your subscription ends automatically.',
    'We give at least 30 calendar days’ notice before changing your renewal price.',
    'Any renewal before that notice period ends keeps the previous price.',
    'Support investigates and Finance authorizes any correction, credit or refund through the original payment provider.']) {
    assert.ok(notice.includes(wording), wording);
  }

  const requestId = randomUUID();
  const opened = await service.checkout({tenantId, actorId, id: requestId, inventoryHash: hash(inventory)});
  assert.equal(new URL(opened.url).hostname, 'checkout.stripe.com');
  let session = await provider.stripe.request('GET', '/v1/checkout/sessions/' + opened.sessionId);
  const lines = await provider.stripe.request('GET', '/v1/checkout/sessions/' + opened.sessionId + '/line_items', {limit: 100});
  assert.deepEqual([session.livemode, session.status, session.payment_status, session.currency, session.amount_total],
    [false, 'open', 'unpaid', 'lkr', 150000]);
  assert.deepEqual([lines.has_more, lines.data.length, objectId(lines.data[0].price), lines.data[0].quantity, lines.data[0].amount_total],
    [false, 1, price, 1, 150000]);
  await completeStripeTestCheckout(opened.url);
  for (let attempt = 0; attempt < 20; attempt++) {
    session = await provider.stripe.request('GET', '/v1/checkout/sessions/' + opened.sessionId);
    if (session.status === 'complete') {break;}
    await delay(1000);
  }
  assert.deepEqual([session.status, session.payment_status, session.currency, session.amount_total], ['complete', 'paid', 'lkr', 150000]);
  const subscriptionId = objectId(session.subscription);
  assert.ok(subscriptionId);
  const refreshed = await service.refresh(tenantId);
  assert.deepEqual([refreshed.status, refreshed.billedQuantity, refreshed.entitlement.state], ['active', 1, 'active']);
  const savedAccount = await store.account(tenantId);
  assert.deepEqual([savedAccount.subscription_status, savedAccount.quantity, savedAccount.initial_payment_verified], ['active', 1, true]);
  const subscription = await provider.stripe.request('GET', '/v1/subscriptions/' + subscriptionId);
  assert.equal(objectId(subscription.test_clock), provider.clock);
  const initial = await provider.stripe.request('GET', '/v1/invoices/' + objectId(subscription.latest_invoice));
  assert.deepEqual([initial.status, initial.currency, initial.amount_paid, initial.total, initial.billing_reason],
    ['paid', 'lkr', 150000, 150000, 'subscription_create']);

  const renewal = await provider.advanceToRenewal(subscriptionId);
  const receipt = await verifyLocalRenewal({store, q, tenantId, versionId, laterIssuer, provider: renewal, fixture, ruleId,
    accountExists: true});
  assert.deepEqual([receipt.issuer.legalName, receipt.issuer.country, receipt.monthlyFeeMinor,
    receipt.invoiceTotalMinor, receipt.tax.vat.amountMinor, receipt.tax.withholding.amountMinor,
    receipt.tax.netCashMinor], ['Quixo Inc.', 'US', 150000, 150000, 0, 0, 150000]);
  console.log('R5_ROW39_CHECKOUT_RESULT=' + JSON.stringify({passed: true, displayedMinor: 150000,
    checkoutMinor: session.amount_total, initialPaidMinor: initial.amount_paid, renewalInvoiceMinor: receipt.invoiceTotalMinor,
    currency: 'LKR', quantity: 1, issuer: receipt.issuer, vatMinor: receipt.tax.vat.amountMinor,
    withholdingMinor: receipt.tax.withholding.amountMinor, netCashMinor: receipt.tax.netCashMinor,
    effectiveAt: displayed.checkoutBaseFee.effectiveAt, disclosureChecks: 5, historicalReadback: true}));
}
