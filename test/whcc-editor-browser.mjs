
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 940 } });
const callbackOrigin = process.env.WHCC_EDITOR_CALLBACK_ORIGIN || 'https://127.0.0.1:3443';
let completionUrl;
await context.route(callbackOrigin + '/api/prints/editor-return?**', async route => {
  const callback = new URL(route.request().url());
  if (!callback.searchParams.has('cancel')) {
    completionUrl = callback;
    const wrongItem = new URL(callback);
    wrongItem.searchParams.set('item', 'unrelated-item');
    assert.equal((await context.request.get(wrongItem.href, { maxRedirects: 0 })).status(), 410);
  }
  await route.continue();
});
try {
  const page = await context.newPage();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.hostname === 'localhost' && url.pathname.includes('/content/prints/editor')) {
      console.log(response.request().method(), 'editor API', response.status());
    }
  });
  await page.goto('http://localhost:5173/jazz/prints');
  const photos = page.getByRole('button', { name: /^Choose Local sample artwork/ });
  const photoTitle = (await photos.first().getAttribute('aria-label')).replace(/^Choose /, '');
  const otherTitle = (await photos.nth(1).getAttribute('aria-label')).replace(/^Choose /, '');
  async function selectPrint(index = 0) {
    await photos.nth(index).click();
    await page.locator('.print-wizard__types button').filter({ hasText: /^Photo Print/ }).click();
    await page.getByRole('heading', { name: 'Loading your photo editor…' }).waitFor();
    await page.getByRole('region', { name: 'Photo editor' }).getByRole('img').waitFor();
    await page.getByRole('button', { name: 'Add to cart', exact: true }).waitFor({ timeout: 60000 });
    await page.waitForFunction(() => Array.from(document.images).some(image =>
      image.alt === 'move artwork' && image.complete && image.naturalWidth > 0), undefined, { timeout: 15000 });
  }
  await selectPrint();
  const sizeControl = page.getByRole('button', { name: /^Change Size/ }).first();
  await sizeControl.click();
  await page.getByText('5×7', { exact: true }).first().click();
  await page.getByTestId('close-drawer-button-size').click();
  await page.getByText('Deep Matte', { exact: true }).click();
  await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  const cart = page.getByRole('region', { name: 'Print cart' });
  const first = cart.getByRole('listitem').filter({ hasText: photoTitle });
  await first.waitFor({ timeout: 70000 });
  assert.match(await first.innerText(), /5×7/);
  assert.match(await first.innerText(), /paper\s*[·]?\s*Matte/i);
  assert(completionUrl);
  assert.equal((await context.request.get(completionUrl.href, { maxRedirects: 0 })).status(), 410, 'Editor return must be single-use');
  const originalDesign = completionUrl.searchParams.get('session');
  const edit = first.getByRole('button', { name: 'Edit print: ' + photoTitle, exact: true });
  await edit.click();
  const saveEdit = page.getByRole('button', { name: 'Save to cart', exact: true });
  await saveEdit.waitFor({ timeout: 60000 });
  assert.match(await sizeControl.innerText(), /5×7/);
  await sizeControl.click();
  await page.getByText('8×10', { exact: true }).first().click();
  await page.getByTestId('close-drawer-button-size').click();
  await saveEdit.click();
  await edit.waitFor({ timeout: 70000 });
  assert.match(await first.innerText(), /8×10/);
  assert.match(await first.innerText(), /paper\s*[·]?\s*Matte/i);
  assert.equal(completionUrl.searchParams.get('session'), originalDesign);
  assert.equal(await cart.getByRole('listitem').count(), 1);
  await edit.click();
  await page.getByRole('button', { name: 'Back to cart', exact: true }).first().click();
  await first.getByText('Finish editing this print to continue.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Continue to shipping' }).count(), 0);
  await edit.click();
  await saveEdit.click();
  await page.getByRole('link', { name: 'Continue to shipping' }).waitFor({ timeout: 70000 });
  await page.getByRole('link', { name: 'Back', exact: true }).click();
  await page.getByRole('link', { name: 'Cart (1)', exact: true }).waitFor();
  await selectPrint(1);
  await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  const second = cart.getByRole('listitem').filter({ hasText: otherTitle });
  await second.waitFor({ timeout: 70000 });
  assert(await first.isVisible());
  await page.reload();
  await second.waitFor({ timeout: 70000 });
  assert(await first.isVisible());
  assert.equal(await cart.getByRole('listitem').count(), 2);
  await page.getByRole('link', { name: 'Continue to shipping', exact: true }).click();
  await page.getByRole('heading', { name: 'Checkout', exact: true }).waitFor({ timeout: 60000 });
  const brand = page.getByRole('button', { name: 'Jazzr', exact: true });
  await brand.click();
  const exit = page.getByRole('dialog', { name: 'Leave checkout?' });
  await exit.waitFor();
  assert.equal(new URL(await exit.getByRole('link', { name: 'Leave checkout', exact: true }).getAttribute('href')).pathname, '/jazz/');
  await exit.getByRole('button', { name: 'Stay in checkout' }).click();
  await exit.waitFor({ state: 'hidden' });
  assert(await page.getByText(photoTitle + ' · Photo Print', { exact: true }).isVisible());
  assert(await page.getByText(otherTitle + ' · Photo Print', { exact: true }).isVisible());
  assert.equal(await page.getByLabel('Street address', { exact: true }).isVisible(), false);
  await page.getByLabel('Full name', { exact: true }).fill('Test Customer');
  await page.getByLabel('Email', { exact: true }).fill('print-test@example.com');
  await page.getByRole('button', { name: 'Continue to delivery' }).click();
  assert(await page.getByLabel('Apartment or suite (optional)').isVisible());
  for (const [label, value] of [['Street address', '1 Government Drive'],
    ['City', 'Saint Louis'], ['ZIP', '63110']]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.locator('select[name="state"]').selectOption('MO');
  await page.getByRole('button', { name: 'Test mode · No payment', exact: true }).waitFor({ timeout: 45000 });
  assert(await page.locator('dl').getByText('Shipping', { exact: true }).isVisible());
  assert.equal(await page.getByRole('button', { name: 'Continue to payment', exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Street address', { exact: true }).inputValue(), '1 Government Drive');
  await page.getByRole('link', { name: 'Back to cart', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/jazz/prints');
  await page.getByRole('link', { name: 'Cart (2)', exact: true }).waitFor();
  await selectPrint();
  await page.getByRole('button', { name: 'Back to Jazzr', exact: true }).first().click();
  await page.getByRole('link', { name: 'Cart (2)', exact: true }).click();
  await second.getByRole('button', { name: 'Remove ' + otherTitle, exact: true }).click();
  await first.waitFor();
  assert.equal(await cart.getByRole('listitem').count(), 1);
  console.log('WHCC saves, reopening, Continue shopping, cart reload, combined shipping quote, cancel, and removal passed.');
} finally {
  await browser.close();
}
