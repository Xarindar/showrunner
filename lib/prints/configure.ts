import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { artworkSourceWhere } from "./store";
import { printOptionsSchema } from "./validation";
import { retailCents, studioOffers, type StudioOffer } from "./pricing";
import { productDetail, exploreOptions } from "./catalog";

export const selectionsSchema = z.record(z.string().regex(/^[\w-]{1,80}$/), z.string().min(1).max(160))
  .refine(value => Object.keys(value).length <= 40);

export async function assignedOffer(siteId: string, artworkId: string, id: string) {
  const [art, pricing] = await Promise.all([
    prisma.printArtwork.findFirst({ where: { id: artworkId, siteId, published: true, mediaAsset: artworkSourceWhere(siteId) }, include: { mediaAsset: { select: { updatedAt: true } } } }),
    prisma.printPricing.findUnique({ where: { siteId } }),
  ]);
  if (!art || !pricing || !printOptionsSchema.parse(art.options).some(o => o.id === id)) return null;
  const offer = studioOffers.parse(pricing.offers).find(o => o.id === id);
  return offer ? { art, offer, markupBps: pricing.markupBps } : null;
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
  const priceCents = retailCents({ fixedCents: offer.fixedCents, costCents }, markup);
  const ready = state.canCreate && !["blocked","editor_required"].includes(state.status.state) && priceCents !== null;
  const effective = Object.fromEntries(fields.filter(f => f.value && f.values.some(v => v.id === f.value)).map(f => [f.key, f.value]));
  const token = offer.id + "." + Buffer.from(JSON.stringify(effective)).toString("base64url");
  return { fields, labels, selections, effective, size, finish, ready, priceCents, id: token };
}
