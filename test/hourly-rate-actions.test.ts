import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { hourlyPriceCents, hourlyRateInputSchema } from "../lib/scheduling/pricing";
import { readSessionOffering } from "../lib/scheduling/session-offering";
import { serviceLibraryInputSchema, serviceLibraryItemSchema } from "../lib/scheduling/service-library";
import { slugify } from "../lib/slug";

test("rates and included services validate permissions and business scope before writing", async () => {
  let allowed = true;
  let rateAvailable = true;
  const writes: Array<{ where?: { siteId: string }; data: { siteId?: string; amountCents?: number } }> = [];
  const categories = new Map([["studio", { name: "Studio" }]]);
  const require = createRequire(import.meta.url);
  const db = {
    service: { findMany: async ({ where }: { where: { siteId: string } }) => { assert.equal(where.siteId, "site-a"); return [{ pricingType: "FLAT_RATE", hourlyRateId: null, durationMinutes: 60, sessionOffering: { coverageItems: [], addOns: [], tiers: [{ id: "hourly", name: "Hourly package", durationMinutes: 90, priceCents: 100, coverageIds: [], pricingType: "HOURLY", hourlyRateId: "rate" }] } }]; } },
    hourlyRate: {
      findFirst: async ({ where }: { where: { id: string; siteId: string } }) => { assert.equal(where.siteId, "site-a"); return rateAvailable ? { id: where.id } : null; },
      update: async (query: typeof writes[number]) => { writes.push(query); return { id: "rate", name: "Standard", ...query.data }; },
      create: async (query: typeof writes[number]) => { writes.push(query); return { id: "rate", name: "Standard", ...query.data }; }
    },
    serviceCategory: {
      findFirst: async ({ where }: { where: { siteId: string; name: string | { equals: string } } }) => {
        assert.equal(where.siteId, "site-a");
        const name = where.name;
        return [...categories.values()].find(row => typeof name === "string" ? row.name === name : row.name.toLowerCase() === name.equals.toLowerCase());
      },
      count: async ({ where }: { where: { siteId: string } }) => { assert.equal(where.siteId, "site-a"); return categories.size; },
      createMany: async ({ data, skipDuplicates }: { data: { siteId: string; slug: string; name: string }; skipDuplicates: boolean }) => {
        assert.equal(data.siteId, "site-a");
        assert.equal(skipDuplicates, true);
        if (!categories.has(data.slug)) categories.set(data.slug, { name: data.name });
      },
      findUniqueOrThrow: async ({ where }: { where: { siteId_slug: { siteId: string; slug: string } } }) => {
        assert.equal(where.siteId_slug.siteId, "site-a");
        return categories.get(where.siteId_slug.slug);
      }
    },
    serviceLibraryItem: {
      findFirst: async ({ where }: { where: { siteId: string; category: string | { equals: string } } }) => {
        assert.equal(where.siteId, "site-a");
        return (typeof where.category === "string" ? where.category : where.category.equals) === "Legacy" ? { category: "Legacy" } : null;
      },
      create: async ({ data }: { data: object }) => { writes.push({ data }); return { id: "item", ...data }; }
    }
  };
  const mocks: Record<string, unknown> = {
    "@/lib/scheduling/service-library-store": { libraryItemForDisplay: (item: object) => serviceLibraryItemSchema.parse({ ...item, imageFraming: undefined }) },
    "@/lib/auth": { requireAdmin: async (permission: string) => { assert.equal(permission, "scheduling:manage"); if (!allowed) throw new Error("Forbidden"); } },
    "@/lib/site": { getSiteSettings: async () => ({ siteId: "site-a" }) },
    "@/lib/prisma": { prisma: db },
    "@/lib/slug": { slugify },
    "@/lib/scheduling/pricing": { hourlyRateInputSchema, hourlyPriceCents },
    "@/lib/scheduling/session-offering": { readSessionOffering },
    "@/lib/scheduling/service-library": { serviceLibraryInputSchema, serviceLibraryItemSchema },
    "next/cache": { revalidatePath: () => {} }
  };
  function load(path: string) {
    const exports: Record<string, (input: unknown) => Promise<{ category?: string; error?: string }>> = {};
    runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, require: (id: string) => mocks[id] ?? require(id) });
    return exports;
  }
  const rates = load("modules/scheduling/rate-actions.ts");
  const library = load("modules/scheduling/service-library-actions.ts");
  await rates.saveHourlyRateAction({ id: "rate", name: "Standard", amount: "125.50" });
  assert.equal(writes[0].where?.siteId, "site-a");
  assert.equal(writes[0].data.amountCents, 12550);
  assert.match((await rates.saveHourlyRateAction({ id: "rate", name: "Standard", amount: "9999999.99" })).error!, /existing package/);
  assert.equal(writes.length, 1);
  const item = { name: "Coverage", description: "", category: "", tags: "", pricingType: "HOURLY", hourlyRateId: "foreign-rate" };
  rateAvailable = false;
  assert.match((await library.saveServiceLibraryItemAction(item)).error!, /from this business/);
  assert.equal(writes.length, 1);
  const unpricedItem = { ...item, availableAsAddOn: false };
  assert.match((await library.saveServiceLibraryItemAction({ ...unpricedItem, category: "Typo" })).error!, /Choose a saved category/);
  assert.equal(writes.length, 1);
  assert.equal((await library.saveServiceLibraryItemAction({ ...unpricedItem, category: "Legacy" })).error, undefined);
  assert.match((await library.saveServiceLibraryCategoryAction(" ")).error!, /Enter a category name/);
  assert.equal((await library.saveServiceLibraryCategoryAction(" studio ")).category, "Studio");
  const saved = await Promise.all(["Events", "events"].map(name => library.saveServiceLibraryCategoryAction(name)));
  assert.deepEqual(saved.map(result => result.category), ["Events", "Events"]);
  assert.equal((await library.saveServiceLibraryCategoryAction("Studio!")).category, "Studio!");
  assert.equal(categories.get("studio-2")?.name, "Studio!");
  assert.equal((await library.saveServiceLibraryCategoryAction("Legacy")).category, "Legacy");
  assert.equal((await library.saveServiceLibraryItemAction({ ...unpricedItem, category: "Events" })).error, undefined);
  assert.equal(writes.length, 3);
  allowed = false;
  await assert.rejects(rates.saveHourlyRateAction({ name: "Standard", amount: "1" }), /Forbidden/);
  await assert.rejects(library.saveServiceLibraryItemAction(item), /Forbidden/);
  await assert.rejects(library.saveServiceLibraryCategoryAction("Unauthorized"), /Forbidden/);
  assert.equal(writes.length, 3);
});
