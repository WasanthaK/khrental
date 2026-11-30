import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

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

    await fill(page, 'input[name="email"]', 'r5-row39-checkout@example.invalid');
    const enteredCard = await fill(page, 'input[name="cardNumber"]', '4242424242424242');
    if (enteredCard) {
      assert.equal(await fill(page, 'input[name="cardExpiry"]', '1234'), true);
      assert.equal(await fill(page, 'input[name="cardCvc"]', '123'), true);
      await fill(page, 'input[name="billingName"]', 'R5 Row 39 Sandbox');
    }

    // Stripe's hosted Checkout does not promise a stable `type=submit`
    // attribute. Prefer its test id, then the visible localized action text.
    // The function clicks once and returns immediately, so it cannot replay a
    // payment while waiting for the success redirect.
    await page.waitForFunction(() => {
      const candidate = [...document.querySelectorAll('button')].find(button => {
        const style = getComputedStyle(button);
        const visibleButton = style.visibility !== 'hidden' && style.display !== 'none' &&
          button.getBoundingClientRect().width > 0 && button.getBoundingClientRect().height > 0;
        const label = `${button.dataset.testid || ''} ${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`.trim();
        return visibleButton && !button.disabled &&
          (button.dataset.testid === 'hosted-payment-submit-button' ||
            /^(pay|subscribe|start trial|confirm|complete purchase)(\b|\s)/i.test(label));
      });
      if (!candidate) {return false;}
      candidate.click();
      return true;
    }, {timeout: 30000, polling: 100});
    await page.waitForFunction(() => location.hostname !== 'checkout.stripe.com', {timeout: 90000});
    assert.notEqual(new URL(page.url()).hostname, 'checkout.stripe.com', 'Stripe Checkout did not return after payment');
    console.log('R5_ROW39_HOSTED_CHECKOUT=PASS');
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await completeStripeTestCheckout(process.env.R5_ROW39_CHECKOUT_URL);
}
