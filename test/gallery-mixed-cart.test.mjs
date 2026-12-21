import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("mixed checkout extends one pending gallery payment and sends only prints to the lab", async () => {
  const original = Module._load;
  const design = crypto.randomUUID();
  const quantity = 12;
  const offer = { id: crypto.randomUUID(), name: "Photo Print", fixedCents: 550, costCents: 100, dynamic: true };
  const session = { id: design, completedAt: new Date(), environment: "live", providerItemId: "configured", providerProductId: "photo" };
  const item = { offer, session, quantity, art: {}, clientPhoto: true, purchaseId: "selection", accessId: "access", downloads: { cents: 3000 } };
  const payment = { id: "payment", amountCents: 3000, provider: "STRIPE", status: "PENDING", rawSummary: {} };
  const purchase = { id: "selection", orderId: "existing", totalCents: 3000 };
  const order = { payments: [payment] };
  let quote;
  const update = row => async ({ data }) => Object.assign(row, data);
  const db = {
    $transaction: fn => fn(db), $queryRaw: async () => [session],
    printCheckout: {
      findFirst: async () => null,
      create: async ({ data }) => quote = { ...data, id: "quote", createdAt: new Date() },
      findFirstOrThrow: async () => quote, findUniqueOrThrow: async () => quote,
      update: args => update(quote)(args),
    },
    product: { upsert: async ({ create }) => ({ id: create.slug }) },
    order: { findFirstOrThrow: async () => order, update: update(order) },
    payment: { update: update(payment) },
    portfolioSelectionPurchase: { findFirstOrThrow: async () => purchase, update: update(purchase) },
  };
  const mocks = {
    "server-only": {}, "@/lib/prisma": { prisma: db }, "@/lib/site": { getSiteSettings: () => ({ siteId: "studio", commerceTaxEnabled: true, commerceTaxRateBps: 1000 }) },
    "@/lib/payments/registry": { resolvePaymentProviderForSite: () => "STRIPE" },
    "@/lib/payments/checkout": {}, "./configure": {}, "./source": {},
    "@/lib/portfolio/checkout-recovery": { recoverGalleryCheckout: async ({ purchaseId }) => {
      assert.equal(purchaseId, purchase.id);
      return { checkoutUrl: "https://pay.example.test/one" };
    } },
    "./editor": { orderedPrints: () => new Set(), parsePrintCart: () => [{ design, quantity }], finishedPrintCart: () => [item], readEditedItem: row => row, editorFingerprint: () => "same" },
    "./provider": { livePrintsEnabled: () => true, whccRequest: async (_, path, body) => {
      assert.equal(path, "commerce/submissions/calculate");
      assert.deepEqual(body.items, [{ configuredProductId: "configured", quantity }]);
      return { accountId: "lab", validation: { isValidForSubmit: true },
        items: [{ configuredProductId: "configured", unitPrice: { code: "USD", value: "1.00" } }],
        totalPrice: { subtotals: { shipping: { code: "USD", value: "4.95" } } } };
    } },
  };
  Module._load = function(id, ...args) { return Object.hasOwn(mocks, id) ? mocks[id] : original.call(this, id, ...args); };
  try {
    const { quoteArtwork, payPrintQuote } = require("../lib/prints/checkout");
    const q = await quoteArtwork("photo", "cart." + design + "~" + quantity, { name: "Test", email: "buyer@example.test" });
    assert.deepEqual([q.subtotalCents, q.taxCents, q.shippingCents], [9600, 660, 495]);
    item.downloads = null;
    await assert.rejects(payPrintQuote(q.id), /gallery changed/);
    item.downloads = { cents: 3000 };
    payment.externalCheckoutSession = "started";
    await assert.rejects(payPrintQuote(q.id), /already started/);
    assert.equal(payment.amountCents, 3000);
    payment.externalCheckoutSession = null;
    assert.equal(await payPrintQuote(q.id), "https://pay.example.test/one");
    assert.equal(quote.orderId, "existing");
    assert.equal(payment.amountCents, 10755);
    assert.equal(purchase.totalCents, 10755);
    assert.equal(order.totalCents, 10755);
    assert.equal(order.items.create.length, 1);
    assert.equal(order.items.create[0].quantity, quantity);
    assert.equal(order.items.create[0].lineTotalCents, 6600);
    assert.equal(order.items.create[0].productId, "whcc-print-" + offer.id);
  } finally { Module._load = original; }
});
