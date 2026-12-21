import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
mkdirSync('.tmp/print-wizard-review', { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const errors = [];
async function capture(page, name) {
  await page.locator('.print-wizard img').evaluateAll(images => images.forEach(image => image.loading = 'eager'));
  await page.waitForFunction(() => [...document.querySelectorAll('.print-wizard img')].filter(image => image.getBoundingClientRect().width > 0).every(image => image.complete && image.naturalWidth > 0));
  assert(await page.evaluate(width => document.documentElement.scrollWidth <= width + 1, page.viewportSize().width), `${name}: horizontal overflow`);
  const bounds = await page.locator('main').evaluate(main => ({ right: main.getBoundingClientRect().right, viewport: document.documentElement.clientWidth }));
  assert(Math.abs(bounds.right - bounds.viewport) < 2, `${name}: page does not reach the scrollbar edge`);
  await page.screenshot({ path: `.tmp/print-wizard-review/${name}.png`, fullPage: true });
}
try {
  for (const [device, viewport, mobile] of [['desktop', { width: 1920, height: 1100 }, false], ['mobile', { width: 390, height: 844 }, true]]) {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    await context.route('**/*', route => ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto('http://localhost:5173/jazz/prints');
    await page.getByRole('button', { name: 'Choose Local sample artwork 1', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Choose Local sample artwork 3', exact: true }).count(), 0);
    assert.equal(await page.getByText(/Browse WHCC display examples/).count(), 0);
    await capture(page, `public-gallery-${device}`);
    await page.getByRole('button', { name: 'Choose Local sample artwork 1', exact: true }).click();
    await page.getByRole('button', {name:/^Photo print/}).click();
    const sizes = page.getByRole('group', {name:/^Size/});
    for (const finish of ['Semi-Gloss', 'Matte']) {
      await page.getByRole('button', {name:finish, exact:true}).click();
      assert.deepEqual(await sizes.getByRole('button').allTextContents(), ['5×7','8×10','11×14','16×20']);
    }
    const compare = page.getByRole('button', { name: 'Compare finishes', exact: true });
    await compare.click();
    const comparison = page.getByRole('dialog', { name: 'Compare paper finishes' });
    assert.deepEqual(await comparison.locator('figure strong').allTextContents(), ['Semi-Gloss', 'Matte']);
    await page.keyboard.press('Escape');
    assert.equal(await compare.evaluate(button => button === document.activeElement), true);
    const paper = page.locator('.print-wizard__stage .print-mockup--photograph');
    await sizes.getByRole('button', {name:'8×10'}).click();
    const smaller = await paper.boundingBox();
    await sizes.getByRole('button', {name:'16×20'}).click();
    const larger = await paper.boundingBox();
    assert.equal(larger.width, smaller.width);
    assert.equal(larger.height, smaller.height);
    assert.equal(await paper.locator('img').evaluate(img => getComputedStyle(img).objectFit), 'contain');
    for (const [name, type] of [[/^Metal print/, 'metal-print'], [/^Fine art print/, 'fine-art-print'], [/^Wood print/, 'wood-print']]) {
      await page.getByRole('button', {name:/Back to print types/}).click();
      await page.getByRole('button', {name}).click();
      const surface = page.locator(`[data-view="${type}"] .print-mockup__surface`);
      await surface.locator('img').evaluate(img => img.decode());
      const before = await surface.boundingBox();
      await sizes.getByRole('button', {name:'16×20'}).click();
      const after = await surface.boundingBox();
      assert(Math.abs(before.width - after.width) < 0.01);
      assert(Math.abs(before.height - after.height) < 0.01);
      await page.getByRole('button', {name:'Print preview',exact:true}).click();
      await page.getByRole('button', {name:'Material preview',exact:true}).click();
      await capture(page, `public-${type}-${device}`);
    }
    await page.getByRole('button', {name:/Back to print types/}).click();
    await page.getByRole('button', { name: /^Framed print/ }).click();
    assert.equal(await page.locator('.print-wizard__stage .print-mockup').getAttribute('data-product'), 'framed-print');
    assert.match(await page.locator('.print-wizard__configuration').innerText(), /\$75\.00/);
    assert.equal(await page.getByText(/Browse WHCC display examples/).count(), 0);
    await capture(page, `public-frame-${device}`);
    await page.getByRole('button', {name:'Print preview', exact:true}).click();
    assert.equal(await page.locator('.print-wizard__stage .print-mockup').getAttribute('data-view'), 'product');
    await capture(page, `public-product-${device}`);
    await page.getByRole('button', {name:'16×20', exact:true}).click();
    assert.equal(await page.getByRole('button', { name: '16×20', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', {name:'Framed preview', exact:true}).click();
    const stage = page.locator('.print-wizard__stage');
    const scene = await stage.locator('.print-mockup__rim').evaluate(el => getComputedStyle(el).borderImageSource);
    const frame = stage.locator('.print-mockup__rim');
    const initial = await frame.boundingBox();
    for (const size of ['5×7', '8×10', '16×20']) {
      await page.getByRole('button', {name:size, exact:true}).click();
      const current = await frame.boundingBox();
      assert.equal(current.width, initial.width);
      assert.equal(current.height, initial.height);
      assert.equal(await stage.locator('.print-mockup').getAttribute('data-view'), 'room');
      assert.equal(await stage.locator('.print-mockup__rim').evaluate(el => getComputedStyle(el).borderImageSource), scene);
    }
    await page.getByRole('button', {name:'5×7', exact:true}).click();
    await page.getByRole('button', {name:'Walnut frame',exact:true}).click();
    assert(await page.getByRole('button', { name: '5×7', exact: true }).isDisabled());
    assert(await page.getByRole('button', { name: '11×14', exact: true }).isDisabled());
    await page.getByRole('button', {name:'16×20',exact:true}).click();
    assert.equal(await page.getByRole('button', { name: 'Walnut frame', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('.print-wizard__configuration').innerText(), /\$160\.00/);
    const rim = await stage.locator('.print-mockup__rim').boundingBox();
    assert(rim.width > rim.height);
    await capture(page, `public-wall-${device}`);
    await page.getByRole('button', { name: 'Review this print', exact: true }).click();
    assert(await page.getByRole('button', { name: 'Ordering coming soon' }).isDisabled());
    await page.getByRole('button', { name: 'Change size or finish' }).click();
    await page.getByRole('button', {name:/Back to print types/}).click();
    await page.getByRole('button', { name: /^Canvas wrap/ }).click();
    assert.equal(await page.locator('.print-wizard__stage .print-mockup').getAttribute('data-product'), 'canvas-wrap');
    assert(await page.locator('[data-view=canvas] .print-mockup__canvas span img').isVisible());
    assert(await page.getByRole('button', { name: '16×20', exact: true }).getAttribute('aria-pressed') === 'true');
    await context.close();
    console.log(`${device}: photo-first public print shop, six mockup families and prices passed. page reaches viewport edge.`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
