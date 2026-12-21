import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("a gallery grant uses only confirmed choices and preview tokens cannot fetch originals", async () => {
  const scope = { siteId: "studio", galleryId: "gallery", accessId: "access" };
  const asset = { id: "private-asset" };
  const photo = { ...scope, itemId: "picked-photo", assetId: asset.id };
  const offer = { id: crypto.randomUUID(), ref: "photo-print", name: "Photo Print", size: "8×10", finish: "Lustre",
    fixedCents: 1500, costCents: 300, dynamic: true, selections: {} };
  const originalLoad = Module._load;
  const previous = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY;
  let released = true;
  let shopping = false;
  let assetLookups = 0;
  const substitutes = {
    "server-only": {},
    "@/lib/prisma": { prisma: { printPricing: { findUnique: async () => ({ offers: [offer] }) } } },
    "@/lib/site": { getSiteSettings: async () => ({ siteId: scope.siteId, enabledModuleIds: ["portfolio"] }) },
    "@/lib/portfolio/purchases": {
      galleryShoppingSelection: async (siteId, galleryId, accessId) =>
        (released || shopping) && siteId === scope.siteId && galleryId === scope.galleryId && accessId === scope.accessId
          ? { downloads: shopping ? { count: 1, cents: 1500 } : null, assets: [{ itemId: photo.itemId, asset }] } : null,
      getReleasedGalleryPrintLink: async (siteId, galleryId, accessId) =>
        released && siteId === scope.siteId && galleryId === scope.galleryId && accessId === scope.accessId
          ? { accessToken: "private-gallery-token" } : null,
      galleryPrintLabAsset: async source => { assetLookups++; return released && source.assetId === asset.id ? asset : null; },
    },
  };
  process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY = "synthetic-gallery-print-signing-key-for-local-tests";
  Module._load = function (id, ...args) {
    return Object.hasOwn(substitutes, id) ? substitutes[id] : originalLoad.call(this, id, ...args);
  };
  try {
    const shop = require("../lib/prints/gallery-shop");
    const grant = await shop.galleryPrintGrant(scope);
    assert.equal(await shop.galleryPrintCollection("another-studio", grant), null);
    assert.equal(await shop.assignedGalleryPrint(scope.siteId, grant, "unpicked-photo", offer.id), null);
    assert.equal((await shop.assignedGalleryPrint(scope.siteId, grant, photo.itemId, offer.id)).source.assetId, asset.id);
    const collection = await shop.galleryPrintCollection(scope.siteId, grant);
    assert.deepEqual(collection.artworks.map(({ id, title }) => ({ id, title })), [{ id: photo.itemId, title: "Photo 1" }]);
    const preview = new URL(collection.artworks[0].imageUrl, "https://local.example").searchParams.get("token");
    assert.equal(await shop.readGalleryPrintImage(photo, preview, false), null);
    assert.equal(await shop.readGalleryPrintImage({ ...photo, itemId: "unpicked-photo" }, preview, true), null);
    assert.equal(assetLookups, 0);
    assert.deepEqual(await shop.readGalleryPrintImage(photo, preview, true), asset);
    const returnRoute = require("../app/api/prints/gallery-return/[accessId]/route");
    const goBack = (cookie, accessId = scope.accessId, search = "") => returnRoute.GET({
      nextUrl: new URL("https://admin.jazzrphotography.com/api/prints/gallery-return/" + accessId + search), cookies: { get: name =>
      name === shop.galleryPrintReturnCookie && cookie ? { value: cookie } : undefined } }, { params: Promise.resolve({ accessId }) });
    assert.equal((await goBack(null)).status, 404);
    assert.equal((await goBack(grant, "other-gallery-access")).status, 404);
    const back = await goBack(grant);
    assert.equal(back.status, 303);
    assert.equal(back.headers.get("location"), "/proofs/private-gallery-token");
    assert.equal(back.headers.get("referrer-policy"), "no-referrer");
    const resumed = new URL((await goBack(grant, scope.accessId, "?resume=1&cart&photo=picked-photo&redirect=https://untrusted.example")).headers.get("location"));
    assert.equal(resumed.origin, "https://jazzrphotography.com");
    assert.equal(resumed.searchParams.get(shop.galleryAccessParam), scope.accessId);
    assert.equal(resumed.searchParams.get("photo"), "picked-photo");
    assert.equal(resumed.searchParams.has("cart"), true);
    assert.equal(resumed.searchParams.has("redirect"), false);
    assert.equal(new URLSearchParams(resumed.hash.slice(1)).get("gallery"), grant);
    for (const [credential, accessId] of [[null, scope.accessId], [grant, "other-gallery-access"]]) {
      const denied = new URL((await goBack(credential, accessId, "?resume=1")).headers.get("location"));
      assert.equal(denied.searchParams.get("gallery-session"), "unavailable");
      assert.equal(denied.hash, "");
    }
    released = false;
    shopping = true;
    assert.equal((await shop.galleryPrintCollection(scope.siteId, grant)).downloads.cents, 1500);
    assert.equal((await shop.readGalleryPrintImage(photo, preview, true)).proofOnly, true);
    const lab = new URL(await shop.galleryPrintImagePath(photo, false), "https://local.example").searchParams.get("token");
    assert.equal(await shop.readGalleryPrintImage(photo, lab, false), null);
    shopping = false;
    assert.equal(await shop.galleryPrintCollection(scope.siteId, grant), null);
    assert.equal(await shop.readGalleryPrintImage(photo, preview, true), null);
    assert.equal((await goBack(grant)).status, 404);
  } finally {
    Module._load = originalLoad;
    if (previous === undefined) delete process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY;
    else process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY = previous;
  }
});
