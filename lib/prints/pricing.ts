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
export type StudioOffer = z.infer<typeof offerSchema>;

export function retailCents(offer: Pick<StudioOffer, "fixedCents" | "costCents">, markupBps: number | null) {
  if (offer.fixedCents !== null) return offer.fixedCents;
  if (offer.costCents === null || markupBps === null) return null;
  const price = Math.round(offer.costCents * (10000 + markupBps) / 10000);
  return price > 0 && price <= 1000000 ? price : null;
}
export function publishedOption(offer: StudioOffer, markupBps: number | null) {
  const priceCents = retailCents(offer, markupBps);
  if (priceCents === null) return null;
  return { id: offer.id, product: "whcc-" + offer.ref, productName: offer.name, ...(offer.dynamic ? { dynamic: true as const } : {}), size: offer.size, finish: offer.finish, priceCents };
}
