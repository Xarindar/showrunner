import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("the hosted editor waits for the selected photo and stops if WHCC rejects it", async () => {
  const calls = [];
  let polledStatus = "ready";
  const previousOrigin = process.env.WHCC_EDITOR_CALLBACK_ORIGIN;
  const originalLoad = Module._load;
  const assetUrl = "https://example.test/selected-photo.jpg";
  const basePath = "commerce/configured-products";
  const substitutes = {
    "server-only": {},
    "@/lib/prisma": { prisma: { printEditorSession: {
      deleteMany: async () => {},
      create: async ({ data }) => ({ ...data, id: "session" }),
    } } },
    "./configure": {
      assignedOffer: async () => ({ art: { id: "art", mediaAssetId: "selected-photo" }, offer: { ref: "framed-print", dynamic: true } }),
      configureProduct: async () => ({ ready: true, effective: {} }),
    },
    "./source": { localPrintImageUrl: asset => asset === "selected-photo" ? assetUrl : undefined },
    "./provider": {
      livePrintsEnabled: async () => true,
      whccRequest: async (_site, path, body) => {
        calls.push(path);
        if (path === basePath) {
          assert.deepEqual(body.configuredProducts[0].images, [{ url: assetUrl, printUrl: assetUrl }]);
          return { items: [{ configuredProductId: "configured", productId: "framed", status: "processing" }] };
        }
        if (path === basePath + "?ids=configured") {
          return { items: [{ configuredProductId: "configured", status: polledStatus }] };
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
    const { openPrintEditor, parsePrintCart } = require("../lib/prints/editor");
    const designs = Array.from({ length: 12 }, () => crypto.randomUUID());
    assert.deepEqual(parsePrintCart(designs.join(",")), designs.map(design => ({ design, quantity: 1 })));
    assert.deepEqual(parsePrintCart(designs[0] + "~12"), [{ design: designs[0], quantity: 12 }]);
    for (const invalid of ["~0", "~10001", "~1.5", "~1," + designs[0]]) {
      assert.equal(parsePrintCart(designs[0] + invalid), null);
    }
    const open = () => openPrintEditor("studio", "art", crypto.randomUUID(), "https://shop.example.test", "/prints");
    assert.equal(await open(), "https://editor.dragdrop.design/editor/configured");
    assert.deepEqual(calls.splice(0), [basePath, basePath + "?ids=configured", basePath + "/configured/edit-link"]);
    polledStatus = "failed";
    await assert.rejects(open(), /could not be prepared for editing/);
    assert.deepEqual(calls, [basePath, basePath + "?ids=configured"]);
  } finally {
    Module._load = originalLoad;
    if (previousOrigin === undefined) delete process.env.WHCC_EDITOR_CALLBACK_ORIGIN;
    else process.env.WHCC_EDITOR_CALLBACK_ORIGIN = previousOrigin;
  }
});
