import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { resolveIncludedServices, serviceLibraryInputSchema, serviceLibraryItemSchema } from '../lib/scheduling/service-library';

function load(file: string, mocks: Record<string, unknown>) {
  const exports: Record<string, (...args: never[]) => unknown> = {};
  const require = createRequire(import.meta.url);
  runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, require: (id: string) => id in mocks ? mocks[id] : require(id) });
  return exports;
}
const framing = { imagePositionX: 23, imagePositionY: 67, imageZoom: 1.8 };
const base = { id: 'extra', siteId: 'one', name: 'Five more favorites', nameKey: 'five more favorites', description: 'Five additional edited images.', tags: [], category: '', pricingType: 'FLAT_RATE', priceCents: 3500, hourlyRateId: null, mediaAssetId: 'photo', imageFraming: framing };
const display = load('lib/scheduling/service-library-store.ts', {
  'server-only': {}, '@/lib/prisma': {}, './service-library': { resolveIncludedServices, serviceLibraryItemSchema },
  '@/lib/media': { mediaAssetDisplayUrl: () => '/api/media/assets/photo?variant=FULL' }
}).libraryItemForDisplay as unknown as (value: object) => ReturnType<typeof serviceLibraryItemSchema.parse>;

test('library photos retain framing and hide private, removed and cross-site assets', () => {
  const asset = { id: 'photo', siteId: 'one', isPrivate: false, deletedAt: null };
  assert.equal(display({ ...base, mediaAsset: asset }).imageUrl, '/api/media/assets/photo?variant=FULL');
  assert.deepEqual(display({ ...base, mediaAsset: asset }).imageFraming, framing);
  for (const mediaAsset of [null, { ...asset, isPrivate: true }, { ...asset, siteId: 'two' }, { ...asset, deletedAt: new Date() }]) assert.equal(display({ ...base, mediaAsset }).imageUrl, '');
  assert.equal(serviceLibraryInputSchema.safeParse({ ...base, tags: '', price: '35', imageFraming: { ...framing, imageZoom: 4 } }).success, false);
});

test('saving a library photo enforces business scope before any write', async () => {
  let allowed = false, writes = 0;
  const action = load('modules/scheduling/service-library-actions.ts', {
    '@/lib/auth': { requireAdmin: async () => ({}) }, '@/lib/site': { getSiteSettings: async () => ({ siteId: 'one' }) },
    '@/lib/scheduling/service-library': { serviceLibraryInputSchema }, '@/lib/scheduling/service-library-store': { libraryItemForDisplay: display },
    '@/lib/prisma': { prisma: {
      mediaAsset: { findFirst: async ({ where }: { where: Record<string, unknown> }) => { assert.equal(where.siteId, 'one'); assert.equal(where.isPrivate, false); assert.equal(where.deletedAt, null); return allowed ? { id: 'photo' } : null; } },
      serviceLibraryItem: { create: async ({ data }: { data: object }) => { writes++; return { ...data, id: 'saved', mediaAsset: { id: 'photo', siteId: 'one', isPrivate: false, deletedAt: null } }; } }
    } }
  }).saveServiceLibraryItemAction as unknown as (value: object) => Promise<{ error?: string; item?: typeof base }>;
  const input = { ...base, id: undefined, tags: '', hourlyRateId: '', price: '35', availableAsAddOn: true };
  assert.match((await action(input)).error || '', /public photo from this business/);
  assert.equal(writes, 0);
  allowed = true;
  const result = await action(input);
  assert.equal(result.error, undefined);
  assert.equal(result.item?.priceCents, 3500);
  assert.deepEqual(result.item?.imageFraming, framing);
  assert.equal(writes, 1);
});
