import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { sessionOfferingSchema } from '../lib/scheduling/session-offering';

// Deliberately refuses every database except this isolated local test installation.
const database = new URL(process.env.DATABASE_URL || '');
if (!['127.0.0.1', 'localhost'].includes(database.hostname) || database.pathname !== '/jazz_showrunner_local') throw new Error('Use the isolated jazz_showrunner_local database.');
if (!process.env.ADMIN_PASSWORD) throw new Error('Set a local ADMIN_PASSWORD before seeding.');
const website = path.resolve(process.argv[2] || '../jazz');
const appUrl = 'http://localhost:3100';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.href }) });
const siteId = 'site';
const modules = ['dashboard', 'content', 'appointments', 'clients', 'scheduling', 'media', 'portfolio', 'forms', 'settings', 'users'];
async function main() {
  await prisma.tenant.upsert({ where: { id: 'default-tenant' }, update: {}, create: { id: 'default-tenant', slug: 'default', name: 'Jazzr local testing' } });
  await prisma.site.upsert({ where: { id: siteId }, update: {}, create: { id: siteId, tenantId: 'default-tenant', slug: 'default', name: 'Jazzr local', isDefault: true } });
  for (const hostname of ['localhost', '127.0.0.1', 'admin.jazzrphotography.com']) await prisma.siteDomain.upsert({ where: { hostname }, update: {}, create: { hostname, siteId } });
  await prisma.adminUser.upsert({ where: { email: process.env.ADMIN_EMAIL! }, update: {}, create: { tenantId: 'default-tenant', email: process.env.ADMIN_EMAIL!, passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD!, 12), role: 'OWNER' } });
  const settings = { businessName: 'Jazzr Photography — Local test', contactEmail: 'jazzr-local@example.test', timezone: 'America/Chicago', mediaDriver: 'SERVER_ASSETS' as const, enabledModules: modules };
  await prisma.siteSettings.upsert({ where: { siteId }, update: settings, create: { siteId, ...settings } });
  for (const moduleId of modules) await prisma.moduleInstallation.upsert({ where: { siteId_moduleId: { siteId, moduleId } }, update: {}, create: { siteId, moduleId, installed: true, enabled: true, visibleToPublic: true } });
  await prisma.schedulingSettings.upsert({ where: { siteId }, update: {}, create: { siteId, bookingReminderEnabled: false } });
  const key = await prisma.siteApiKey.upsert({ where: { id: 'jazzr-local-browser' }, update: { scopes: ['scheduling:read', 'scheduling:write', 'content:read', 'galleries:read'] }, create: { id: 'jazzr-local-browser', siteId, name: 'Local Jazzr browser only', publicKey: `pk_live_${randomBytes(24).toString('base64url')}`, allowedOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173', appUrl], scopes: ['scheduling:read', 'scheduling:write', 'content:read', 'galleries:read'] } });
  await prisma.staffMember.upsert({ where: { id: 'jazzr-local-photographer' }, update: {}, create: { id: 'jazzr-local-photographer', siteId, name: 'Jazzmine', title: 'Photographer', email: 'photographer@example.test' } });
  const snapshot = JSON.parse(await readFile(path.join(website, 'src/data/portfolio-preview.json'), 'utf8'));
  const covers: string[] = [];
  for (const [index, gallery] of snapshot.galleries.entries()) {
    const galleryId = `jazzr-local-gallery-${index}`;
    await prisma.portfolioGallery.upsert({ where: { id: galleryId }, update: { coverImageUrl: `/api/media/assets/jazzr-local-photo-${index}-0?variant=FULL` }, create: { coverImageUrl: `/api/media/assets/jazzr-local-photo-${index}-0?variant=FULL`, id: galleryId, siteId, slug: gallery.slug, title: gallery.title, status: 'PUBLISHED', visibility: 'PUBLIC', sortOrder: index } });
    for (const [number, item] of gallery.items.entries()) {
      const id = `jazzr-local-photo-${index}-${number}`;
      const filename = path.basename(item.imageUrl);
      const source = path.join(website, 'public', item.imageUrl);
      const storageKey = `sites/${siteId}/uploads/local-test/${gallery.slug}/${filename}`;
      const destination = path.resolve('.media-assets', storageKey);
      await mkdir(path.dirname(destination), { recursive: true }); await copyFile(source, destination);
      const url = `/api/media/assets/${id}?variant=FULL`;
      if (!number) covers[index] = `${appUrl}${url}`;
      await prisma.mediaAsset.upsert({ where: { id }, update: {}, create: { id, siteId, driver: 'SERVER_ASSETS', key: storageKey, url, filename, mimeType: 'image/webp', sizeBytes: (await stat(source)).size, folder: 'Jazzr local test', tags: ['local-test'], alt: item.altText } });
      await prisma.mediaAssetVariant.upsert({ where: { assetId_type: { assetId: id, type: 'FULL' } }, update: {}, create: { assetId: id, type: 'FULL', url, width: item.width, height: item.height, format: 'webp' } });
      await prisma.portfolioGalleryItem.upsert({ where: { id }, update: {}, create: { id, galleryId, mediaAssetId: id, imageUrl: url, thumbnailUrl: url, altText: item.altText, sortOrder: number, isCover: number === 0 } });
    }
  }
  await prisma.hourlyRate.upsert({ where: { id: 'jazzr-local-hourly' }, update: {}, create: { id: 'jazzr-local-hourly', siteId, name: 'Local creative hour', amountCents: 15000 } });
  const extras = [
    { id: 'extra-photos', name: 'Keep five more favorites', description: 'Five additional edited photos from your session.', priceCents: 3500, mediaAssetId: 'jazzr-local-photo-0-1', deliverables: { finalPhotos: 5 } },
    { id: 'extra-outfit', name: 'A second look', description: 'One extra outfit change for a little more variety.', priceCents: 2500, mediaAssetId: 'jazzr-local-photo-2-5', deliverables: { outfitChanges: 1 } },
    { id: 'priority-edit', name: 'Your photos, sooner', description: 'Move your gallery into the priority editing queue.', priceCents: 5000, mediaAssetId: null, deliverables: {} },
  ];
  for (const extra of extras) {
    const { id, ...values } = extra;
    await prisma.serviceLibraryItem.upsert({ where: { id: `jazzr-local-${id}` }, update: {}, create: { id: `jazzr-local-${id}`, siteId, ...values, nameKey: extra.name.toLowerCase(), imageFraming: { imagePositionX: 50, imagePositionY: 50, imageZoom: 1 } } });
  }
  const categories = ['Portraits', 'Family', 'Creative', 'Local testing'];
  for (const [index, name] of categories.entries()) await prisma.serviceCategory.upsert({ where: { id: `jazzr-local-category-${index}` }, update: {}, create: { id: `jazzr-local-category-${index}`, siteId, slug: name.toLowerCase().replaceAll(' ', '-'), name, imageUrl: covers[index % 3], sortOrder: index } });
  const services = [
    { slug: 'portrait-session', name: 'Portrait session', category: 'Portraits', priceCents: 20000, durationMinutes: 60 },
    { slug: 'family-session', name: 'Family session', category: 'Family', priceCents: 25000, durationMinutes: 60 },
    { slug: 'creative-portraits', name: 'Creative portraits', category: 'Creative', priceCents: 15000, durationMinutes: 60 },
    { slug: 'local-free-test', name: 'Free local test session', category: 'Local testing', priceCents: 0, durationMinutes: 30 },
    { slug: 'local-request-test', name: 'Approval request test', category: 'Local testing', priceCents: 10000, durationMinutes: 45 },
  ];
  for (const [index, service] of services.entries()) {
    const id = `jazzr-local-service-${index}`;
    const offering = index < 3 ? sessionOfferingSchema.parse({ coverageItems: [], tiers: [{ id: 'essential', name: 'Essential', durationMinutes: 60, priceCents: service.priceCents, pricingType: 'FLAT_RATE', coverageIds: [], deliverables: { finalPhotos: 10, locations: 1, outfitChanges: 1 } }, { id: 'extended', name: 'Extended', durationMinutes: 90, priceCents: service.priceCents + 10000, pricingType: 'FLAT_RATE', coverageIds: [], deliverables: { finalPhotos: 25, locations: 2, outfitChanges: 2 } }], addOns: extras.map(extra => ({ id: extra.id, libraryItemId: `jazzr-local-${extra.id}`, name: extra.name, description: extra.description, mediaAssetId: extra.mediaAssetId, imageUrl: extra.mediaAssetId ? `/api/media/assets/${extra.mediaAssetId}?variant=FULL` : "", imageFraming: { imagePositionX: 50, imagePositionY: 50, imageZoom: 1 }, deliverables: extra.deliverables, priceCents: extra.priceCents })) }) : undefined;
    const saved = await prisma.service.upsert({ where: { id }, update: {}, create: { id, siteId, ...service, description: 'Local test data only. No real appointment or payment.', imageUrl: covers[index % 3], minimumNoticeHours: 0, maxAdvanceDays: 90, slotIntervalMinutes: 30, policyText: 'Local test only. I understand this does not reserve a real photography session.', requirePolicy: true, requestOnly: index === 4, intakePrompt: 'Tell us what you would like to photograph.', ...(offering ? { sessionOffering: offering } : {}) } });
    if (offering && !(saved.sessionOffering as { addOns?: { imageUrl?: string }[] } | null)?.addOns?.some(extra => extra.imageUrl)) await prisma.service.update({ where: { id }, data: { sessionOffering: offering } });
    await prisma.serviceStaff.upsert({ where: { serviceId_staffId: { serviceId: id, staffId: 'jazzr-local-photographer' } }, update: {}, create: { serviceId: id, staffId: 'jazzr-local-photographer', siteId } });
  }
  for (let weekday = 0; weekday < 7; weekday++) for (const staffId of [null, 'jazzr-local-photographer']) {
    const id = `jazzr-local-hours-${weekday}-${staffId || 'site'}`;
    await prisma.availabilityRule.upsert({ where: { id }, update: {}, create: { id, siteId, staffId, weekday, startMinutes: 9 * 60, endMinutes: 18 * 60 } });
  }
  const block = (payload: object, pageIds = ['home']) => ({ schemaVersion: 1, revision: 1, payload, pageIds, updatedAt: new Date().toISOString(), updatedBy: 'local-seed' });
  const existing = await prisma.siteSettings.findUniqueOrThrow({ where: { siteId } });
  const config = existing.publicContentConfig as Record<string, unknown>;
  if (!config.studio) await prisma.siteSettings.update({ where: { siteId }, data: { publicContentConfig: { ...config, studio: { version: 1, blocks: {
    'home-header-photo': block({ slides: [{ id: 'slide-1', imageUrl: covers[0], title: '', caption: '', buttonLabel: '', buttonHref: '' }] }),
    'home-session-1': block({ items: [{ id: 'session-1', referenceId: 'jazzr-local-service-0', imageUrl: covers[0], photoMode: 'selected', layout: 'full' }] }),
    'home-session-2': block({ items: [{ id: 'session-2', referenceId: 'jazzr-local-service-2', imageUrl: covers[2], photoMode: 'selected', layout: 'full' }] }),
    'home-inquiry-photo': block({ images: [{ id: 'photo', url: covers[0], photoMode: 'selected' }], texts: [], links: [] }),
  } } } } });
  await writeFile(path.join(website, '.env.development.local'), `VITE_SHOWRUNNER_URL=${appUrl}\nVITE_SHOWRUNNER_PUBLIC_KEY=${key.publicKey}\n`);
  console.log('Ready: 3 albums / 72 photos, 4 categories, 5 sessions, packages, extra photos, terms and daily 09:00–18:00 availability.');
  console.log('Set LOCAL_BOOKING_TEST_MODE=true in the isolated development server to test checkout without real charges.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());


