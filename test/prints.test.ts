import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { quotePrints, printOptionsSchema, packagePrintTerms } from "../lib/prints/validation";
import { encryptWhccKey, decryptWhccKey, validateWhccTestKey, hostedPrintSandboxEnabled, localPrintFixturesEnabled, WHCC_TEST_URL } from "../lib/prints/whcc";
import { hasAdminPermission } from "../lib/admin-permissions";

const options = [{ id: "small", size: "5×7", finish: "Lustre", priceCents: 1500 }, { id: "large", size: "8×10", finish: "Matte", priceCents: 2500 }];
const allowances = [{ optionId: "small", quantity: 2 }];
const row = (change = {}) => ({ itemId: "photo", optionId: "small", kind: "included", quantity: 1, ...change });

test("included prints and paid extras stay separate; all prices come from studio terms", () => {
  assert.equal(packagePrintTerms({}), null);
  assert.deepEqual(packagePrintTerms({ printOptions: options, printAllowances: allowances }), { options, allowances });
  assert.throws(() => packagePrintTerms({ printOptions: options, printAllowances: [{ optionId: "unknown", quantity: 2 }] }));
  const quote = quotePrints(options, allowances, [row({ quantity: 2 }), row({ kind: "extra", quantity: 3 }), row({ optionId: "large", kind: "extra" })], ["photo"]);
  assert.equal(quote.remaining[0].remaining, 0);
  assert.equal(quote.extraTotalCents, 7000);
  assert.throws(() => quotePrints(options, allowances, [row({ quantity: 3 })], ["photo"]), /exceeds/);
  assert.throws(() => quotePrints(options, allowances, [row({ optionId: "large" })], ["photo"]), /not included/);
  for (const bad of [row({ itemId: "other-gallery" }), row({ optionId: "unknown" }), row({ quantity: -1 }), row({ quantity: 1.5 }), row({ priceCents: 1 }), row({ quantity: 1000 })]) {
    assert.throws(() => quotePrints(options, allowances, [bad], ["photo"]));
  }
  assert.throws(() => quotePrints(options, allowances, [row(), row()], ["photo"]));
  assert.throws(() => printOptionsSchema.parse([...options, { ...options[0], id: "duplicate-combination" }]));
  assert.equal(quotePrints(options, [], [row({ kind: "extra" })], ["photo"]).extraTotalCents, 1500);
});

test("WHCC encryption is randomized, authenticated and bound to the studio", () => {
  process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY = "synthetic-unit-test-server-secret-32-characters";
  const value = "synthetic-unit-test-key";
  const encrypted = encryptWhccKey(value, "studio-a");
  assert.ok(!encrypted.includes(value));
  assert.notEqual(encrypted, encryptWhccKey(value, "studio-a"));
  assert.equal(decryptWhccKey(encrypted, "studio-a"), value);
  assert.throws(() => decryptWhccKey(encrypted, "studio-b"));
  assert.throws(() => decryptWhccKey(encrypted.slice(0, -4) + "AAAA", "studio-a"));
  delete process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY;
});

test("WHCC validation makes exactly one read-only request to the pinned test host", async () => {
  let count = 0;
  await validateWhccTestKey("synthetic-unit-key", async (url, init) => {
    count++;
    assert.equal(url, WHCC_TEST_URL);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.deepEqual(init?.headers, { Authorization: "Bearer synthetic-unit-key", "WHCC-API-Version": "2026-10" });
    return new Response(JSON.stringify({ contract: "whcc.discovery", operations: [{ method: "GET", path: "/api/v1/catalog/products", writes: false }] }));
  });
  assert.equal(count, 1);
  for (const response of [new Response("synthetic-unit-key", { status: 401 }), new Response("not-json"), new Response(JSON.stringify({ contract: "whcc.discovery", operations: [] }))]) {
    await assert.rejects(validateWhccTestKey("synthetic-unit-key", async () => response), error => error instanceof Error && !error.message.includes("synthetic-unit-key") && error.message.includes("not changed"));
  }
  await assert.rejects(validateWhccTestKey("synthetic-unit-key", async () => { throw new Error("synthetic-unit-key"); }), /not changed/);
});

test("WHCC setup permissions exclude staff, photographers and viewers; mocks fail closed", () => {
  for (const role of ["OWNER", "ADMIN"] as const) assert.ok(hasAdminPermission({ role }, "settings:update"));
  for (const role of ["STAFF", "PHOTOGRAPHER", "VIEWER", "FULFILLMENT", "ACCOUNTANT"] as const) assert.equal(hasAdminPermission({ role }, "settings:update"), false);
  const previous = process.env.LOCAL_PRINT_TEST_MODE;
  process.env.LOCAL_PRINT_TEST_MODE = "0";
  assert.equal(localPrintFixturesEnabled(), false);
  if (previous === undefined) delete process.env.LOCAL_PRINT_TEST_MODE; else process.env.LOCAL_PRINT_TEST_MODE = previous;
});

test("print migration preserves existing records and defaults offers to unpublished", async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE "Site" (id TEXT PRIMARY KEY); CREATE TABLE "MediaAsset" (id TEXT PRIMARY KEY); CREATE TABLE "PortfolioGallery" (id TEXT PRIMARY KEY); INSERT INTO "Site" VALUES (\'studio\'); INSERT INTO "MediaAsset" VALUES (\'art\');');
    await db.exec(readFileSync(new URL("../prisma/migrations/20261201150000_print_preview/migration.sql", import.meta.url), "utf8"));
    await db.exec(`INSERT INTO "PrintArtwork" (id,"siteId","mediaAssetId",title,options,"updatedAt") VALUES ('offer','studio','art','Sample','[]',now());`);
    assert.deepEqual((await db.query('SELECT published FROM "PrintArtwork"')).rows, [{ published: false }]);
    assert.deepEqual((await db.query('SELECT id FROM "MediaAsset"')).rows, [{ id: "art" }]);
  } finally { await db.close(); }
});

test("the hosted WHCC test preview is opt-in and scoped to one production studio", t => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { ...previous, NODE_ENV: "production", WHCC_TEST_PREVIEW_SITE_ID: "" };
  assert.equal(hostedPrintSandboxEnabled("site"), false);
  process.env = { ...process.env, WHCC_TEST_PREVIEW_SITE_ID: "site" };
  assert.equal(hostedPrintSandboxEnabled("site"), true);
  assert.equal(hostedPrintSandboxEnabled("another-site"), false);
  assert.equal(localPrintFixturesEnabled(), false);
  process.env = { ...process.env, NODE_ENV: "development" };
  assert.equal(hostedPrintSandboxEnabled("site"), false);
});
