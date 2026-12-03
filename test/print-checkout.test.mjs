import assert from "node:assert/strict";
import test from "node:test";
import Module, { createRequire } from "node:module";
const require = createRequire(import.meta.url);

// Exercise the checkout boundary with provider and persistence doubles. No credentials or network.
test("a public print uses the server price, charges shipping, and retries one paid lab submission", async () => {
  const db = { printArtwork: {}, printPricing: {}, printCheckout: {}, order: {} };
  const submitted = [];
  let paid = false;
  let saved;
  const offer = { id: crypto.randomUUID(), ref: "framed-print", name: "Framed print", size: "8×10", finish: "Black", selections: { size: "8x10" }, costCents: 1000, fixedCents: null };
  db.printArtwork.findFirst = async () => ({ id: "art", title: "Island", options: [{ id: offer.id, product: "whcc-framed-print", size: offer.size, finish: offer.finish, priceCents: 1 }] });
  db.printPricing.findUnique = async () => ({ offers: [offer], markupBps: 2500 });
  db.printCheckout.create = async ({data}) => saved = { ...data, id: "quote", submissionId: null };
  db.printCheckout.findFirst = async () => saved.submissionId ? null : saved;
  db.order.findFirst = async () => paid ? { id: "order" } : null;
  db.printCheckout.update = async ({data}) => Object.assign(saved, data);
  db.order.update = async () => ({});
  db.$transaction = (calls) => Promise.all(calls);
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
    "./store": { publishedPrintArtworkWhere: () => ({}) }, "./source": { labImageUrl: () => "https://example.test/art.jpg", localPrintImageUrl: () => undefined },
    "./provider": { livePrintsEnabled: () => true, whccRequest: provider }, "@/lib/payments/registry": {}, "@/lib/payments/checkout": {},
  };
  loader._load = function(id, ...args) { return Object.hasOwn(substitutes, id) ? substitutes[id] : original.call(this, id, ...args); };
  try {
    const { quoteArtwork, fulfillPaidPrint } = require("../lib/prints/checkout");
    const q = await quoteArtwork("art", offer.id, { name:"Test", email:"buyer@example.test", addr1:"1 Test", addr2:"", city:"City", state:"MN", zip:"55121", country:"US" });
    assert.deepEqual([q.subtotalCents,q.shippingCents,q.taxCents], [1251,495,175]);
    await fulfillPaidPrint("studio","order");
    assert.equal(submitted.length,0);
    paid = true;
    await assert.rejects(fulfillPaidPrint("studio","order"));
    await fulfillPaidPrint("studio","order");
    await fulfillPaidPrint("studio","order");
    assert.equal(submitted.length,2);
    assert.deepEqual(submitted[0],submitted[1]);
    assert.equal(submitted[0].key,"order");
    assert.equal(saved.submissionId,"lab-submission");
  } finally { loader._load = original; }
});
