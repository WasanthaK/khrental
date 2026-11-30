import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import {setTimeout as delay} from 'node:timers/promises';

const visible = async (page, selector) => page.$eval(selector, element => {
  const style = getComputedStyle(element);
  return style.visibility !== 'hidden' && style.display !== 'none' && !element.disabled;
}).catch(() => false);

const fill = async (page, selector, value) => {
  if (!await visible(page, selector)) {return false;}
  await page.click(selector, {clickCount: 3});
  await page.type(selector, value, {delay: 10});
  return true;
};

const fillAnywhere = async (page, selectors, value) => {
  for (const frame of page.frames()) {
    for (const selector of selectors) {
      if (await fill(frame, selector, value)) {return true;}
    }
  }
  return false;
};

const fillAllAnywhere = async (page, selectors, value) => {
  let filled = 0;
  for (const frame of page.frames()) {
    for (const selector of selectors) {
      if (await fill(frame, selector, value)) {filled += 1;}
    }
  }
  return filled;
};

const waitForFillAnywhere = async (page, selectors, value) => {
  const deadline = Date.now() + 30000;
  do {
    if (await fillAnywhere(page, selectors, value)) {return true;}
    await delay(100);
  } while (Date.now() < deadline);
  return false;
};

const optOutOfLinkSave = async page => {
  for (const frame of page.frames()) {
    const checkbox = await frame.$('input[type="checkbox"]');
    if (!checkbox) {continue;}
    const state = await checkbox.evaluate(candidate => ({
      checked: candidate.checked,
      label: [candidate.getAttribute('aria-label'),
        ...Array.from(candidate.labels || [], label => label.textContent)]
        .filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim()
    }));
    if (!/(save|securely|one.?click|link)/i.test(state.label)) {continue;}
    if (state.checked) {await checkbox.click();}
    return {present: true, disabled: state.checked, label: state.label};
  }
  return {present: false, disabled: false, label: null};
};

const selectIfVisible = async (page, selector, value) => {
  if (!await visible(page, selector)) {return false;}
  await page.select(selector, value);
  return true;
};

const selectAnywhere = async (page, selectors, value) => {
  for (const frame of page.frames()) {
    for (const selector of selectors) {
      if (await selectIfVisible(frame, selector, value)) {return true;}
    }
  }
  return false;
};

const findSubmit = async page => {
  const deadline = Date.now() + 30000;
  do {
    // Prefer Stripe's specific hosted submit control across every frame. Only
    // use semantic text as a fallback, and never mistake a wallet launcher
    // such as "Pay with Link" for the final card-payment action.
    for (const preferred of [true, false]) {
      for (const frame of page.frames()) {
        const buttons = await frame.$$('button');
        for (const button of buttons) {
          const matches = await button.evaluate((candidate, preferTestId) => {
            const style = getComputedStyle(candidate);
            const visibleButton = style.visibility !== 'hidden' && style.display !== 'none' &&
              candidate.getBoundingClientRect().width > 0 && candidate.getBoundingClientRect().height > 0;
            const label = `${candidate.getAttribute('aria-label') || ''} ${candidate.innerText || ''}`
              .replace(/\s+/g, ' ').trim();
            if (!visibleButton || candidate.disabled) {return false;}
            if (preferTestId) {return candidate.dataset.testid === 'hosted-payment-submit-button';}
            // A payment-method accordion can itself be a large button whose
            // descendant text begins with "Pay" and contains wallet launchers.
            // It is not the form action. Stripe's card action remains a submit
            // button even when the hosted test id is absent.
            return candidate.type === 'submit' && !/\bpay with\b/i.test(label) &&
              /^(pay|subscribe|start trial|confirm|complete purchase)(?:\b|\s)/i.test(label);
          }, preferred);
          if (matches) {return button;}
        }
      }
    }
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('Stripe Checkout action was not available');
};

const checkoutErrors = async page => {
  const errors = [];
  for (const frame of page.frames()) {
    try {
      const found = await frame.$$eval(
        '[role="alert"], .FieldError, [data-testid*="error"], [aria-invalid="true"]',
        elements => elements.map(element => element.textContent?.trim() || element.getAttribute('aria-label') ||
          element.getAttribute('aria-errormessage')).filter(Boolean));
      errors.push(...found);
    } catch (error) {
      // A successful provider submission can redirect while the fallback
      // validation scan is selecting or reading a hosted iframe. That
      // navigation is success progress, not a validation error; the caller
      // still verifies the authoritative Checkout session before acceptance.
      if (/Execution context was destroyed|Cannot find context|detached Frame|Target closed|failed to find element matching selector/i.test(error.message)) {
        continue;
      }
      throw error;
    }
  }
  return [...new Set(errors)].slice(0, 5);
};

export async function completeStripeTestCheckout(checkoutUrl) {
  const url = new URL(checkoutUrl);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'checkout.stripe.com');
  assert.match(url.pathname + url.search, /cs_test_/i, 'Only a Stripe test Checkout session may be automated');

  const browser = await puppeteer.launch({headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox']});
  try {
    const page = await browser.newPage();
    await page.setViewport({width: 1280, height: 960});
    await page.goto(url.href, {waitUntil: 'networkidle2', timeout: 60000});

    // The isolated customer already supplies a unique RFC-valid reserved email.
    // Re-typing it here starts Stripe Link identity lookup and can replace the
    // required hosted telephone control while Puppeteer is targeting it.
    assert.equal(await waitForFillAnywhere(page,
      ['input[name="cardNumber"]', 'input[name="cardnumber"]', 'input[autocomplete="cc-number"]'],
      '4242424242424242'), true);
    assert.equal(await waitForFillAnywhere(page,
      ['input[name="cardExpiry"]', 'input[name="exp-date"]', 'input[autocomplete="cc-exp"]'], '1234'), true);
    assert.equal(await waitForFillAnywhere(page,
      ['input[name="cardCvc"]', 'input[name="cvc"]', 'input[autocomplete="cc-csc"]'], '123'), true);
    await fillAnywhere(page, ['input[name="billingName"]', 'input[autocomplete="cc-name"]'],
      'R5 Row 39 Sandbox');
    await selectAnywhere(page, ['select[name="billingCountry"]', 'select[autocomplete="country"]'], 'US');
    assert.ok(await fillAllAnywhere(page, ['input[name="billingPostalCode"]',
      'input[name="billingAddressPostalCode"]', 'input[name="postalCode"]',
      'input[name="addressPostalCode"]', 'input[autocomplete="postal-code"]',
      'input[autocomplete="billing postal-code"]'], '42424'));
    const linkSave = await optOutOfLinkSave(page);
    console.log('R5_ROW39_LINK_SAVE=' + JSON.stringify(linkSave));
    if (!linkSave.present) {
      assert.equal(await waitForFillAnywhere(page,
        ['input[name="phone"]', 'input[name*="phone" i]', 'input[type="tel"]',
          'input[autocomplete^="tel"]', 'input[inputmode="tel"]', 'input[aria-label*="phone" i]',
          'input[aria-label*="mobile" i]', 'input[placeholder*="phone" i]',
          'input[placeholder*="mobile" i]'], '+14155552671'), true);
    }

    // Stripe's hosted Checkout does not promise a stable `type=submit`
    // attribute. Prefer its test id, then the visible localized action text.
    // The function clicks once, so waiting for the success redirect cannot
    // replay a payment.
    // Use Puppeteer's trusted mouse input. Calling DOM `click()` can leave the
    // hosted payment form on-page without submitting it.
    const submit = await findSubmit(page);
    const submitContract = await submit.evaluate(button => ({testId: button.dataset.testid || null,
      label: `${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`.trim()}));
    console.log('R5_ROW39_CHECKOUT_ACTION=' + JSON.stringify(submitContract));
    await submit.click();
    await page.waitForFunction(() => location.hostname !== 'checkout.stripe.com', {timeout: 15000}).catch(() => null);
    if (new URL(page.url()).hostname === 'checkout.stripe.com') {
      const errors = await checkoutErrors(page);
      assert.deepEqual(errors, [], `Stripe Checkout validation failed: ${errors.join(' | ')}`);
      // Checkout can complete before its hosted page redirects. The caller
      // immediately polls the authoritative session and requires `complete`
      // plus `paid`; do not issue a second click while waiting for that state.
      console.log('R5_ROW39_HOSTED_CHECKOUT=SUBMITTED_PROVIDER_READBACK_REQUIRED');
      return;
    }
    assert.notEqual(new URL(page.url()).hostname, 'checkout.stripe.com', 'Stripe Checkout did not return after payment');
    console.log('R5_ROW39_HOSTED_CHECKOUT=PASS');
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await completeStripeTestCheckout(process.env.R5_ROW39_CHECKOUT_URL);
}
