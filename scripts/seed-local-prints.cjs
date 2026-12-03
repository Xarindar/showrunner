/* eslint-disable @typescript-eslint/no-require-imports -- Local fixture CLI uses the existing CommonJS environment runner. */
// Local fixtures only. Run with the existing .tmp/run-jazz-local.cjs environment guard.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const sharp = require('sharp');
const url = new URL(process.env.DATABASE_URL || '');
assert(['127.0.0.1', 'localhost'].includes(url.hostname) && url.pathname === '/jazz_showrunner_local', 'Isolated Jazzr local database required');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const options = require('./print-preview-options.json');
(async () => {
  const site = await db.site.findFirstOrThrow({ where: { isDefault: true } });
  assert.equal(site.id, 'site');
  const publicAssets = await db.mediaAsset.findMany({ where: { siteId: site.id, isPrivate: false, deletedAt: null, id: { startsWith: 'jazzr-local-photo-' } }, orderBy: { id: 'asc' }, take: 3 });
  assert.equal(publicAssets.length, 3, 'Existing local portfolio fixtures required');
  for (const [index, asset] of publicAssets.entries()) await db.printArtwork.upsert({
    where: { siteId_mediaAssetId: { siteId: site.id, mediaAssetId: asset.id } }, update: {},
    create: { id: `print-local-art-${index}`, siteId: site.id, mediaAssetId: asset.id, title: `Local sample artwork ${index + 1}`, published: index < 2, options }
  });
  const clientId = 'print-local-client', productId = 'print-local-package', orderId = 'print-local-package-order', galleryId = 'print-local-gallery';
  await db.client.upsert({ where: { id: clientId }, update: {}, create: { id: clientId, siteId: site.id, name: 'Taylor Local Test', email: 'print-preview@example.test' } });
  await db.product.upsert({ where: { id: productId }, update: {}, create: { id: productId, siteId: site.id, name: 'Local portrait package', type: 'SERVICE_PACKAGE', status: 'DRAFT', photoSelectionAllowance: 2, extraPhotoPriceCents: 1200, attributes: { printAllowances: [{ optionId: '5x7-lustre', quantity: 2 }], printOptions: options } } });
  await db.order.upsert({ where: { id: orderId }, update: {}, create: { id: orderId, siteId: site.id, orderNumber: 'LOCAL-PRINT-PACKAGE', clientId, customerName: 'Taylor Local Test', customerEmail: 'print-preview@example.test', status: 'PAID', notes: 'Synthetic package entitlement. No payment was taken.', items: { create: { productId, name: 'Local portrait package', quantity: 1, unitPriceCents: 0, lineTotalCents: 0 } } } });
  await db.portfolioGallery.upsert({ where: { id: galleryId }, update: {}, create: { id: galleryId, siteId: site.id, slug: 'local-print-gallery', title: 'Local print selection · Test photos', description: 'Synthetic local preview. No client photographs.', clientId, packageProductId: productId, purchasedOrderId: orderId, status: 'PUBLISHED', visibility: 'PRIVATE', proofingEnabled: true, selectionAllowance: 2, extraPhotoPriceCents: 1200, selectionCurrency: 'USD' } });
  const colors = ['#47705f', '#355b71', '#756249', '#694f73'];
  for (let index = 0; index < 4; index++) {
    const id = `print-local-photo-${index}`, key = `sites/${site.id}/uploads/print-local/${index}.jpg`;
    const destination = path.resolve('.media-assets', key);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const image = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="${colors[index]}"/><circle cx="500" cy="330" r="150" fill="#ffffff" opacity="0.15"/><text x="500" y="530" text-anchor="middle" font-family="Arial" font-size="48" fill="white">LOCAL TEST PHOTO ${index + 1}</text><text x="500" y="600" text-anchor="middle" font-family="Arial" font-size="26" fill="white">Synthetic gallery fixture</text></svg>`)).jpeg().toBuffer();
    await fs.writeFile(destination, image);
    await db.mediaAsset.upsert({ where: { id }, update: {}, create: { id, siteId: site.id, driver: 'SERVER_ASSETS', key, url: `/api/media/assets/${id}`, filename: `${index}.jpg`, mimeType: 'image/jpeg', sizeBytes: image.length, isPrivate: true, alt: `Local test photo ${index + 1}` } });
    await db.portfolioGalleryItem.upsert({ where: { id }, update: {}, create: { id, galleryId, mediaAssetId: id, type: 'IMAGE', title: `Test photo ${index + 1}`, altText: 'Synthetic local test photo', isDownloadable: true, sortOrder: index } });
  }
  await db.galleryPrintPlan.upsert({ where: { galleryId }, update: {}, create: { galleryId, siteId: site.id, packageLabel: 'Local portrait package · two 5×7 Lustre prints', options, allowances: [{ optionId: '5x7-lustre', quantity: 2 }] } });
  await db.portfolioGalleryAccess.upsert({ where: { id: 'print-local-access' }, update: {}, create: { id: 'print-local-access', siteId: site.id, galleryId, clientId, recipientEmail: 'print-preview@example.test', accessToken: `local-print-preview-${randomBytes(24).toString('hex')}` } });
  for (const [id, status, expiresAt] of [['print-local-revoked', 'REVOKED', null], ['print-local-expired', 'ACTIVE', new Date('2020-01-01')]]) await db.portfolioGalleryAccess.upsert({ where: { id }, update: {}, create: { id, siteId: site.id, galleryId, clientId, recipientEmail: 'print-preview@example.test', accessToken: id, status, expiresAt } });
  const key = await db.siteApiKey.upsert({ where: { id: 'print-local-public-key' }, update: {}, create: { id: 'print-local-public-key', siteId: site.id, name: 'Local Prints preview', publicKey: `pk_live_${randomBytes(24).toString('base64url')}`, allowedOrigins: ['http://localhost:5173'], scopes: ['content:read', 'portfolio:read'] } });
  const jazzEnv = path.resolve('../jazz-whcc-prints-preview/.env.local');
  let env = await fs.readFile(jazzEnv, 'utf8').catch(() => '');
  for (const [name, value] of Object.entries({ VITE_JAZZR_PRINTS_PREVIEW: 'true', VITE_SHOWRUNNER_URL: 'http://localhost:3100', VITE_SHOWRUNNER_PUBLIC_KEY: key.publicKey })) {
    env = env.split(/\r?\n/).filter(line => !line.startsWith(`${name}=`)).join('\n').trimEnd() + `\n${name}=${value}\n`;
  }
  await fs.writeFile(jazzEnv, env);
  const localEnvPath = path.resolve('.env.local');
  const localEnv = await fs.readFile(localEnvPath, 'utf8');
  if (!/^LOCAL_PRINT_TEST_MODE=/m.test(localEnv)) await fs.appendFile(localEnvPath, '\nLOCAL_PRINT_TEST_MODE=1\n');
  console.log('Local print fixtures ready. WHCC remains disconnected. No payment or lab requests were made.');
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
