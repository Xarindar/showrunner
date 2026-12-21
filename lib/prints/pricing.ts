import { z } from "zod";

export const offerSchema = z.object({
  id: z.string().uuid(), ref: z.string().regex(/^[\w-]{1,100}$/),
  name: z.string().trim().min(1).max(120), size: z.string().trim().min(1).max(64),
  finish: z.string().trim().min(1).max(100), selections: z.record(z.string(), z.string()),
  dynamic: z.literal(true).optional(),
  fixedCents: z.number().int().positive().max(1000000).nullable(),
  costCents: z.number().int().nonnegative().max(1000000).nullable(),
});
export const studioOffers = z.array(offerSchema);
export type StudioOffer = z.infer<typeof offerSchema> & { normalizePrices?: boolean };

// Read the studio setting with the catalog so price changes also reach previously published art.
export function pricedOffers(pricing: { offers: unknown; normalizePrices?: boolean } | null): StudioOffer[] {
  const offers = studioOffers.parse(pricing?.offers ?? []);
  return pricing?.normalizePrices ? offers.map(offer => ({ ...offer, normalizePrices: true })) : offers;
}

export function wallPrintPreset(ref: string, size: string): { label: string; selections: Record<string, string> } | null {
  const dimensions = size.replace("x", "×");
  if (ref === "framed-print" && ["16x24", "18x24"].includes(size)) {
    return { label: dimensions + " black framed print", selections: { size, moulding: "gallery_fine_black" } };
  }
  if (ref === "gallery-wrap" && ["20x30", "30x40"].includes(size)) {
    return { label: dimensions + " canvas wrap", selections: { size, canvas_type: "premium_fine_art", gallery_wrap_edge: "black_edge" } };
  }
  return null;
}

export function artworkOffer(offer: StudioOffer, retailOverrideCents: number | null | undefined): StudioOffer {
  return retailOverrideCents === undefined ? offer : { ...offer, fixedCents: retailOverrideCents };
}

export function retailCents(offer: Pick<StudioOffer, "fixedCents" | "costCents" | "normalizePrices">, markupBps: number | null) {
  if (offer.fixedCents !== null) return offer.fixedCents;
  if (offer.costCents === null || markupBps === null) return null;
  const markedUp = Math.round(offer.costCents * (10000 + markupBps) / 10000);
  const price = offer.normalizePrices && markupBps > 0 && markedUp > 0 && markedUp % 100 !== 99
    ? Math.ceil(markedUp / 100) * 100 + 99
    : markedUp;
  return price > 0 && price <= 1000000 ? price : null;
}

export function configuredPrintPrice(offer: StudioOffer, costCents: number | null, markupBps: number | null) {
  if (!offer.dynamic || offer.fixedCents === null) {
    return { priceCents: retailCents({ ...offer, costCents }, markupBps), upgradeCents: 0 };
  }
  if (offer.costCents === null || costCents === null) return { priceCents: null, upgradeCents: 0 };
  const upgradeCents = Math.max(0, costCents - offer.costCents);
  const total = offer.fixedCents + upgradeCents;
  return { priceCents: total <= 1000000 ? total : null, upgradeCents };
}
export function publishedOption(offer: StudioOffer, markupBps: number | null) {
  if (offer.dynamic && offer.fixedCents !== null && offer.costCents === null) return null;
  const priceCents = retailCents(offer, markupBps);
  if (priceCents === null) return null;
  return { ...catalogPrintOption(offer), priceCents };
}

export function catalogPrintOption(offer: StudioOffer) {
  return { id: offer.id, product: "whcc-" + offer.ref, productName: offer.name, ...(offer.dynamic ? { dynamic: true as const } : {}), size: offer.size, finish: offer.finish };
}
