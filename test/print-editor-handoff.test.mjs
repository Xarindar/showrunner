import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("the hosted editor waits for the selected photo and stops if WHCC rejects it", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (fn, ms) => { now += ms; fn(); });
  let readyAt = now;
  const calls = [];
  let polledStatus = "ready";
  const previousOrigin = process.env.WHCC_EDITOR_CALLBACK_ORIGIN;
  const originalLoad = Module._load;
  const assetUrl = "https://example.test/selected-photo.jpg";
  const basePath = "commerce/configured-products";
  let saved;
  let quotedCents = 500;
  let expectedSelections = { size: "8x10" };
  const substitutes = {
    "server-only": {},
    "@/lib/prisma": { prisma: { printCheckout: { findMany: async () => [] }, printEditorSession: {
      deleteMany: async () => {},
      create: async ({ data }) => (saved = { ...data, id: crypto.randomUUID() }),
      findFirst: async ({ where }) => where.id === saved?.id && (!where.completedAt || saved.completedAt) ? saved : null,
      updateMany: async ({ data }) => {
        if (saved.completedAt) return { count: 0 };
        saved = { ...saved, ...data };
        return { count: 1 };
      },
    } } },
    "./configure": {
      assignedOffer: async (_, id) => id === "art" ? { art: { id, mediaAssetId: "selected-photo" },
        offer: { ref: "framed-print", name: "Frame", size: "8×10", dynamic: true, fixedCents: null, costCents: 500, selections: { size: "8x10" } }, markupBps: 0 } : null,
      configureProduct: async (_site, _offer, _markup, selections) => ({ ready: true, effective: selections, priceCents: quotedCents }),
    },
    "./source": { localPrintImageUrl: asset => asset === "selected-photo" ? assetUrl : undefined },
    "./provider": {
      livePrintsEnabled: async () => true,
      whccRequest: async (_site, path, body) => {
        calls.push(path);
        if (path === basePath) {
          assert.deepEqual(body.configuredProducts[0].selections, expectedSelections);
          assert.deepEqual(body.configuredProducts[0].images, [{ url: assetUrl, printUrl: assetUrl }]);
          return { items: [{ configuredProductId: "configured", productId: "framed", status: "processing" }] };
        }
        if (path === basePath + "?ids=configured") {
          return { items: [{ configuredProductId: "configured", status: now < readyAt ? "processing" : polledStatus }] };
        }
        if (path === "commerce/submissions/calculate") {
          assert.deepEqual(body.items, [{ configuredProductId: "configured", quantity: 2 }]);
          return { items: [{ ...body.items[0], productId: "framed", isValidForOrder: true,
            unitPrice: { code: "USD", value: "5.00" }, previewUrl: assetUrl, selectionsSummary: [] }] };
        }
        assert.equal(path, basePath + "/configured/edit-link");
        return { actions: { edit: { url: "https://editor.dragdrop.design/editor/configured" } } };
      },
    },
  };
  process.env.WHCC_EDITOR_CALLBACK_ORIGIN = "https://shop.example.test";
  Module._load = function (id, ...args) {
    return Object.hasOwn(substitutes, id) ? substitutes[id] : originalLoad.call(this, id, ...args);
  };
  try {
    const { openPrintEditor, parsePrintCart, printEditorCartReview, finishedPrintCart, shippingPrintCart } = require("../lib/prints/editor");
    const designs = Array.from({ length: 12 }, () => crypto.randomUUID());
    assert.deepEqual(parsePrintCart(designs.join(",")), designs.map(design => ({ design, quantity: 1 })));
    assert.deepEqual(parsePrintCart(designs[0] + "~12"), [{ design: designs[0], quantity: 12 }]);
    for (const invalid of ["~0", "~10001", "~1.5", "~1," + designs[0]]) {
      assert.equal(parsePrintCart(designs[0] + invalid), null);
    }
    const open = () => openPrintEditor("studio", "art", crypto.randomUUID(), "https://shop.example.test", "/prints");
    assert.equal(await open(), "https://editor.dragdrop.design/editor/configured");
    assert.deepEqual(calls.splice(0), [basePath, basePath + "?ids=configured", basePath + "/configured/edit-link"]);
    const quick = (artwork = "art", path = "/prints", choices, wall) =>
      openPrintEditor("studio", artwork, crypto.randomUUID(), "https://shop.example.test", path, choices, undefined, 2, wall);
    assert.equal(await quick("unassigned"), null);
    assert.equal(await quick("art", "/prints?gallery-print"), null);
    assert.equal(await quick("art", "/prints", { size: "custom" }), null);
    quotedCents = 600;
    assert.equal(await quick(), null);
    assert.equal(await quick("art", "/prints", undefined, { size: "16x24", unitCents: 500 }), null);
    assert.equal(await quick("art", "/prints", undefined, { size: "20x30", unitCents: 600 }), null);
    assert.deepEqual(calls, []);
    expectedSelections = { size: "16x24", moulding: "gallery_fine_black" };
    assert.equal(await quick("art", "/prints", undefined, { size: "16x24", unitCents: 600 }), saved.id);
    assert.deepEqual(calls.splice(0), [basePath, basePath + "?ids=configured", "commerce/submissions/calculate"]);
    expectedSelections = { size: "8x10" };
    quotedCents = 500;
    polledStatus = "ready";
    assert.equal(await quick(), saved.id);
    assert.ok(saved.completedAt);
    assert.equal(saved.gallerySource, undefined);
    assert.deepEqual(calls.splice(0), [basePath, basePath + "?ids=configured", "commerce/submissions/calculate"]);
    const deferred = () => openPrintEditor("studio", "art", crypto.randomUUID(), "https://shop.example.test",
      "/prints", undefined, undefined, 2, undefined, true);
    readyAt = now + 74000;
    const beforeAdd = now;
    const design = await deferred();
    assert.equal(design, saved.id);
    assert.equal(now, beforeAdd);
    assert.equal(saved.completedAt, null);
    assert.deepEqual(calls.splice(0), [basePath]);
    const lines = [{ design, quantity: 2 }];
    assert.equal(await finishedPrintCart("studio", lines), null);
    assert.equal((await shippingPrintCart("studio", lines, "art"))[0].session.id, design);
    saved.returnTokenHash = "editing";
    assert.equal(await shippingPrintCart("studio", lines, "art"), null);
    saved.returnTokenHash = null;
    const [pending] = await printEditorCartReview("studio", lines);
    assert.equal(pending.pending, true);
    assert.equal(pending.editable, false);
    assert.equal(pending.print.priceCents, 500);
    assert.deepEqual(calls.splice(0), [basePath + "?ids=configured"]);
    now = readyAt;
    const [ready] = await printEditorCartReview("studio", lines);
    assert.equal(ready.pending, undefined);
    assert.equal(ready.editable, true);
    assert.equal(ready.print.priceCents, pending.print.priceCents);
    assert.ok(await finishedPrintCart("studio", lines));
    calls.length = 0;
    readyAt = now + 74000;
    assert.equal(await quick(), saved.id);
    assert.equal(calls.at(-1), "commerce/submissions/calculate");
    calls.length = 0;
    readyAt = now + 150000;
    await assert.rejects(quick(), /could not be prepared/);
    assert(!calls.includes("commerce/submissions/calculate"));
    calls.length = 0;
    readyAt = now;
    polledStatus = "failed";
    await assert.rejects(open(), /could not be prepared for editing/);
    assert.deepEqual(calls, [basePath, basePath + "?ids=configured"]);
  } finally {
    Module._load = originalLoad;
    if (previousOrigin === undefined) delete process.env.WHCC_EDITOR_CALLBACK_ORIGIN;
    else process.env.WHCC_EDITOR_CALLBACK_ORIGIN = previousOrigin;
  }
});
