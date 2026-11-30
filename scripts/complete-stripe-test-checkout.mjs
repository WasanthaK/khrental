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

const waitForFillAnywhere = async (page, selectors, value) => {
  const deadline = Date.now() + 30000;
  do {
    if (await fillAnywhere(page, selectors, value)) {return true;}
    await delay(100);
  } while (Date.now() < deadline);
  return false;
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
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => {
    const style = getComputedStyle(button);
    const visibleButton = style.visibility !== 'hidden' && style.display !== 'none' &&
      button.getBoundingClientRect().width > 0 && button.getBoundingClientRect().height > 0;
    const label = `${button.dataset.testid || ''} ${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`.trim();
    return visibleButton && !button.disabled &&
      (button.dataset.testid === 'hosted-payment-submit-button' ||
        /^(pay|subscribe|start trial|confirm|complete purchase)(\b|\s)/i.test(label));
  }), {timeout: 30000, polling: 100});
  const buttons = await page.$$('button');
  for (const button of buttons) {
    const matches = await button.evaluate(candidate => {
      const style = getComputedStyle(candidate);
      const visibleButton = style.visibility !== 'hidden' && style.display !== 'none' &&
        candidate.getBoundingClientRect().width > 0 && candidate.getBoundingClientRect().height > 0;
      const label = `${candidate.dataset.testid || ''} ${candidate.getAttribute('aria-label') || ''} ${candidate.textContent || ''}`.trim();
      return visibleButton && !candidate.disabled &&
        (candidate.dataset.testid === 'hosted-payment-submit-button' ||
          /^(pay|subscribe|start trial|confirm|complete purchase)(\b|\s)/i.test(label));
    });
    if (matches) {return button;}
  }
  throw new Error('Stripe Checkout action was not available');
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

    await fillAnywhere(page, ['input[name="email"]', 'input[autocomplete="email"]'],
      'r5-row39-checkout@example.invalid');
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
    for (const selector of ['input[name="billingPostalCode"]', 'input[name="billingAddressPostalCode"]',
      'input[autocomplete="postal-code"]']) {
      if (await fillAnywhere(page, [selector], '42424')) {break;}
    }

    // Stripe's hosted Checkout does not promise a stable `type=submit`
    // attribute. Prefer its test id, then the visible localized action text.
    // The function clicks once, so waiting for the success redirect cannot
    // replay a payment.
    // Use Puppeteer's trusted mouse input. Calling DOM `click()` can leave the
    // hosted payment form on-page without submitting it.
    const submit = await findSubmit(page);
    await submit.click();
    await page.waitForFunction(() => location.hostname !== 'checkout.stripe.com', {timeout: 15000}).catch(() => null);
    if (new URL(page.url()).hostname === 'checkout.stripe.com') {
      const errors = await page.$$eval('[role="alert"], .FieldError, [data-testid*="error"]', elements =>
        [...new Set(elements.map(element => element.textContent?.trim()).filter(Boolean))].slice(0, 5));
      assert.deepEqual(errors, [], `Stripe Checkout validation failed: ${errors.join(' | ')}`);
      await page.waitForFunction(() => location.hostname !== 'checkout.stripe.com', {timeout: 75000});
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
