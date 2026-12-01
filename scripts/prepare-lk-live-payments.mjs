import { pathToFileURL } from 'node:url';
import { verifyLiveStripeDelivery } from '../src/api/managementBilling/contract.js';
import { invoiceSubscription, objectId } from '../src/api/managementBilling/stripe.js';

// LK v2 is the approved Quixo pricing version. It is not a Stripe price ID.
const pricingVersion = '1c9d8644-091e-4a9d-8392-fd430dcac691';
const baseMinor = 150000;
const api = 'https://api.stripe.com/v1/';

function matchesBasePrice(price, productId) {
  return price?.object === 'price' && price.livemode === true && price.active === true &&
    price.product === productId && price.currency === 'lkr' && price.unit_amount === baseMinor &&
    price.type === 'recurring' && price.billing_scheme === 'per_unit' && !price.transform_quantity &&
    price.recurring?.interval === 'month' && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' && !price.recurring.trial_period_days &&
    price.metadata?.market === 'LK' && price.metadata.pricing_version === pricingVersion;
}

// The operator tool only reads specific, validated resource IDs on Stripe.
async function readStripe(key, resource, fetchImpl) {
  const response = await fetchImpl(api + resource, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': '2026-09-30.endive' }
  });
  if (!response.ok) { throw new Error('provider_read_failed'); }
  return response.json();
}

function validBinding(key, accountId) {
  return /^rk_live_[a-zA-Z0-9]+$/.test(key || '') && /^acct_[a-zA-Z0-9]+$/.test(accountId || '');
}

export async function inspectLiveLkCatalog({ env = process.env, fetchImpl = fetch } = {}) {
  const key = env.STRIPE_LIVE_READ_ONLY_KEY || '';
  const accountId = env.QUIXO_LK_LIVE_ACCOUNT_ID || '';
  const productId = env.QUIXO_LK_LIVE_PRODUCT_ID || '';
  const priceId = env.QUIXO_LK_LIVE_PRICE_ID || '';
  const report = {
    account: 'not_checked', charges: 'not_checked', payouts: 'not_checked',
    product: 'not_checked', basePrice: 'not_checked', catalogVerified: false
  };
  if (!validBinding(key, accountId)) {
    report.account = 'live_restricted_key_and_expected_account_required';
    return report;
  }

  let stage = 'account';
  try {
    const account = await readStripe(key, 'account', fetchImpl);
    if (account?.object !== 'account' || account.id !== accountId) {
      report.account = 'account_mismatch';
      return report;
    }
    report.account = 'matched';
    report.charges = account.charges_enabled === true ? 'enabled' : 'unconfirmed';
    report.payouts = account.payouts_enabled === true ? 'enabled' : 'unconfirmed';

    stage = 'product';
    if (!/^prod_[a-zA-Z0-9]+$/.test(productId)) {
      report.product = 'approved_product_required';
      return report;
    }
    const product = await readStripe(key, 'products/' + productId, fetchImpl);
    if (product?.id !== productId || product.object !== 'product' ||
        product.livemode !== true || product.active !== true) {
      report.product = 'product_mismatch';
      return report;
    }
    report.product = 'matched';

    stage = 'basePrice';
    if (!/^price_[a-zA-Z0-9]+$/.test(priceId)) {
      report.basePrice = 'approved_price_required';
      return report;
    }
    const price = await readStripe(key, 'prices/' + priceId, fetchImpl);
    if (price?.id !== priceId || !matchesBasePrice(price, productId)) {
      report.basePrice = 'price_mismatch';
      return report;
    }
    report.basePrice = 'matched';
    report.catalogVerified = true;
  } catch {
    report[stage] = 'provider_read_failed';
  }
  return report;
}

// Verify a single authorized delivery. No acknowledgement, persistence or
// subscription mutation occurs, and the output contains no customer fields.
export async function inspectLiveDelivery({ env = process.env, body, fetchImpl = fetch, now } = {}) {
  const key = env.STRIPE_LIVE_READ_ONLY_KEY;
  const accountId = env.QUIXO_LK_LIVE_ACCOUNT_ID;
  const secret = env.STRIPE_LIVE_WEBHOOK_SECRET;
  if (!validBinding(key, accountId) || !secret || !env.STRIPE_DELIVERY_SIGNATURE) {
    return 'live_binding_and_signature_required';
  }
  let event;
  try {
    event = verifyLiveStripeDelivery({ body, signature: env.STRIPE_DELIVERY_SIGNATURE, secret, accountId, now });
  } catch { return 'signed_delivery_mismatch'; }
  try {
    const merchant = await readStripe(key, 'account', fetchImpl);
    if (merchant?.object !== 'account' || merchant.id !== accountId) { return 'account_mismatch'; }
    const saved = await readStripe(key, 'events/' + event.id, fetchImpl);
    if (saved?.id !== event.id || saved.object !== 'event' || saved.livemode !== true ||
        saved.type !== event.type || (saved.account ?? null) !== (event.account ?? null) ||
        saved.data?.object?.id !== event.data.object.id ||
        saved.data.object.object !== event.data.object.object) { return 'provider_event_mismatch'; }
    return 'matched';
  } catch { return 'provider_read_failed'; }
}

async function readDeliveryBody() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 256 * 1024) { throw new Error('Delivery exceeds the application webhook size limit.'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function lkLivePriceDraft(productId) {
  if (!/^prod_[a-zA-Z0-9]+$/.test(productId || '')) {
    throw new Error('Specify the approved live product ID for the local price draft.');
  }
  return {
    product: productId, currency: 'lkr', unit_amount: baseMinor,
    billing_scheme: 'per_unit', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    metadata: { market: 'LK', pricing_version: pricingVersion }
  };
}

// Match an independently authorized first invoice with its recorded workspace
// checkout. All resource IDs and the expected dwelling count come from the order.
export async function checkFirstLkInvoice({ env = process.env, fetchImpl = fetch } = {}) {
  const { QUIXO_LK_LIVE_CHECKOUT_ID: sessionId, QUIXO_LK_LIVE_INVOICE_ID: invoiceId,
    QUIXO_LK_ORDER_WORKSPACE: workspace, QUIXO_LK_ORDER_OPERATION: operation,
    QUIXO_LK_ORDER_QUANTITY: quantityText, QUIXO_LK_LIVE_PRICE_ID: priceId } = env;
  const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const quantity = Number(quantityText);
  const total = quantity * baseMinor;
  if (!/^cs_live_[A-Za-z0-9]+$/.test(sessionId || '') || !/^in_[A-Za-z0-9]+$/.test(invoiceId || '') ||
      !uuid.test(workspace || '') || !uuid.test(operation || '') || !/^[1-9]\d*$/.test(quantityText || '') ||
      !Number.isSafeInteger(total)) { return 'approved_checkout_invoice_and_order_required'; }
  const catalog = await inspectLiveLkCatalog({ env, fetchImpl });
  if (!catalog.catalogVerified) { return 'catalog_unverified'; }
  const read = path => readStripe(env.STRIPE_LIVE_READ_ONLY_KEY, path, fetchImpl);
  try {
    const session = await read('checkout/sessions/' + sessionId);
    if (session?.id !== sessionId || session.object !== 'checkout.session' || session.livemode !== true ||
        session.mode !== 'subscription' || session.status !== 'complete' || session.payment_status !== 'paid' ||
        session.metadata?.quixo_tenant?.toLowerCase() !== workspace.toLowerCase() ||
        session.metadata?.quixo_operation?.toLowerCase() !== operation.toLowerCase() ||
        !/^cus_[A-Za-z0-9]+$/.test(objectId(session.customer) || '') ||
        !/^sub_[A-Za-z0-9]+$/.test(objectId(session.subscription) || '') ||
        (session.invoice != null && objectId(session.invoice) !== invoiceId) ||
        session.currency !== 'lkr' || session.amount_subtotal !== total || session.amount_total !== total) {
      return 'checkout_mismatch';
    }
    const items = await read('checkout/sessions/' + sessionId + '/line_items');
    const item = items?.data?.[0];
    if (items?.has_more !== false || items.data?.length !== 1 || objectId(item?.price) !== priceId ||
        item.quantity !== quantity || item.amount_subtotal !== total || item.amount_total !== total) {
      return 'checkout_line_mismatch';
    }
    const invoice = await read('invoices/' + invoiceId);
    if (invoice?.id !== invoiceId || invoice.object !== 'invoice' || invoice.livemode !== true ||
        invoice.billing_reason !== 'subscription_create' || invoice.status !== 'paid' ||
        objectId(invoice.customer) !== objectId(session.customer) ||
        invoiceSubscription(invoice) !== objectId(session.subscription) ||
        invoice.currency !== 'lkr' || invoice.subtotal !== total || invoice.total !== total ||
        invoice.amount_due !== total || invoice.amount_paid !== total || invoice.amount_remaining !== 0) {
      return 'invoice_mismatch';
    }
    const line = invoice.lines?.data?.[0];
    if (invoice.lines?.has_more !== false || invoice.lines?.data?.length !== 1 ||
        objectId(line?.pricing?.price_details?.price) !== priceId || line.quantity !== quantity ||
        line.currency !== 'lkr' || line.amount !== total) { return 'invoice_line_mismatch'; }
    return 'matched';
  } catch { return 'provider_read_failed'; }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const action = process.argv[2] || '--inspect';
  if (action === '--price-draft' && process.argv.length === 3) {
    // This is a local preview. There is deliberately no provider write command.
    console.log(JSON.stringify(lkLivePriceDraft(process.env.QUIXO_LK_LIVE_PRODUCT_ID), null, 2));
  } else if (action === '--verify-delivery' && process.argv.length === 3) {
    const delivery = await inspectLiveDelivery({ body: await readDeliveryBody() });
    console.log(JSON.stringify({ delivery }));
    if (delivery !== 'matched') { process.exitCode = 1; }
  } else if (action === '--verify-first-invoice' && process.argv.length === 3) {
    const firstInvoice = await checkFirstLkInvoice();
    console.log(JSON.stringify({ firstInvoice }));
    if (firstInvoice !== 'matched') { process.exitCode = 1; }
  } else if (action === '--inspect' && process.argv.length <= 3) {
    const report = await inspectLiveLkCatalog();
    console.log(JSON.stringify(report, null, 2));
    if (!report.catalogVerified || report.charges !== 'enabled' || report.payouts !== 'enabled') {
      process.exitCode = 1;
    }
  } else {
    console.error('Use --inspect, --price-draft, --verify-delivery or --verify-first-invoice.');
    process.exitCode = 2;
  }
}
