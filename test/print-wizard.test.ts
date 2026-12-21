import assert from "node:assert/strict";
import test from "node:test";
import { PRINT_PRODUCTS, printDimensions, printFinishLabel, printProduct } from "../clients/print-preview/catalog";
import { configuredPrintPrice, pricedOffers, publishedOption, retailCents } from "../lib/prints/pricing";
import { printOptionsSchema } from "../lib/prints/validation";

test("legacy photo offers and six WHCC display families retain distinct server terms", () => {
  assert.equal(PRINT_PRODUCTS.length, 6);
  assert.equal(printProduct({}).id, "photo-print");
  assert.deepEqual(printDimensions("16×20"), { width: 16, height: 20 });
  assert.deepEqual(printDimensions("bad input"), { width: 8, height: 10 });
  assert.deepEqual(["Pearl", "lustre", "Deep Matte", "Smooth Matte"].map(printFinishLabel), ["High Gloss", "Semi-Gloss", "Matte", "Smooth Matte"]);
  const options = [
    { id: "photo", size: "8×10", finish: "Matte", priceCents: 2500 },
    { id: "art", product: "fine-art-print", size: "8×10", finish: "Matte", priceCents: 3500 },
    { id: "metal", product: "metal-print", size: "8×10", finish: "White base", priceCents: 5500 }
  ];
  assert.equal(printOptionsSchema.parse(options).length, 3);
  assert.throws(() => printOptionsSchema.parse([...options, { ...options[1], id: "duplicate" }]));
  assert.throws(() => printOptionsSchema.parse([{ ...options[0], product: "unsupported-lab-product" }]));
});

test("fixed studio prices take precedence over markup, and unpriced products stay unavailable", () => {
  assert.equal(retailCents({ fixedCents: 1200, costCents: 900 }, 5000), 1200);
  assert.equal(retailCents({ fixedCents: null, costCents: 1001 }, 2500), 1251);
  assert.equal(retailCents({ fixedCents: null, costCents: 1001 }, 0), 1001);
  assert.equal(retailCents({ fixedCents: null, costCents: 1001 }, null), null);
  assert.equal(retailCents({ fixedCents: null, costCents: null }, 2500), null);
  const offer = { id: crypto.randomUUID(), ref: "bamboo-panel", name: "Bamboo panel", size: "10×10", finish: "Bamboo", selections: {}, costCents: 1020, fixedCents: null };
  const option = publishedOption(offer, 2500);
  assert.equal(printOptionsSchema.parse([option])[0].priceCents, 1275);
  assert.equal(printProduct(option!).name, "Bamboo panel");
});

test("studio rounding applies once to marked-up unit prices, including configured wall art", () => {
  const offer = { id: crypto.randomUUID(), ref: "framed-print", name: "Frame", size: "18×24", finish: "Black",
    selections: {}, dynamic: true as const, costCents: 13790, fixedCents: null };
  const [rounded] = pricedOffers({ offers: [offer], normalizePrices: true });
  assert.equal(publishedOption(offer, 1500)?.priceCents, 15859);
  assert.equal(publishedOption(rounded, 1500)?.priceCents, 15999);
  assert.equal(configuredPrintPrice(rounded, 13790, 1500).priceCents, 15999);
  assert.equal(configuredPrintPrice(rounded, 13912, 1500).priceCents, 15999);
  assert.equal(configuredPrintPrice(rounded, 10000, 1500).priceCents, 11599);
  assert.equal(configuredPrintPrice(rounded, 13790, 0).priceCents, 13790);
  assert.equal(configuredPrintPrice({ ...rounded, fixedCents: 15010 }, 13790, 1500).priceCents, 15010);
  assert.equal(configuredPrintPrice(rounded, 0, 1500).priceCents, null);
  assert.equal(configuredPrintPrice(rounded, 500000, 10000).priceCents, null);
});

test("fixed catalog pricing passes through only the cost above the base", () => {
  const offer = { id: crypto.randomUUID(), ref: "framed-print", name: "Framed print", size: "8×10", finish: "Standard",
    selections: {}, dynamic: true as const, costCents: 7645, fixedCents: 12000 };
  assert.deepEqual(configuredPrintPrice(offer, 8545, 3000), { priceCents: 12900, upgradeCents: 900 });
  assert.deepEqual(configuredPrintPrice(offer, 7645, 3000), { priceCents: 12000, upgradeCents: 0 });
  assert.deepEqual(configuredPrintPrice(offer, 7400, 3000), { priceCents: 12000, upgradeCents: 0 });
  assert.deepEqual(configuredPrintPrice({ ...offer, fixedCents: null }, 8545, 0), { priceCents: 8545, upgradeCents: 0 });
  assert.deepEqual(configuredPrintPrice({ ...offer, fixedCents: null }, 8545, 3000), { priceCents: 11109, upgradeCents: 0 });
  assert.equal(configuredPrintPrice({ ...offer, costCents: null }, 8545, 3000).priceCents, null);
});
