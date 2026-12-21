/* eslint-disable @typescript-eslint/no-explicit-any -- VM boundary mocks exercise heterogeneous server-service calls. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import * as policy from "../lib/portfolio/selection-policy";

function fixture() {
  const asset = { id: "asset-a", siteId: "site-a", isPrivate: true, deletedAt: null, driver: "S3", filename: "a.jpg" };
  const item = { id: "item-a", galleryId: "gallery-a", mediaAssetId: asset.id, isDownloadable: true, type: "IMAGE", mediaAsset: asset, title: "A", altText: "A" };
  const purchase = { id: "purchase-a", createdAt: new Date(), galleryId: "gallery-a", siteId: "site-a", clientId: "client-a", allowance: 1, selectedCount: 1, extraPriceCents: 900, extraCount: 0, totalCents: 0, currency: "USD", order: null, orderId: null, revokedAt: null as Date | null, selections: [{ itemId: item.id, mediaAssetId: asset.id, mediaAsset: asset, item }] };
  const gallery = { id: "gallery-a", siteId: "site-a", clientId: "client-a", proofingEnabled: true, downloadEnabled: true, selectionAllowance: 1, extraPhotoPriceCents: 900, selectionCurrency: "USD", packageProductId: "product-a", packageProduct: { siteId: "site-a", type: "SERVICE_PACKAGE", name: "Package" }, purchasedOrderId: "package-order-a", purchasedOrder: { siteId: "site-a", clientId: "client-a", status: "PAID", totalCents: 0, payments: [], items: [{ productId: "product-a", quantity: 1, photoSelectionAllowance: 1 }] }, items: [item], purchase: purchase as typeof purchase | null };
  return { access: { id: "access-a", accessToken: "token-a", clientId: "client-a", galleryId: gallery.id, gallery }, asset, item, purchase, gallery };
}
function load(db: object, siteId = "site-a") {
  const client = db as { portfolioSelectionPurchase?: { findMany?: () => Promise<unknown[]> } };
  client.portfolioSelectionPurchase ??= {};
  client.portfolioSelectionPurchase.findMany ??= async () => [];
  const file = "lib/portfolio/purchases.ts";
  const output = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Record<string, (...args: any[]) => Promise<any>> = {}; // Mock boundary intentionally accepts multiple exported service signatures.
  const require = createRequire(import.meta.url);
  const mocks: Record<string, unknown> = { "server-only": {}, "@/lib/prisma": { prisma: client }, "@/lib/scheduling/session-offering": require("../lib/scheduling/session-offering"), "@/lib/site": { getSiteSettings: async () => ({ siteId, enabledModuleIds: ["portfolio"] }) }, "@/lib/payments/checkout": { createPaymentCheckoutSessionForOrder: async () => { throw new Error("No real provider calls in tests"); } }, "@/lib/payments/registry": { resolvePaymentProviderForSite: async () => "STRIPE" }, "./checkout-recovery": { recoverGalleryCheckout: async () => { throw new Error("No real checkout calls"); }, GalleryCheckoutRecoveryError: class extends Error {} }, "./selection-policy": policy, "./download-pricing": { getGalleryDownloadPrice: async (_siteId: string, db: any) => db.studioDownloadPrice ?? policy.defaultGalleryDownloadPriceCents } };
  runInNewContext(output, { exports, console, Date, URL, encodeURIComponent, require: (name: string) => name in mocks ? mocks[name] : require(name) });
  return exports;
}
const expectedTermsVersion = createHash("sha256").update(JSON.stringify([1, 900, "USD", "product-a", "package-order-a"])).digest("hex");
const request = { siteId: "site-a", galleryId: "gallery-a", itemId: "item-a", accessId: "access-a" };
test("original authorization enforces client, gallery, immutable asset, tenant, controls and revoked payment", async () => {
  const cases = [
    (f: ReturnType<typeof fixture>) => { f.access.clientId = "client-other"; },
    (f: ReturnType<typeof fixture>) => { f.purchase.createdAt = new Date(Date.now() - 14 * 86400000); },
    (f: ReturnType<typeof fixture>) => { f.purchase.revokedAt = new Date(); },
    (f: ReturnType<typeof fixture>) => { f.purchase.clientId = "client-other"; },
    (f: ReturnType<typeof fixture>) => { f.item.galleryId = "gallery-other"; },
    (f: ReturnType<typeof fixture>) => { f.item.mediaAssetId = "substituted-original"; },
    (f: ReturnType<typeof fixture>) => { f.asset.siteId = "site-other"; },
    (f: ReturnType<typeof fixture>) => { f.asset.isPrivate = false; },
    (f: ReturnType<typeof fixture>) => { f.item.isDownloadable = false; },
    (f: ReturnType<typeof fixture>) => { f.gallery.downloadEnabled = false; },
    (f: ReturnType<typeof fixture>) => { f.gallery.purchasedOrder.status = "REFUNDED"; }
  ];
  for (const change of [null, ...cases]) {
    const f = fixture(); change?.(f);
    const db = { portfolioGalleryAccess: { findFirst: async () => f.access } };
    const api = load(db);
    assert.equal(await api.authorizeGalleryOriginal(request), change === null);
    const bundle = await api.getReleasedProofBundle("token-a", "site-a");
    assert.equal(bundle?.assets.length ?? 0, change === null ? 1 : 0);
    if (bundle) assert.equal(bundle.assets[0].asset.id, f.asset.id);
  }
  const f = fixture();
  assert.equal(await load({ portfolioGalleryAccess: { findFirst: async () => f.access } }).authorizeGalleryOriginal({ ...request, itemId: "not-selected" }), false);
});
test("expired/revoked access fails closed and query rechecks expiration and current tenant", async () => {
  const queries: any[] = [];
  const loaded = load({ portfolioGalleryAccess: { findFirst: async (q: unknown) => { queries.push(q); return null; } } });
  assert.equal(await loaded.authorizeGalleryOriginal(request), false);
  assert.equal(queries[0].where.siteId, "site-a");
  assert.equal(queries[0].where.status, "ACTIVE");
  assert.ok(queries[0].where.OR[1].expiresAt.gt instanceof Date);
});
test("finalization snapshots server package values and serializes duplicate/concurrent requests", async () => {
  const f = fixture(); f.gallery.purchase = null;
  let createCount = 0;
  const expiryWrites: any[] = [];
  let queue = Promise.resolve();
  const db: any = {
    portfolioGalleryAccess: { findFirst: async () => f.access, updateMany: async (q: any) => { expiryWrites.push(q); return { count: 1 }; } },
    $queryRaw: async () => [],
    client: { findFirst: async () => ({ id: "client-a", name: "Synthetic client", email: "fixture@example.invalid" }) },
    portfolioSelectionPurchase: { create: async ({ data }: any) => {
      createCount++;
      assert.equal(data.allowance, 1); assert.equal(data.extraPriceCents, 900); assert.equal(data.currency, "USD"); assert.equal(data.totalCents, 0); assert.equal(data.selectedCount, 1);
      f.gallery.purchase = { ...f.purchase, ...data, selections: f.purchase.selections, orderId: null };
      return f.gallery.purchase;
    } }
  };
  db.$transaction = (fn: (tx: unknown) => Promise<unknown>) => { const run = queue.then(() => fn(db)); queue = run.then(() => undefined, () => undefined); return run; };
  const loaded = load(db);
  const result = await Promise.all([loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["item-a"], totalCents: 1 }), loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["item-a"] })]);
  assert.equal(createCount, 1);
  assert.equal(expiryWrites.length, 1, "Repeated finalization does not extend the window");
  assert.equal(expiryWrites[0].data.expiresAt.getTime(), f.purchase.createdAt.getTime() + 14 * 86400000);
  assert.equal(expiryWrites[0].where.clientId, "client-a");
  assert.equal(expiryWrites[0].where.status, "ACTIVE");
  assert.ok(result.every(r => r.status === "RELEASED"));
  await assert.rejects(loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["other"] }), /already has a finalized/);
});
test("tampered and duplicate photo IDs cannot create a purchase", async () => {
  const f = fixture(); f.gallery.purchase = null;
  const db: any = { portfolioGalleryAccess: { findFirst: async () => f.access }, $queryRaw: async () => [] };
  db.$transaction = (fn: (tx: unknown) => unknown) => fn(db);
  const loaded = load(db);
  await assert.rejects(loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion: "stale", itemIds: ["item-a"] }), /terms changed/);
  await assert.rejects(loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["foreign-photo"] }), /unavailable/);
  await assert.rejects(loaded.finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["item-a", "item-a"] }), /valid set/);
});

test("monotonic revocation beats a delayed verified paid callback", async () => {
  const f = fixture();
  const paidOrder = { siteId: "site-a", clientId: "client-a", status: "PAID", totalCents: 900, currency: "USD", payments: [{ provider: "STRIPE", status: "PAID", amountCents: 900, currency: "USD", refundedCents: 0, providerVerifiedAt: new Date(), providerVerifiedLive: true, externalPaymentId: "pi_fixture" }] };
  Object.assign(f.purchase, { totalCents: 900, extraCount: 1, order: paidOrder, orderId: "extra-order" });
  const loaded = load({ portfolioGalleryAccess: { findFirst: async () => f.access } });
  assert.equal(await loaded.authorizeGalleryOriginal(request), true);
  f.purchase.revokedAt = new Date();
  assert.equal(await loaded.authorizeGalleryOriginal(request), false);
});

test("existing purchase cannot be resumed by a reassigned or mismatched gallery client", async () => {
  const f = fixture(); f.purchase.clientId = "other-client";
  const db: any = { portfolioGalleryAccess: { findFirst: async () => f.access }, $queryRaw: async () => [] };
  db.$transaction = (fn: (tx: unknown) => unknown) => fn(db);
  await assert.rejects(load(db).finalizeProofSelection({ token: "token-a", expectedTermsVersion, itemIds: ["item-a"] }), /unavailable for this client/);
});

test("client shoots stay separate from public Portfolio embeds, even with a token", async () => {
  const file = "lib/embed/public-galleries.ts";
  const output = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const queries: any[] = [];
  const exports: any = {};
  const mocks: Record<string, unknown> = { "server-only": {}, "@/lib/embed/gateway": { EmbedRequestError: class extends Error {} }, "@/lib/portfolio/access": {}, "@/lib/prisma": { prisma: { portfolioGallery: { findMany: async (q: any) => { queries.push(q); return []; }, findFirst: async () => ({ clientId: "client-a" }) } } } };
  const require = createRequire(import.meta.url);
  runInNewContext(output, { exports, URLSearchParams, require: (name: string) => name in mocks ? mocks[name] : require(name) });
  await exports.listPublicGalleries("site-a");
  assert.equal(queries[0].where.clientId, null);
  await assert.rejects(exports.getPublicGallery({ siteId: "site-a", slug: "shoot", accessToken: "valid-token" }), /Gallery not found/);
});

test("legacy unconfigured links show preparation and cannot authorize individual originals or bundles", async () => {
  function deliveryFixture() {
    const f = fixture();
    Object.assign(f.gallery, { slug: "wedding", title: "Wedding", description: "Evening", proofingEnabled: false, packageProductId: null, purchasedOrderId: null, purchase: null, bookingId: "booking-a", booking: { siteId: "site-a", clientId: "client-a", status: "COMPLETED" } });
    return f;
  }
  const valid = deliveryFixture();
  const api = load({ portfolioGalleryAccess: { findFirst: async () => valid.access } });
  assert.equal(await api.authorizeGalleryOriginal({ ...request, mediaAssetId: "asset-a" }), false);
  assert.equal(await api.getReleasedProofBundle("token-a", "site-a"), null);
  assert.equal(await api.authorizeGalleryOriginal({ ...request, mediaAssetId: "wrong-asset" }), false);
  assert.equal(await api.authorizeGalleryOriginal({ ...request, itemId: "foreign-photo" }), false);
  const delivery = await api.getClientSessionDelivery("token-a");
  assert.equal(delivery.title, "Wedding");
  assert.equal(delivery.photos, undefined);
  const changes = [
    (f: any) => { f.gallery.booking.status = "CANCELED"; },
    (f: any) => { f.gallery.booking.clientId = "other-client"; },
    (f: any) => { f.gallery.booking.siteId = "other-site"; },
    (f: any) => { f.gallery.bookingId = null; },
    (f: any) => { f.gallery.packageProductId = "paid-package"; },
    (f: any) => { f.gallery.proofingEnabled = true; },
    (f: any) => { f.access.clientId = "other-client"; },
    (f: any) => { f.gallery.downloadEnabled = false; }
  ];
  for (const change of changes) {
    const f = deliveryFixture(); change(f);
    const blocked = load({ portfolioGalleryAccess: { findFirst: async () => f.access } });
    assert.equal(await blocked.authorizeGalleryOriginal(request), false);
    assert.equal(await blocked.getClientSessionDelivery("token-a"), null);
  }
  for (const change of [(f: any) => { f.asset.isPrivate = false; }, (f: any) => { f.asset.deletedAt = new Date(); }, (f: any) => { f.asset.siteId = "foreign-site"; }]) {
    const f = deliveryFixture(); change(f);
    const blocked = load({ portfolioGalleryAccess: { findFirst: async () => f.access } });
    assert.equal(await blocked.authorizeGalleryOriginal(request), false);
    assert.equal(await blocked.getReleasedProofBundle("token-a", "site-a"), null);
  }
  const revoked = load({ portfolioGalleryAccess: { findFirst: async () => null } });
  assert.equal(await revoked.authorizeGalleryOriginal(request), false);
  assert.equal(await revoked.getClientSessionDelivery("token-a"), null);
});


test("open session galleries use studio pricing instead of a linked booking add-on", async () => {
  const f = fixture();
  Object.assign(f.gallery, { packageProductId: null, purchasedOrder: null, purchasedOrderId: null, packageProduct: null, purchase: null,
    extraPhotoAddOnId: "user-addon", bookingId: "booking-a", booking: { siteId: "site-a", clientId: "client-a", status: "CONFIRMED" },
    extraPhotoAddOn: { id: "user-addon", siteId: "site-a", name: "My own label", deliverables: { finalPhotos: 1 }, pricingType: "PER_UNIT", priceCents: 1350, commerceProductId: "digital-product", commerceProduct: { siteId: "site-a", currency: "USD", type: "DIGITAL", status: "ACTIVE" } } });
  const db = { mediaAssetVariant: { findMany: async () => [{ assetId: f.asset.id, width: 720, height: 480 }] }, studioDownloadPrice: 1850, portfolioGalleryAccess: { findFirst: async () => f.access } };
  const api = load(db);
  const first = await api.getProofSelection("token-a");
  assert.equal(first.extraImagePriceCents, 1850);
  assert.equal(first.items[0].width, 720);
  assert.equal(first.items[0].height, 480);
  (f.gallery as any).extraPhotoAddOn.priceCents = 2250;
  assert.equal((await api.getProofSelection("token-a")).extraImagePriceCents, 1850);
  db.studioDownloadPrice = 2000;
  const next = await api.getProofSelection("token-a");
  assert.equal(next.extraImagePriceCents, 2000);
  assert.notEqual(first.termsVersion, next.termsVersion);
  assert.equal(await api.authorizeGalleryOriginal(request), false, "No unfinalized originals leak through the old direct delivery path");
  (f.gallery as any).extraPhotoAddOn.siteId = "other-site";
  assert.equal((await api.getProofSelection("token-a")).extraImagePriceCents, 2000);
});

test("session links quote and sell extra downloads without a booking add-on, then release the selected photos to Print Shop", async () => {
  const f = fixture();
  const asset = { ...f.asset, id: "asset-b" };
  const item = { ...f.item, id: "item-b", mediaAssetId: asset.id, mediaAsset: asset };
  Object.assign(f.gallery, { proofingEnabled: false, selectionAllowance: null, extraPhotoPriceCents: null, selectionCurrency: null,
    packageProductId: null, packageProduct: null, purchasedOrderId: null, purchasedOrder: null, extraPhotoAddOnId: null,
    bookingId: "booking-a", purchase: null, items: [f.item, item],
    booking: { siteId: "site-a", clientId: "client-a", status: "CONFIRMED", packageSnapshot: {
      tierId: "one-off", name: "Session", durationMinutes: 60, priceCents: 0, coverage: [], extras: [], deliverables: { finalPhotos: 1 }
    } }
  });
  let productQuery: any;
  let createdOrder: any;
  const db: any = {
    mediaAssetVariant: { findMany: async () => [] },
    $queryRaw: async () => [],
    portfolioGallery: { update: async ({ data }: any) => Object.assign(f.gallery, data) },
    portfolioGalleryAccess: { findFirst: async () => f.access, updateMany: async () => ({ count: 1 }) },
    product: {
      createMany: async (query: any) => { productQuery = query; },
      findUniqueOrThrow: async () => ({ id: "gallery-download", type: "DIGITAL", status: "DRAFT", externalReference: "gallery-extra-download", currency: "USD" })
    },
    client: { findFirst: async () => ({ id: "client-a", name: "Test client", email: "gallery@example.test" }) },
    order: { create: async ({ data }: any) => { createdOrder = data; return { id: "order-extra" }; } },
    portfolioSelectionPurchase: { create: async ({ data }: any) => {
      f.gallery.purchase = { ...f.purchase, ...data, selections: [f.item, item].map(photo => ({
        itemId: photo.id, mediaAssetId: photo.mediaAssetId, mediaAsset: photo.mediaAsset, item: photo
      })) };
      return f.gallery.purchase;
    } }
  };
  db.$transaction = (action: (tx: any) => unknown) => action(db);
  const api = load(db);
  const view = await api.getProofSelection("token-a");
  assert.equal(view.includedCount, 1);
  assert.equal(view.extraImagePriceCents, policy.defaultGalleryDownloadPriceCents);
  await assert.rejects(api.finalizeProofSelection({
    token: "token-a", itemIds: [f.item.id, item.id], expectedTermsVersion: view.termsVersion
  }), /No real checkout calls/);
  assert.equal(productQuery.data.siteId, "site-a");
  assert.equal(productQuery.data.status, "DRAFT");
  assert.equal(productQuery.skipDuplicates, true);
  assert.equal(createdOrder.items.create.productId, "gallery-download");
  assert.equal(createdOrder.items.create.unitPriceCents, policy.defaultGalleryDownloadPriceCents);
  assert.equal(createdOrder.totalCents, policy.defaultGalleryDownloadPriceCents);
  assert.equal(await api.getReleasedGalleryPrintLink("site-a", "gallery-a", "access-a"), null);
  Object.assign(f.gallery.purchase!, { order: {
    siteId: "site-a", clientId: "client-a", status: "PAID", currency: "USD", totalCents: createdOrder.totalCents,
    payments: [{ provider: "STRIPE", status: "PAID", currency: "USD", amountCents: createdOrder.totalCents,
      providerVerifiedAt: new Date(), providerVerifiedLive: true, externalPaymentId: "pi_test", refundedCents: 0 }]
  } });
  const printLink = await api.getReleasedGalleryPrintLink("site-a", "gallery-a", "access-a");
  assert.deepEqual(Array.from(printLink.bundle.assets.map((entry: any) => entry.itemId)), [f.item.id, item.id]);
});


test("all-photo delivery snapshots only photographer-approved private gallery photos and bypasses selection", async () => {
  const f:any=fixture();
  Object.assign(f.gallery,{proofingEnabled:false,packageProductId:null,purchasedOrderId:null,extraPhotoAddOnId:null,purchase:null,
    bookingId:"booking-a",booking:{siteId:"site-a",clientId:"client-a",status:"COMPLETED",packageSnapshot:{tierId:"gold",name:"Gold",durationMinutes:60,priceCents:50000,coverage:[],extras:[],deliverables:{finalPhotos:null}}}});
  let creates=0;
  const db:any={portfolioGalleryAccess:{findFirst:async()=>f.access},portfolioProofBundle:{findUnique:async()=>null},portfolioSelectionPurchase:{create:async({data}:any)=>{
    creates++; f.gallery.purchase={...f.purchase,...data,packageProductId:null,extraPhotoAddOnId:null,selections:f.purchase.selections};return f.gallery.purchase;
  }}};
  const api=load(db);
  await api.releaseAllSessionPhotos(db,"token-a","site-a");
  await api.releaseAllSessionPhotos(db,"token-a","site-a");
  assert.equal(creates,1);
  assert.equal(f.gallery.purchase.totalCents,0);
  assert.equal(f.gallery.purchase.selectedCount,1);
  assert.equal((await api.getProofSelection("token-a")).purchase.status,"RELEASED");
  assert.equal(await api.authorizeGalleryOriginal(request),true);
  f.gallery.booking.packageSnapshot.deliverables.finalPhotos=10;
  assert.equal(await api.getProofSelection("token-a"),null);
  await assert.rejects(api.releaseAllSessionPhotos(db,"token-a","site-a"),/does not include all photos/);
  f.gallery.booking.packageSnapshot.deliverables.finalPhotos=null;
  f.gallery.purchase=null;f.asset.siteId="other-site";
  await assert.rejects(api.releaseAllSessionPhotos(db,"token-a","site-a"),/unavailable/);
  assert.equal(creates,1);
});

test("the 14-day deadline gates ZIPs, originals and the delivery view", async () => {
  const f = fixture();
  const api = load({ portfolioGalleryAccess: { findFirst: async () => f.access }, portfolioProofBundle: { findUnique: async () => ({state:"READY", key:"proof-zips/v2/test", sizeBytes:BigInt(10)}) } });
  f.purchase.createdAt = new Date(Date.now() - 14 * 86400000 + 60000);
  assert.equal((await api.getProofSelection("token-a")).purchase.bundle.state, "READY");
  assert.ok(await api.getReleasedProofBundle("token-a", "site-a"));
  f.purchase.createdAt = new Date(Date.now() - 14 * 86400000);
  const expired = (await api.getProofSelection("token-a")).purchase;
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.bundle, null);
  assert.equal(expired.canRetryCheckout, false);
  assert.equal(expired.downloadExpiresAt, new Date(f.purchase.createdAt.getTime() + 14 * 86400000).toISOString());
  assert.equal(await api.getReleasedProofBundle("token-a", "site-a"), null);
  assert.equal(await api.authorizeGalleryOriginal(request), false);
});

test("PostgreSQL serializes two galleries drawing on one paid package", {
  skip: !process.env.BOOKING_TEST_DATABASE_URL,
}, async () => {
  const url = new URL(process.env.BOOKING_TEST_DATABASE_URL!);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  const id = crypto.randomUUID();
  try {
    const tenant = await db.tenant.create({ data: { slug: id, name: "Fixture", sites: { create: { slug: id, name: "Fixture" } } }, include: { sites: true } });
    const siteId = tenant.sites[0].id;
    const client = await db.client.create({ data: { siteId, name: "Fixture", email: "photos@example.invalid" } });
    const product = await db.product.create({ data: { siteId, name: "Package", slug: id, type: "SERVICE_PACKAGE", photoSelectionAllowance: 20 } });
    const order = await db.order.create({ data: { siteId, clientId: client.id, customerName: client.name,
      customerEmail: client.email, orderNumber: id, status: "PAID", totalCents: 5000,
      items: { create: { productId: product.id, name: product.name, unitPriceCents: 5000, lineTotalCents: 5000, photoSelectionAllowance: 1 } },
      payments: { create: { amountCents: 5000, status: "PAID", provider: "STRIPE", providerVerifiedAt: new Date(),
        providerVerifiedLive: true, externalPaymentId: "fixture-capture" } },
    } });
    const galleries = [];
    for (let i = 0; i < 2; i++) {
      const asset = await db.mediaAsset.create({ data: { siteId, driver: "S3", key: id + i, url: "", filename: "fixture.jpg", isPrivate: true } });
      galleries.push(await db.portfolioGallery.create({ data: {
        siteId, clientId: client.id, title: "Fixture", status: "PUBLISHED", visibility: "PRIVATE",
        proofingEnabled: true, downloadEnabled: true, selectionAllowance: 20, selectionCurrency: "USD",
        extraPhotoPriceCents: 900, purchasedOrderId: order.id, packageProductId: product.id,
        items: { create: { mediaAssetId: asset.id, isDownloadable: true } },
        accesses: { create: { siteId, clientId: client.id, recipientEmail: client.email, accessToken: crypto.randomUUID() } },
      }, include: { items: true, accesses: true } }));
    }
    const api = load(db, siteId);
    const requests = await Promise.all(galleries.map(async gallery => {
      const token = gallery.accesses[0].accessToken;
      const view = await api.getProofSelection(token);
      assert.equal(view.includedCount, 1);
      return { token, expectedTermsVersion: view.termsVersion, itemIds: [gallery.items[0].id] };
    }));
    const results = await Promise.allSettled(requests.map(input => api.finalizeProofSelection(input)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const winner = results.findIndex(result => result.status === "fulfilled");
    const other = 1 - winner;
    assert.match(String((results[other] as PromiseRejectedResult).reason), /terms changed/);
    assert.equal((await api.getProofSelection(requests[other].token)).includedCount, 0);
    assert.deepEqual(Array.from((await api.getReleasedProofBundle(requests[winner].token, siteId)).assets, (row: any) => row.itemId), requests[winner].itemIds);
    assert.equal(await api.getReleasedProofBundle(requests[other].token, siteId), null);
    assert.equal(await db.portfolioSelectionPurchase.count({ where: { siteId } }), 1);

    // Older selections can already exceed the single entitlement when this migration is installed.
    const oldGallery = galleries[other];
    const first = await db.portfolioSelectionPurchase.findUniqueOrThrow({ where: { galleryId: galleries[winner].id } });
    await db.portfolioSelectionPurchase.create({ data: {
      galleryId: oldGallery.id, siteId, clientId: client.id, packageProductId: product.id, packageName: product.name,
      selectedCount: 1, allowance: 1, extraCount: 0, extraPriceCents: 900, totalCents: 0, currency: "USD",
      createdAt: new Date(first.createdAt.getTime() + 1),
      selections: { create: { itemId: oldGallery.items[0].id, mediaAssetId: oldGallery.items[0].mediaAssetId! } },
    } });
    assert.equal((await api.getProofSelection(requests[other].token)).purchase.status, "BLOCKED");
    assert.equal(await api.getReleasedProofBundle(requests[other].token, siteId), null);
    assert.equal(await api.authorizeGalleryOriginal({ siteId, galleryId: oldGallery.id, itemId: oldGallery.items[0].id, accessId: oldGallery.accesses[0].id }), false);
    assert.ok(await api.getReleasedProofBundle(requests[winner].token, siteId));
    const [payment] = await db.payment.findMany({ where: { orderId: order.id } });
    await db.payment.update({ where: { id: payment.id }, data: { providerVerifiedLive: false } });
    assert.equal(await api.getReleasedProofBundle(requests[winner].token, siteId), null);
    await db.payment.update({ where: { id: payment.id }, data: { providerVerifiedLive: true, confirmedRefundAt: new Date() } });
    assert.equal(await api.getReleasedProofBundle(requests[winner].token, siteId), null);
  } finally {
    await db.$disconnect();
  }
});

test("booking-linked all-photo delivery is blocked while the booking is unpaid and after a refund", async () => {
  const f = fixture();
  const booking = { siteId: "site-a", clientId: "client-a", status: "PENDING",
    packageSnapshot: { tierId: "all", name: "All", durationMinutes: 60, priceCents: 5000, coverage: [], extras: [], deliverables: { finalPhotos: null } },
    billingDocument: { status: "SENT", totalCents: 5000, currency: "USD", payments: [{ status: "PENDING", amountCents: 5000, currency: "USD", refundedCents: 0, disputedAt: null }] },
  };
  Object.assign(f.gallery, { bookingId: "booking", booking, proofingEnabled: false, packageProductId: null, purchasedOrderId: null, purchasedOrder: null });
  const db = { portfolioGalleryAccess: { findFirst: async () => f.access } };
  const api = load(db);
  await assert.rejects(api.releaseAllSessionPhotos(db, "token-a", "site-a"), /booking must be paid/);
  assert.equal(await api.getReleasedProofBundle("token-a", "site-a"), null);
  booking.status = "CONFIRMED";
  booking.billingDocument.status = "PAID";
  booking.billingDocument.payments[0].status = "PAID";
  assert.ok(await api.getReleasedProofBundle("token-a", "site-a"));
  booking.billingDocument.payments[0].refundedCents = 1;
  assert.equal(await api.getReleasedProofBundle("token-a", "site-a"), null);
});

test("PostgreSQL gives only one cart a one-use coupon before opening checkout", {
  skip: !process.env.BOOKING_TEST_DATABASE_URL,
}, async () => {
  const url = new URL(process.env.BOOKING_TEST_DATABASE_URL!);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  const id = crypto.randomUUID();
  const require = createRequire(import.meta.url);
  const file = "lib/commerce/cart.ts";
  const source = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const api = {} as typeof import("../lib/commerce/cart");
  const mocks: Record<string, unknown> = {
    "server-only": {}, "@/lib/prisma": { prisma: db }, "@/lib/site": {}, "@/lib/audit": {},
    "@/lib/analytics/ecommerce": {}, "@/lib/clients/status": { defaultClientStatus: "active_order" },
  };
  runInNewContext(source, { exports: api, Date, require: (name: string) => name in mocks ? mocks[name] : require(name) });
  try {
    const tenant = await db.tenant.create({ data: { slug: id, name: "Fixture", sites: { create: { slug: id, name: "Fixture" } } }, include: { sites: true } });
    const siteId = tenant.sites[0].id;
    const product = await db.product.create({ data: { siteId, name: "Print", slug: id, status: "ACTIVE", basePriceCents: 1000 } });
    const coupon = await db.coupon.create({ data: { siteId, code: "ONE", type: "FIXED", amountCents: 100, maxRedemptions: 1 } });
    const carts = await Promise.all([1, 2].map(() => db.cart.create({ data: { siteId, couponId: coupon.id,
      items: { create: { productId: product.id, quantity: 1, unitPriceCents: 1000, lineTotalCents: 1000 } },
    } })));
    const results = await Promise.allSettled(carts.map((cart, index) => api.createCheckoutOrderFromCart({
      siteId, cartId: cart.id, customerName: "Test", customerEmail: `buyer-${index}@example.invalid`,
    })));
    const orders = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    assert.equal(orders.filter(order => order.totalCents === 900 && order.couponReservedAt).length, 1);
    assert.ok(orders.every(order => order.totalCents === 900 || order.totalCents === 1000));
    assert.equal((await db.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).redemptionCount, 1);
  } finally {
    await db.$disconnect();
  }
});

test("gallery pricing uses the linked studio service, preserves standalone settings and never writes a second rate", async () => {
  const require = createRequire(import.meta.url);
  let value: unknown = { serviceLibraryItemId: "photo" };
  const photo = { id: "photo", name: "Extra photo", priceCents: 1000, pricingType: "PER_UNIT", deliverables: { finalPhotos: 1 } };
  const services = [
    photo,
    { ...photo, id: "outfit", deliverables: { outfitChanges: 1 } },
    { ...photo, id: "location", deliverables: { locations: 1 } },
    { ...photo, id: "bundle", deliverables: { finalPhotos: 5 } },
    { ...photo, id: "combo", deliverables: { finalPhotos: 1, locations: 1 } }
  ];
  const db = {
    moduleSetting: { findUnique: async () => ({ value }) },
    serviceLibraryItem: {
      findMany: async ({ where }: any) => {
        assert.equal(where.siteId, "studio");
        assert.equal(where.pricingType, "PER_UNIT");
        return services;
      },
      findFirstOrThrow: async ({ where }: any) => {
        assert.equal(where.siteId, "studio");
        assert.equal(where.id, photo.id);
        assert.equal(where.pricingType, "PER_UNIT");
        return photo;
      },
      update: async ({ where, data }: any) => {
        assert.equal(where.siteId, "studio");
        assert.equal(where.pricingType, "PER_UNIT");
        services.find(item => item.id === where.id)!.priceCents = data.priceCents;
      }
    },
    $transaction: (fn: any) => fn(db)
  };
  const api: Record<string, any> = {};
  const mocks: Record<string, unknown> = { "server-only": {}, "@/lib/prisma": { prisma: db }, "./selection-policy": policy };
  runInNewContext(ts.transpileModule(readFileSync("lib/portfolio/download-pricing.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: api, require: (id: string) => mocks[id] ?? require(id) });
  assert.equal(await api.getGalleryDownloadPrice("studio"), 1000);
  await api.saveGalleryDownloadPrice("studio", 1250);
  assert.equal(photo.priceCents, 1250);
  assert.equal(await api.getGalleryDownloadPrice("studio"), 1250);

  const extras: Record<string, any> = {};
  mocks["@/lib/portfolio/download-pricing"] = api;
  mocks["./package-fields"] = require("../lib/scheduling/package-fields");
  mocks["./session-input"] = require("../lib/scheduling/session-input");
  runInNewContext(ts.transpileModule(readFileSync("lib/scheduling/extra-pricing.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: extras, require: (id: string) => mocks[id] ?? require(id) });
  const studio = { siteId: "studio", enabledModuleIds: ["portfolio", "scheduling"] };
  const prices = await extras.getSessionExtraPrices(studio);
  assert.deepEqual(Array.from(prices, (item: any) => item.key), ["gallery-photo", "service-location", "service-outfit"]);
  const form = new FormData();
  for (const row of prices) {
    form.append("rate", row.key);
    form.set("original-" + row.key, String(row.price));
    form.set(row.key, "15.50");
  }
  form.set("service-outfit", "-1");
  await assert.rejects(extras.saveSessionExtraPrices(studio, form));
  assert.equal(photo.priceCents, 1250);
  form.set("service-outfit", "25");
  form.set("service-bundle", "99");
  await extras.saveSessionExtraPrices(studio, form);
  assert.deepEqual(services.map(item => item.priceCents), [1550, 2500, 1550, 1000, 1000]);
  assert.equal(await api.getGalleryDownloadPrice("studio"), 1550);
  await assert.rejects(extras.saveSessionExtraPrices(studio, form), /Prices changed/);
  value = 800;
  assert.equal(await api.getGalleryDownloadPrice("studio"), 800);
});
