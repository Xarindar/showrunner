import assert from "node:assert/strict";
import test from "node:test";
import Module, { createRequire } from "node:module";
const require = createRequire(import.meta.url);

// Exercise the checkout boundary with provider and persistence doubles. No credentials or network.
test("a public print uses the server price, charges shipping, and retries one paid lab submission", async () => {
  const db = { printArtwork: {}, printPricing: {}, printCheckout: {}, order: {} };
  const submitted = [];
  let paid = false;
  let reversed = false;
  let live = true;
  let saved;
  const offer = { id: crypto.randomUUID(), ref: "framed-print", name: "Framed print", size: "8×10", finish: "Black", selections: { size: "8x10" }, costCents: 1000, fixedCents: null };
  const assignment = { id: offer.id, product: "whcc-framed-print", size: offer.size, finish: offer.finish, priceCents: 1 };
  db.printArtwork.findFirst = async () => ({ id: "art", title: "Island", options: [assignment] });
  db.printPricing.findUnique = async () => ({ offers: [offer], markupBps: 2500 });
  db.printCheckout.create = async ({data}) => saved = { ...data, id: "quote", submissionId: null };
  db.printCheckout.findFirst = async () => saved.submissionId ? null : saved;
  db.order.findFirst = async ({ where }) => {
    assert.equal(where.payments.some.providerVerifiedLive, true);
    assert.equal(where.payments.some.confirmedRefundAt, null);
    assert.equal(where.payments.some.disputedAt, null);
    return paid && !reversed ? { id: "order" } : null;
  };
  db.printCheckout.update = async ({data}) => Object.assign(saved, data);
  db.order.update = async () => ({});
  db.$queryRaw = async () => [];
  db.$transaction = (fn) => fn(db);
  let attempts = 0;
  const money = (value) => ({ value, code: "USD" });
  const provider = async (_site, path, body, key) => {
    if (path === "commerce/configured-products") return { items: [{ configuredProductId: "configured", status: "ready" }] };
    if (path.endsWith("/calculate")) return { accountId: "lab", items: [{ configuredProductId: "configured", unitPrice: money("10.01") }], validation: { isValidForSubmit: true }, totalPrice: { subtotals: { shipping: money("4.95") } } };
    assert.equal(path, "commerce/submissions"); submitted.push({key, body});
    if (++attempts === 1) throw new Error("connection interrupted");
    return { id: "lab-submission", accountId: "lab" };
  };
  const loader = Module, original = loader._load;
  const substitutes = {
    "server-only": {}, "@/lib/prisma": { prisma: db }, "@/lib/site": { getSiteSettings: async () => ({siteId:"studio", commerceTaxEnabled:true, commerceTaxAppliesToShipping:true, commerceTaxRateBps: 1000}) },
    "./store": { publishedPrintArtworkWhere: () => ({}) }, "./source": { localPrintImageUrl: () => undefined, labImageUrl: () => "https://example.test/art.jpg" },
    "./provider": { livePrintsEnabled: () => live, whccRequest: provider }, "@/lib/payments/registry": {}, "@/lib/payments/checkout": {},
  };
  loader._load = function(id, ...args) { return Object.hasOwn(substitutes, id) ? substitutes[id] : original.call(this, id, ...args); };
  try {
    const { quoteArtwork, fulfillPaidPrint, shippingForm } = require("../lib/prints/checkout");
    const address = { name:"Test", email:"buyer@example.test", addr1:"1 Test", addr2:"", city:"City", state:"MN", zip:"55121", country:"US" };
    assert(shippingForm.safeParse(address).success);
    assert(!shippingForm.safeParse({ ...address, email: "" }).success);
    for (const field of ["name", "phone", "addr1", "addr2", "city", "state", "zip"]) {
      assert(!shippingForm.safeParse({ ...address, [field]: "4111 1111 1111 1111" }).success);
    }
    assert(!shippingForm.safeParse({ ...address, email: "4111111111111111@example.test" }).success);
    const q = await quoteArtwork("art", offer.id, shippingForm.parse({ ...address, phone: " +1 651-555-0106 " }));
    assert.deepEqual([q.subtotalCents,q.shippingCents,q.taxCents], [1251,495,175]);
    assignment.retailOverrideCents = 3400;
    const fixed = await quoteArtwork("art", offer.id, address);
    assert.deepEqual([fixed.subtotalCents, fixed.shippingCents, fixed.taxCents], [3400, 495, 390]);
    offer.fixedCents = 5000;
    assignment.retailOverrideCents = null;
    assignment.retailMarkupBps = 0;
    const atCost = await quoteArtwork("art", offer.id, address);
    assert.deepEqual([atCost.subtotalCents, atCost.shippingCents, atCost.taxCents], [1001, 495, 150]);
    delete assignment.retailMarkupBps;
    const markup = await quoteArtwork("art", offer.id, shippingForm.parse({ ...address, phone: " +1 651-555-0106 " }));
    assert.deepEqual([markup.subtotalCents, markup.shippingCents, markup.taxCents], [1251, 495, 175]);
    await fulfillPaidPrint("studio","order");
    assert.equal(submitted.length,0);
    paid = true;
    reversed = true;
    await fulfillPaidPrint("studio", "order");
    assert.equal(submitted.length, 0);
    reversed = false;
    const originalStreet = saved.submissionBody.shipping.address.addr1;
    saved.submissionBody.shipping.address.addr1 = "4111 1111 1111 1111";
    await assert.rejects(fulfillPaidPrint("studio", "order"), /saved shipping address cannot be used/);
    assert.equal(submitted.length, 0);
    saved.submissionBody.shipping.address.addr1 = originalStreet;
    await assert.rejects(fulfillPaidPrint("studio","order"));
    await fulfillPaidPrint("studio","order");
    await fulfillPaidPrint("studio","order");
    assert.equal(submitted.length,2);
    assert.deepEqual(submitted[0],submitted[1]);
    assert.equal(submitted[0].key,"order");
    assert.equal(submitted[0].body.shipping.address.phone, "+1 651-555-0106");
    assert.equal(saved.submissionId,"lab-submission");
    live = false;
    const staging = await quoteArtwork("art", offer.id, address);
    assert.equal(staging.environment, "test");
    assert.equal(staging.email, "preview@example.invalid");
    assert.notEqual(staging.submissionBody.shipping.address.addr1, address.addr1);
    db.printCheckout.findMany = async ({ where }) => {
      assert.equal(where.orderId, null);
      assert.ok(where.expiresAt.lte instanceof Date);
      return [{ id: "expired" }];
    };
    let deleted;
    db.printCheckout.deleteMany = async ({ where }) => { deleted = where; };
    await require("../lib/prints/checkout").purgeExpiredPrintQuotes();
    assert.deepEqual(deleted.id.in, ["expired"]);
    assert.equal(deleted.orderId, null);
  } finally { loader._load = original; }
});
