
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("studio orders use the hosted WHCC design and recover an interrupted submission", async () => {
  const orders = new Map();
  const designs = new Map();
  const match = (record, where) => record && Object.entries(where).every(([key, value]) => {
    if (value?.gt) return record[key] > value.gt;
    if (value && "not" in Object(value)) return record[key] !== value.not;
    return record[key] === value;
  });
  function model(rows, defaults) {
    return {
      async create({ data }) {
        const row = { ...defaults, ...data };
        rows.set(data.id, row);
        return { ...row };
      },
      async count({ where }) { return [...rows.values()].filter(row => match(row, where)).length; },
      async findFirst({ where }) {
        const row = rows.get(where.id);
        return match(row, where) ? { ...row } : null;
      },
      async findUnique({ where }) { return rows.get(where.id) || null; },
      async findUniqueOrThrow({ where }) { return { ...rows.get(where.id) }; },
      async updateMany({ where, data }) {
        const row = rows.get(where.id);
        if (!match(row, where)) return { count: 0 };
        const revision = typeof data.revision === "number" ? data.revision : row.revision + (data.revision?.increment ?? 0);
        Object.assign(row, data, { revision });
        return { count: 1 };
      },
    };
  }
  const db = {
    studioPrintOrder: model(orders, { attemptedAt: null, status: null, submissionId: null, orderNumbers: [], revision: 1 }),
    studioPrintDesign: model(designs, { finishedItemId: null, revision: 1 }),
    async $transaction(callback) { return callback(db); },
  };
  const scope = { siteId: "site", mediaAssetId: "original", requestedById: "owner" };
  let userId = "owner";
  const load = Module._load;
  Module._load = function(id, ...args) {
    if (id === "server-only") return {};
    if (id === "@/lib/prisma") return { prisma: db };
    if (id === "@/lib/auth") return { getAdminUser: async () => ({ id: userId }) };
    if (id === "@/lib/site") return { getSiteSettings: async () => ({ siteId: scope.siteId }) };
    if (id === "./studio-access") return { studioPrintAccess: async () => ({ scope, filename: "Garden.jpg" }) };
    if (id === "./source") return { studioLabImageUrl: () => "https://studio.example/source/original" };
    return load.call(this, id, ...args);
  };
  const previousOrigin = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://studio.example";
  try {
    const { quoteStudioPrint } = require("../lib/prints/studio-quote");
    const { studioPrintAddress } = require("../lib/prints/studio-print-details");
    const { submitStudioPrint, refreshStudioPrintOrder } = require("../lib/prints/studio-orders");
    const { studioPrintProducts, createStudioPrintDesign, acceptStudioPrintEditorReturn } = require("../lib/prints/studio-editor");

    const address = studioPrintAddress.parse({
      name: "Studio", addr1: "123 Test Street", addr2: "", city: "Austin", state: "Texas", zip: "78701", country: "US",
    });
    assert.equal(address.state, "TX");
    assert.equal(studioPrintAddress.safeParse({ ...address, zip: "123" }).success, false);
    const money = value => ({ value, code: "USD" });
    const framed = { ref: "framed-print", name: "Framed Print", completion: "api", kind: "wall-art" };
    const item = { configuredProductId: "saved-frame", productId: "internal-frame", quantity: 2, isValidForOrder: true };
    let price = "19.70";
    let account = "account";
    let submission;
    let redirects;
    const calls = [];
    const client = { async request(path, body, key) {
      calls.push({ path, body, key });
      switch (path) {
        case "catalog/products?limit=200":
          return { products: [framed, { ref: "photo-print", name: "Photo Print", completion: "api", kind: "print" },
            { ref: "album", name: "Album", completion: "editor", kind: "album" }] };
        case "catalog/products/framed-print": return framed;
        case "catalog/products/framed-print/explorer":
          return { required: { size: { value: "5x7", allowedValues: ["5x7"] } }, canCreate: false,
            status: { state: "incomplete", options: [{ action: "add_image", result: "ready_to_create" }] } };
        case "commerce/configured-products":
          assert.equal(body.configuredProducts[0].productId, "framed-print");
          assert.equal(body.configuredProducts[0].images[0].url, "https://studio.example/source/original");
          return { items: [{ configuredProductId: "starter", status: "ready" }] };
        case "commerce/configured-products/starter/edit-link":
          redirects = body.redirects;
          assert.equal(body.settings.productSwitcher, true);
          assert.equal(body.settings.quantitySelector, true);
          return { actions: { edit: { url: "https://editor.dragdrop.design/editor/starter?token=hidden" } } };
        case "commerce/submissions/calculate":
          if (!body.shipping.address) return { accountId: account };
          assert.equal(body.priceBasis, "wholesale");
          assert.equal(body.shipping.address.addr1, address.addr1);
          assert.equal(body.shipping.type, "studio");
          return { accountId: account, validation: { isValidForSubmit: true },
            items: [{ ...item, primaryDisplayName: "5 x 7 Framed print", totalPrice: money("10.00") }],
            totalPrice: { ...money(price), subtotals: { shipping: { ...money("5.00"), label: "Studio Ground" }, salesTax: money("1.70") } } };
        case "commerce/submissions":
          assert.equal(orders.get(key).attemptedAt instanceof Date, true);
          assert.deepEqual(orders.get(key).submissionBody, body);
          assert.deepEqual(body.items, [{ configuredProductId: "saved-frame", quantity: 2 }]);
          submission = { id: "whcc-submission", accountId: "account", reference: body.reference, status: "submitting" };
          throw new Error("connection closed after WHCC accepted");
        case "commerce/submissions/whcc-submission":
          return { ...submission, status: "placed", orders: [{ orderNumber: "WHCC123" }] };
        default:
          assert.equal(new URLSearchParams(path.split("?")[1]).get("reference"), submission.reference);
          return { submissions: [submission] };
      }
    } };

    assert.deepEqual((await studioPrintProducts(client)).map(product => product.ref), ["photo-print", "framed-print"]);
    assert.match(await createStudioPrintDesign(client, scope, "framed-print"), /editor[.]dragdrop[.]design/);
    const callback = new URL(redirects.complete.url.replace("%EDITOR_ID%", "dsp-finished"));
    const id = callback.searchParams.get("design");
    await assert.rejects(quoteStudioPrint(client, scope, id, address), /Finish the print/);
    userId = "someone-else";
    assert.equal(await acceptStudioPrintEditorReturn(callback.searchParams), null);
    userId = "owner";
    assert.equal(await acceptStudioPrintEditorReturn(callback.searchParams), "/admin/modules/media/prints/" + id);
    assert.equal(await acceptStudioPrintEditorReturn(callback.searchParams), null);

    const quote = await quoteStudioPrint(client, scope, id, address);
    assert.equal(quote.summary.totalCents, 1970);
    assert.equal(quote.summary.otherCents, 300);
    assert.equal(quote.summary.taxCents, 170);
    const quoteCall = calls.at(-1);
    assert.deepEqual(quoteCall.body.items, [{ configuredProductId: "dsp-finished" }]);
    assert.equal(calls.filter(call => call.path === "commerce/submissions").length, 0);
    await assert.rejects(submitStudioPrint(client, { ...scope, siteId: "wrong-site" }, id, quote.revision), /unavailable/);
    await assert.rejects(submitStudioPrint(client, scope, id, quote.revision - 1), /latest WHCC quote/);

    account = "different-account";
    await assert.rejects(submitStudioPrint(client, scope, id, quote.revision), /quote changed/);
    account = "account";
    price = "20.70";
    await assert.rejects(submitStudioPrint(client, scope, id, quote.revision), /quote changed/);
    price = "19.70";
    await assert.rejects(submitStudioPrint(client, scope, id, quote.revision), /has not confirmed/);
    const recovered = await refreshStudioPrintOrder(client, scope.siteId, scope.mediaAssetId, id);
    assert.equal(recovered.submissionId, "whcc-submission");
    assert.deepEqual(recovered.orderNumbers, ["WHCC123"]);
    assert.equal((await submitStudioPrint(client, scope, id)).status, "placed");
    assert.equal(calls.filter(call => call.path === "commerce/submissions").length, 1);
  } finally {
    Module._load = load;
    if (previousOrigin === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = previousOrigin;
  }
});

test("WHCC studio source URLs are bound to the studio, image and delivery purpose", () => {
  const original = { secret: process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY, origin: process.env.NEXT_PUBLIC_APP_URL };
  process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY = "f".repeat(48);
  process.env.NEXT_PUBLIC_APP_URL = "https://studio.example";
  try {
    const { studioLabImageUrl, labImageUrl, validStudioLabImage, validLabImage } = require("../lib/prints/source");
    const studio = new URL(studioLabImageUrl("site", "original"));
    const retail = new URL(labImageUrl("site", "original"));
    assert.equal(studio.pathname, "/api/prints/studio-source/original");
    assert(Number(studio.searchParams.get("until")) - Date.now() >= 7 * 24 * 60 * 60_000);
    assert(validStudioLabImage("site", "original", studio.searchParams));
    assert(!validStudioLabImage("other", "original", studio.searchParams));
    assert(!validStudioLabImage("site", "other", studio.searchParams));
    assert(!validStudioLabImage("site", "original", retail.searchParams));
    assert(!validLabImage("site", "original", studio.searchParams));
    studio.searchParams.set("until", String(Date.now() - 60_000));
    assert(!validStudioLabImage("site", "original", studio.searchParams));
  } finally {
    if (original.secret === undefined) delete process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY;
    else process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY = original.secret;
    if (original.origin === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = original.origin;
  }
});
