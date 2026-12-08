import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { publishedPrintArtworkWhere } from "./store";
import { printOptionsSchema } from "./validation";
import { artworkOffer, configuredPrintPrice, studioOffers, type StudioOffer } from "./pricing";
import { productDetail, exploreOptions } from "./catalog";

export const selectionsSchema = z.record(z.string().regex(/^[\w-]{1,80}$/), z.string().min(1).max(160))
  .refine(value => Object.keys(value).length <= 40);

export async function assignedOffer(siteId: string, artworkId: string, id: string) {
  const [art, pricing] = await Promise.all([
    prisma.printArtwork.findFirst({ where: { ...publishedPrintArtworkWhere(siteId), id: artworkId }, include: { mediaAsset: { select: { updatedAt: true } } } }),
    prisma.printPricing.findUnique({ where: { siteId } }),
  ]);
  if (!art || !pricing) return null;
  const assignment = printOptionsSchema.parse(art.options).find(o => o.id === id);
  if (!assignment) return null;
  const offer = studioOffers.parse(pricing.offers).find(o => o.id === id);
  return offer ? { art, offer: artworkOffer(offer, assignment.retailOverrideCents), markupBps: assignment.retailMarkupBps ?? pricing.markupBps } : null;
}

function mouldingName(id: string, finish: string) {
  // WHCC repeats finish names across collections. Keep the collection and profile distinct.
  const profile = id.replace(/^brimfield_(brown|white)$/, "brimfield_" + finish)
    .replace(/^slim_/, "gallery_slim_").replace("_7_8_", "_⅞″_")
    .replace(/_([12])_25$/, " $1¼″").replace(/_black_3$/, "_black 3″");
  return profile.replaceAll("_", " ").replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

export class InvalidCatalogSelection extends Error {}

export async function configureProduct(siteId: string, offer: StudioOffer, markup: number | null, selections: Record<string, string>) {
  const [detail, initial] = await Promise.all([productDetail(siteId, offer.ref), exploreOptions(siteId, offer.ref, selections)]);
  if (detail.completion !== "api") throw new Error("Editor required");
  let state = initial;
  if (offer.ref === "gallery-wrap" && !selections.gallery_wrap_edge && initial.required.gallery_wrap_edge?.allowedValues?.includes("black_edge")) {
    selections = { ...selections, gallery_wrap_edge: "black_edge" };
    state = await exploreOptions(siteId, offer.ref, selections);
  }
  if (Object.keys(state.invalid).length) throw new InvalidCatalogSelection();
  const catalogFields = detail.configuration?.fields || [];
  const fields = catalogFields.flatMap(field => {
    const choice = state.required[field.field] || state.optional[field.field];
    if (!choice || !field.values) return [];
    const values = field.values.filter(value => value.enabled !== false && choice.allowedValues?.includes(value.id) && choice.workflowChanges?.[value.id] !== "editor_required")
      .map(({ id, name }) => ({ id, name: field.field === "moulding" ? mouldingName(id, name) : name }));
    // Explorer reports accepted optional selections in allowedValues without echoing a resolved value.
    const submitted = selections[field.field];
    const selected = values.some(value => value.id === submitted) ? submitted : "";
    const parent = catalogFields.find(candidate => candidate.values?.some(value => value.id === field.field));
    const fixed = Boolean(state.required[field.field] && choice.value && field.values.filter(value => value.enabled !== false).length === 1);
    return [{ key: field.field, name: field.name, required: Boolean(state.required[field.field]), value: choice.value || selected, values, parent: parent?.field, fixed }];
  });
  for (const [key, value] of Object.entries(selections)) {
    const field = fields.find(f => f.key === key);
    if (field?.value !== value || !field.values.some(v => v.id === value)) throw new InvalidCatalogSelection();
  }
  const primary = ["moulding", "paper", "surface", "canvas_type"].find(key => fields.some(f => f.key === key));
  const priority = (key: string) => key === primary ? 0 : key === "texture" ? 1 : key === "size" ? 2 : key === "gallery_wrap_edge" ? 3 : 4;
  fields.sort((a, b) => priority(a.key) - priority(b.key));
  const labels = fields.flatMap(field => {
    const selected = field.values.find(v => v.id === field.value);
    return selected ? [{ key: field.key, name: field.name, value: selected.name }] : [];
  });
  const size = labels.filter(f => detail.sizedBy.includes(f.key)).map(f => f.value).join(" · ") || "Standard";
  const finish = labels.find(f => ["moulding","surface","paper","canvas_type"].includes(f.key))?.value || "Standard";
  const costCents = state.price?.unit.currency === "USD" ? Math.round(state.price.unit.value * 100) : null;
  const { priceCents, upgradeCents } = configuredPrintPrice(offer, costCents, markup);
  const ready = state.canCreate && !["blocked","editor_required"].includes(state.status.state) && priceCents !== null;
  const effective = Object.fromEntries(fields.filter(f => f.value && f.values.some(v => v.id === f.value)).map(f => [f.key, f.value]));
  const token = offer.id + "." + Buffer.from(JSON.stringify(effective)).toString("base64url");
  return { fields, labels, selections, effective, size, finish, ready, priceCents, upgradeCents, id: token };
}

type Configuration = Awaited<ReturnType<typeof configureProduct>>;

export async function withUpgradePrices(siteId: string, offer: StudioOffer, config: Configuration) {
  if (!offer.dynamic || offer.fixedCents === null || offer.costCents === null) return config.fields;

  const quotes = new Map<string, number | null>();
  const jobs: Array<{ key: string; selections: Record<string, string> }> = [];
  function addQuote(selections: Record<string, string>) {
    const key = JSON.stringify(Object.entries(selections).sort(([left], [right]) => left.localeCompare(right)));
    if (!quotes.has(key)) {
      quotes.set(key, null);
      jobs.push({ key, selections });
    }
    return key;
  }
  const fields = config.fields.map(field => {
    if (field.fixed || !field.values.length) return { field, standard: "", candidates: [] };
    const context = { ...config.selections };
    delete context[field.key];
    for (const child of config.fields) {
      let parent = child.parent;
      const seen = new Set<string>();
      while (parent && !seen.has(parent)) {
        if (parent === field.key) { delete context[child.key]; break; }
        seen.add(parent);
        parent = config.fields.find(candidate => candidate.key === parent)?.parent;
      }
    }
    return { field, standard: addQuote(context), candidates: field.values.map(value => addQuote({ ...context, [field.key]: value.id })) };
  });
  // Bound concurrent catalog calls, and keep an individual unavailable quote from hiding the configuration.
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(jobs.length, 6) }, async () => {
    while (index < jobs.length) {
      const { key, selections } = jobs[index++];
      const result = await exploreOptions(siteId, offer.ref, selections).catch(() => null);
      if (result?.price?.unit.currency === "USD" && !Object.keys(result.invalid).length && result.status.state !== "blocked") {
        quotes.set(key, Math.round(result.price.unit.value * 100));
      }
    }
  }));
  return fields.map(({ field, standard, candidates }) => ({
    ...field,
    values: field.values.map((value, index) => {
      const base = quotes.get(standard);
      const quoted = quotes.get(candidates[index]);
      const upgradeCents = quoted == null || base == null ? 0 : Math.max(0,
        configuredPrintPrice(offer, quoted, null).upgradeCents - configuredPrintPrice(offer, base, null).upgradeCents);
      return upgradeCents ? { ...value, upgradeCents } : value;
    }),
  }));
}
