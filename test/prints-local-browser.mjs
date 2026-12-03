import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client'), { PrismaPg } = require('@prisma/adapter-pg');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dbUrl = new URL(process.env.DATABASE_URL || '');
assert(['localhost', '127.0.0.1'].includes(dbUrl.hostname) && dbUrl.pathname === '/jazz_showrunner_local', 'Local fixture database required');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const admin = 'http://localhost:3100', site = 'http://localhost:5173/jazz/';
const access = await db.portfolioGalleryAccess.findUniqueOrThrow({ where: { id: 'print-local-access' } });
const offer = await db.printArtwork.findUniqueOrThrow({ where: { id: 'print-local-art-0' } });
const plan = await db.galleryPrintPlan.findUniqueOrThrow({ where: { galleryId: 'print-local-gallery' } });
assert.equal(await db.whccConnection.count({ where: { siteId: access.siteId } }), 0, 'Start with WHCC disconnected; never replace an existing key for tests');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const captures = '.tmp/prints-review'; mkdirSync(captures, { recursive: true });
const errors = [], external = [];
async function ready(page, url) { await page.bringToFront(); await page.goto(url); await page.locator('main').waitFor(); }
async function screenshot(page, name) {
  await page.screenshot({ path: `${captures}/${name}.png`, fullPage: true });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: horizontal overflow`);
}
async function dismissNotices(page) {
  const buttons = page.locator('.admin-notification-dismiss');
  // A toast can expire between counting and clicking; dismissal is optional.
  for (let count = await buttons.count(); count > 0; count--) await buttons.last().click({ timeout: 3000 }).catch(() => {});
}
try {
  for (const [device, viewport, mobile] of [['desktop', { width: 1440, height: 1000 }, false], ['mobile', { width: 390, height: 844 }, true]]) {
    if (process.env.PRINT_TEST_DEVICE && process.env.PRINT_TEST_DEVICE !== device) continue;
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    await context.route('**/*', route => { const url = new URL(route.request().url()); if (!['localhost', '127.0.0.1'].includes(url.hostname)) { external.push(url.hostname); return route.abort(); } return route.continue(); });
    const page = await context.newPage(), publicPage = await context.newPage();
    await ready(page, `${admin}/admin/modules/settings/whcc`);
    assert(page.url().includes('/admin/login'), 'WHCC settings require authentication');
    await page.getByLabel('Username').fill(process.env.ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(process.env.ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => !url.pathname.includes('/login'));

    await ready(publicPage, `${site}prints`);
    await publicPage.getByRole('button', { name: 'Choose Local sample artwork 1', exact: true }).waitFor();
    assert.equal(await publicPage.getByRole('button', { name: 'Choose Local sample artwork 3', exact: true }).count(), 0);
    await publicPage.getByRole('button', {name:'Choose Local sample artwork 1',exact:true}).click();
    await publicPage.getByRole('button', {name:/^Photo print/}).click();
    await publicPage.getByRole('button', {name:'8\u00d710',exact:true}).click();
    assert.match(await publicPage.locator('.print-wizard__configuration').innerText(), /\$25\.00/);
    await publicPage.getByRole('button', {name:'Review this print',exact:true}).click();
    assert(await publicPage.getByRole('button', { name: 'Ordering coming soon' }).isDisabled());

    await ready(page, `${admin}/admin/modules/content/prints`);
    console.log(`${device}: checking artwork publication`);
    await page.getByRole('button', { name: 'Edit Local sample artwork 1', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Storefront position').fill('7');
    await dialog.getByLabel('Published on the public Prints page').uncheck();
    await dialog.getByRole('button', { name: 'Save artwork', exact: true }).click();
    await page.getByText('Artwork saved as unpublished.', { exact: true }).waitFor();
    assert.equal((await db.printArtwork.findUniqueOrThrow({ where: { id: offer.id } })).published, false);
    await dismissNotices(page);
    await publicPage.reload(); await publicPage.getByRole('button', { name: 'Choose Local sample artwork 2', exact: true }).waitFor();
    assert.equal(await publicPage.getByRole('button', { name: 'Choose Local sample artwork 1', exact: true }).count(), 0);
    await ready(page, `${admin}/admin/modules/content/prints`);
    await page.getByRole('button', { name: 'Edit Local sample artwork 1', exact: true }).click();
    await dialog.getByLabel('Published on the public Prints page').check();
    await dismissNotices(page);
    await dialog.getByRole('button', { name: 'Save artwork', exact: true }).click();
    await page.getByText('Artwork published to Prints.', { exact: true }).waitFor();
    await publicPage.reload(); await publicPage.getByRole('button', { name: 'Choose Local sample artwork 1', exact: true }).waitFor();
    await publicPage.getByRole('button', {name:'Choose Local sample artwork 1',exact:true}).click();
    await publicPage.getByRole('button', {name:/^Photo print/}).click();
    assert.equal((await db.printArtwork.findUniqueOrThrow({ where: { id: offer.id } })).sortOrder, 7);
    await screenshot(publicPage, `public-verified-${device}`);
    const publicKey = await db.siteApiKey.findUniqueOrThrow({ where: { id: 'print-local-public-key' } });
    const readCollection = async () => (await (await context.request.get(`${admin}/api/public/v1/content/prints`, { headers: { Origin: 'http://localhost:5173', 'X-Showrunner-Key': publicKey.publicKey } })).json()).data;
    // A formerly public asset must disappear as soon as it is linked to private client delivery.
    await db.portfolioGalleryItem.create({ data: { id: 'print-local-privacy-check', galleryId: plan.galleryId, mediaAssetId: offer.mediaAssetId, title: 'Privacy fixture' } });
    try { assert(!(await readCollection()).artworks.some(row => row.id === offer.id), 'Private client associations must hide public offers'); }
    finally { await db.portfolioGalleryItem.delete({ where: { id: 'print-local-privacy-check' } }); }
    // Repeat the same server validation failure inside the native dialog.
    await ready(page, `${admin}/admin/modules/content/prints`);
    await page.getByRole('button', { name: 'Edit Local sample artwork 1', exact: true }).click();
    await dismissNotices(page);
    await dialog.locator('input[name="revision"]').evaluate(input => input.value = "-1");
    for (let attempt = 0; attempt < 2; attempt++) {
      await dialog.getByRole('button', { name: 'Save artwork', exact: true }).click();
      await dialog.getByText('Artwork was not saved. Reload to check availability or changes in another window.', { exact: true }).waitFor();
      await screenshot(page, `artwork-error-${device}-${attempt}`);
      await dismissNotices(page);
    }
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();

    await ready(page, `${admin}/admin/modules/settings/whcc`);
    console.log(`${device}: checking WHCC fixtures`);
    await page.getByRole('button', { name: 'Connect WHCC', exact: true }).click();
    await dialog.getByRole('button', {name:'Next'}).click();
    await dialog.getByLabel('WHCC test API key').fill('temporary-demo-string');
    await dialog.getByRole('button', {name:'Next'}).click();
    await dialog.getByText('Entered', {exact:true}).waitFor();
    assert(!(await dialog.innerText()).includes('temporary-demo-string'));
    await dialog.getByRole('button', {name:'Close dialog'}).click();
    await page.getByRole('button', {name:'Local test fixtures'}).click();
    for (let attempt = 0; attempt < 2; attempt++) {
      await dialog.getByRole('button', { name: 'Simulate rejected connection' }).click();
      await dialog.getByText(/Could not verify or change WHCC test access/).waitFor();
      assert.equal(await db.whccConnection.count({ where: { siteId: access.siteId } }), 0);
      await dismissNotices(page);
    }
    await dialog.getByRole('button', { name: 'Simulate successful connection' }).click();
    await dialog.getByText('Mock WHCC test connected. No request was sent to WHCC.', { exact: true }).waitFor();
    assert.equal(await dialog.locator('input[type=password]').count(), 0);
    const connection = await db.whccConnection.findUniqueOrThrow({ where: { siteId: access.siteId } });
    assert(connection.mocked && connection.encryptedKey.startsWith('v1:'));
    assert(!(await page.content()).includes(connection.encryptedKey));
    await screenshot(page, `whcc-connected-${device}`);
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('button', { name: 'Local test fixtures' }).click();
    await dialog.getByRole('button', { name: 'Simulate rejected connection' }).click();
    await dialog.getByText(/Could not verify or change WHCC test access/).waitFor();
    assert.equal((await db.whccConnection.findUniqueOrThrow({ where: { siteId: access.siteId } })).encryptedKey, connection.encryptedKey);
    await dismissNotices(page);
    await dialog.getByRole('button', { name: 'Simulate successful connection' }).click();
    await dialog.getByText('Mock WHCC test connected. No request was sent to WHCC.', { exact: true }).waitFor();
    const replacement = await db.whccConnection.findUniqueOrThrow({ where: { siteId: access.siteId } });
    assert(replacement.encryptedKey !== connection.encryptedKey, 'Replacement must rotate the encrypted credential');
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect WHCC' }).click();
    await page.getByText('WHCC disconnected. The stored key was removed.', { exact: true }).waitFor();
    assert.equal(await db.whccConnection.count({ where: { siteId: access.siteId } }), 0);
    await screenshot(page, `whcc-disconnected-${device}`);

    await db.galleryPrintPlan.update({ where: { galleryId: plan.galleryId }, data: { selections: [], revision: { increment: 1 } } });
    await ready(page, `${admin}/proofs/${access.accessToken}`);
    console.log(`${device}: checking client print choices`);
    await page.getByRole('button', {name:'Print Shop',exact:true}).click();
    await page.getByRole('button', {name:'Choose Test photo 1',exact:true}).click();
    await page.getByRole('button', {name:/^Photo print/}).click();
    await page.getByRole('button', {name:/Add included print/}).click();
    await page.getByRole('button', {name:'Add another photograph'}).click();
    await page.getByRole('button', {name:'Choose Test photo 2',exact:true}).click();
    await page.getByRole('button', {name:/^Photo print/}).click();
    await page.getByRole('button', {name:/Add included print/}).click();
    await page.getByRole('button', {name:'Add another photograph'}).click();
    await page.getByRole('button', {name:'Choose Test photo 3',exact:true}).click();
    await page.getByRole('button', {name:/^Photo print/}).click();
    assert(await page.getByRole('button', {name:/Use included print/}).isDisabled());
    await page.getByRole('button', {name:'8\u00d710',exact:true}).click();
    await page.getByRole('button', {name:/Add extra print/}).click();
    await page.getByRole('button', { name: 'Save print choices', exact: true }).click();
    await page.getByText('Print choices saved. Nothing has been ordered or charged.', { exact: true }).waitFor();
    const saved = await db.galleryPrintPlan.findUniqueOrThrow({ where: { galleryId: plan.galleryId } });
    assert.equal(saved.selections.length, 3);
    assert.equal(await db.portfolioSelectionPurchase.count({ where: { galleryId: plan.galleryId } }), 0, 'Prints must not finalize digital selection');
    await page.reload();
    await page.getByRole('button', {name:'Print Shop',exact:true}).click();
    await page.getByRole('button', {name:'Review (3)',exact:true}).click();
    assert.match(await page.locator('.print-wizard__order-summary').innerText(), /\$25\.00/);
    assert(await page.getByRole('button', { name: 'Pay for prints \u2014 unavailable' }).isDisabled());
    await page.getByRole('button', {name:'Digital photos',exact:true}).click();
    await page.getByLabel('Select Test photo 1', { exact: true }).check();
    assert(await page.getByRole('button', { name: 'Next', exact: true }).isEnabled(), 'Existing digital photo selection still works');
    await screenshot(page, `proof-verified-${device}`);

    const endpoint = `${admin}/api/portfolio/proofs/${access.accessToken}/prints`;
    const current = await (await context.request.get(endpoint)).json();
    const post = (body, headers = { Origin: admin, 'X-Proof-Request': '1' }) => context.request.post(endpoint, { headers, data: body });
    assert.equal((await post({ revision: current.revision, selections: [{ itemId: 'print-local-photo-0', optionId: '5x7-lustre', kind: 'included', quantity: 3 }] })).status(), 400);
    assert.equal((await post({ revision: current.revision, selections: [{ itemId: 'foreign-photo', optionId: '5x7-lustre', kind: 'extra', quantity: 1 }] })).status(), 400);
    assert.equal((await post({ revision: current.revision, selections: [{ itemId: 'print-local-photo-0', optionId: '5x7-lustre', kind: 'extra', quantity: 1, priceCents: 1 }] })).status(), 400);
    assert.equal((await post({ revision: current.revision - 1, selections: [] })).status(), 409);
    assert.equal((await post({ revision: current.revision, selections: [] }, { Origin: 'https://attacker.example', 'X-Proof-Request': '1' })).status(), 403);
    for (const token of ['invalid-gallery-token', 'print-local-revoked', 'print-local-expired']) assert.equal((await context.request.get(`${admin}/api/portfolio/proofs/${token}/prints`)).status(), 404);
    assert.equal((await fetch(`${admin}/api/media/assets/print-local-photo-0?variant=CARD`)).status, 404);
    await context.close();
    console.log(`${device}: publication, options/prices, repeated dialog toasts, WHCC mock connect/replace/disconnect, print choices and server access/limits verified`);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ pageErrors: errors.length, blockedExternalBrowserRequests: [...new Set(external)] }));
} finally {
  await db.printArtwork.update({ where: { id: offer.id }, data: { sortOrder: offer.sortOrder, title: offer.title, published: offer.published, options: offer.options, revision: { increment: 1 } } });
  await db.galleryPrintPlan.update({ where: { galleryId: plan.galleryId }, data: { selections: plan.selections, revision: { increment: 1 } } });
  await db.whccConnection.deleteMany({ where: { siteId: access.siteId, mocked: true } });
  await browser.close(); await db.$disconnect();
}
