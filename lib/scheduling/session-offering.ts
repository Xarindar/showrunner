import { packageDeliverablesSchema } from "./package-fields";
import { z } from "zod";
import { nullableRecordId, optionalRecordId } from "../record-id";
import { sessionPrice, addOnQuantitiesSchema } from "./session-input";
import { serviceTimeFrameSchema, timeFrameMinutes, maxSessionMinutes } from "./service-time-frame";
import { hourlyPriceCents, packagePricingTypeSchema, addOnPricingTypeSchema, type HourlyRate, type PricingType } from "./pricing";

import { imageFramingSchema } from "../../modules/content/studio/image-framing";

const photoFields = { mediaAssetId: nullableRecordId, imageUrl: z.string().max(3000).optional(), imageFraming: imageFramingSchema.nullish() };

const itemId = z.string().min(1, "Choose a saved service or package, then try again.").max(100);
const itemName = z.string().trim().min(1, "Give each included item, package, and extra a name.").max(120);
export const sessionDeliverablesSchema = z.object({
  locations: z.number().int().min(0).max(10000).optional(),
  outfitChanges: z.number().int().min(0).max(10000).optional(),
  finalPhotos: z.number().int().min(0).max(10000).optional()
});
const coverageItem = z.object({
  ...photoFields,
  deliverables: sessionDeliverablesSchema.optional(),
  id: itemId, name: itemName,
  libraryItemId: optionalRecordId,
  pricingType: addOnPricingTypeSchema.optional(),
  priceCents: z.number().int().min(0).max(999999999).nullable().optional(),
  hourlyRateId: nullableRecordId,
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).optional()
});
// null is explicitly unlimited; omitted counts retain their existing unspecified meaning.
const deliverables = packageDeliverablesSchema.optional();

const tierSchema = z.object({
  id: itemId,
  name: itemName,
  durationMinutes: z.number().int().min(1).max(maxSessionMinutes),
  unlimitedDuration: z.boolean().optional(),
  priceCents: z.number().int().min(0).max(999999999).nullable(),
  pricingType: packagePricingTypeSchema.optional(),
  timeFrame: serviceTimeFrameSchema.optional(),
  hourlyRateId: nullableRecordId,
  hourlyRate: z.object({ id: itemId, name: itemName, amountCents: z.number().int().min(0).max(999999999) }).optional(),
  deliverables,
  coverageIds: z.array(itemId).max(100)
});
const hourlyRateSnapshot = z.object({ id: itemId, name: itemName, amountCents: z.number().int().min(0).max(999999999) });
const addOn = z.object({ ...photoFields, description: z.string().trim().max(2000).optional(), deliverables: sessionDeliverablesSchema.optional(), id: itemId, name: itemName, libraryItemId: optionalRecordId, priceCents: z.number().int().min(0).max(999999999), pricingType: addOnPricingTypeSchema.optional(), hourlyRateId: nullableRecordId, hourlyRate: hourlyRateSnapshot.optional() });
const packageOrder = z.array(itemId).min(1).max(10).optional();

export const sessionOfferingSchema = z.object({
  timeFrame: serviceTimeFrameSchema.optional(),
  packageOrder,
  coverageItems: z.array(coverageItem).max(100),
  tiers: z.array(tierSchema).min(1, "Keep at least one package.").max(10, "Use up to 10 packages."),
  addOns: z.array(addOn).max(50)
}).superRefine((value, ctx) => {
  if (value.packageOrder && (new Set(value.packageOrder).size !== value.packageOrder.length ||
    value.packageOrder.some(id => !value.tiers.some(tier => tier.id === id)))) {
    ctx.addIssue({ code: "custom", path: ["packageOrder"], message: "Order each package in this session only once." });
  }
  for (const items of [value.coverageItems, value.tiers, value.addOns]) {
    if (new Set(items.map(item => item.id)).size !== items.length || new Set(items.map(item => item.name.toLowerCase())).size !== items.length) {
      ctx.addIssue({ code: "custom", message: "Use different names for each included item, package, and extra." });
    }
  }
  const ids = new Set(value.coverageItems.map(item => item.id));
  for (const items of [value.coverageItems, value.addOns]) {
    const linkedIds = items.flatMap(item => item.libraryItemId ? [item.libraryItemId] : []);
    if (new Set(linkedIds).size !== linkedIds.length) ctx.addIssue({ code: "custom", message: "Add each library service only once." });
  }
  for (const tier of value.tiers) {
    if (tier.unlimitedDuration && tier.pricingType !== "FLAT_RATE") ctx.addIssue({ code: "custom", message: "Unlimited duration requires a flat package price." });
    if (tier.pricingType !== "TIME_FRAME" && !value.timeFrame && tier.durationMinutes > 1440) ctx.addIssue({ code: "custom", message: "Duration-based packages can be up to 24 hours." });
    if (tier.pricingType === "TIME_FRAME" && !tier.timeFrame && !value.timeFrame) {
      ctx.addIssue({ code: "custom", message: "Choose a start and end time for every fixed time slot package." });
    }
    if (new Set(tier.coverageIds).size !== tier.coverageIds.length || tier.coverageIds.some(id => !ids.has(id))) {
      ctx.addIssue({ code: "custom", message: "Choose included items from this session type." });
    }
    if (value.tiers.length > 1 && tier.priceCents === null) {
      ctx.addIssue({ code: "custom", message: "Set a price for every package." });
    }
  }
}).transform(({ timeFrame: legacyFrame, ...value }) => ({
  ...value, tiers: value.tiers.map((tier): z.infer<typeof tierSchema> => {
    const timeFrame = tier.pricingType === "TIME_FRAME" ? tier.timeFrame : legacyFrame;
    if (!timeFrame) { const next = { ...tier }; delete next.timeFrame; return next; }
    const { start, end } = timeFrameMinutes(timeFrame);
    return { ...tier, pricingType: "TIME_FRAME" as const, timeFrame, durationMinutes: end - start };
  })
}));

export type SessionOffering = z.infer<typeof sessionOfferingSchema>;
export type SessionOfferingDraft = {
  packageOrder?: SessionOffering["packageOrder"];
  coverageItems: SessionOffering["coverageItems"];
  tiers: Array<Omit<SessionOffering["tiers"][number], "priceCents" | "durationMinutes"> & { price: string; durationMinutes: string }>;
  addOns: Array<Omit<SessionOffering["addOns"][number], "priceCents"> & { price: string }>;
};

const draftSchema = z.object({
  timeFrame: serviceTimeFrameSchema.optional(),
  packageOrder,
  coverageItems: z.array(coverageItem).max(100),
  tiers: z.array(tierSchema.omit({ priceCents: true }).extend({
    durationMinutes: z.coerce.number().int().min(1).max(maxSessionMinutes),
    price: z.union([z.literal("").transform(() => null), sessionPrice])
  }).transform(({ price, ...value }) => ({ ...value, priceCents: price }))).min(1, "Add a package before saving the session.").max(10),
  addOns: z.array(addOn.omit({ priceCents: true }).extend({ price: sessionPrice })
    .transform(({ price, ...value }) => ({ ...value, priceCents: price }))).max(50)
}).pipe(sessionOfferingSchema);

export const sessionOfferingFormSchema = z.string().max(600000).transform((value, ctx) => {
  try { return JSON.parse(value) as unknown; }
  catch { ctx.addIssue({ code: "custom", message: "The package details could not be read. Please try again." }); return z.NEVER; }
}).pipe(draftSchema);

export function readSessionOffering(value: unknown): SessionOffering | null {
  if (value == null) return null;
  return sessionOfferingSchema.parse(value);
}

export function packagesInDisplayOrder<T extends { id: string; unlimitedDuration?: boolean; durationMinutes: number | string }>(
  tiers: readonly T[], order: readonly string[] | undefined, price: (tier: T) => number
) {
  const positions = new Map(order?.map((id, index) => [id, index]));
  return [...tiers].sort((a, b) =>
    (positions.get(a.id) ?? positions.size) - (positions.get(b.id) ?? positions.size) ||
    Number(Boolean(a.unlimitedDuration)) - Number(Boolean(b.unlimitedDuration)) ||
    Number(a.durationMinutes) - Number(b.durationMinutes) ||
    price(a) - price(b)
  );
}

export function priceSessionOffering(offering: SessionOffering, rates: HourlyRate[], fallback: { pricingType: PricingType; hourlyRateId: string }) {
  return { ...offering, tiers: offering.tiers.map(tier => {
    const pricingType = tier.pricingType ?? fallback.pricingType;
    if (pricingType !== "HOURLY") return { ...tier, pricingType, hourlyRateId: null, hourlyRate: undefined };
    const hourlyRateId = tier.pricingType ? tier.hourlyRateId : fallback.hourlyRateId;
    const rate = rates.find(rate => rate.id === hourlyRateId);
    if (!rate) throw new Error("Choose an hourly rate from this business for each hourly package.");
    return { ...tier, pricingType, hourlyRateId: rate.id, hourlyRate: rate, priceCents: hourlyPriceCents(rate.amountCents, tier.durationMinutes) };
  }), addOns: offering.addOns.map(item => {
    if (item.pricingType !== "HOURLY") return item;
    const rate = rates.find(rate => rate.id === item.hourlyRateId);
    if (!rate) throw new Error("Choose an hourly rate from this business for each hourly add-on.");
    return { ...item, priceCents: rate.amountCents, hourlyRate: rate };
  }) };
}

type UnitRate = { id: string; priceCents: number | null; pricingType: string; updatedAt: Date };

// Resolve linked unit rates for a new quote only. Booked package snapshots stay immutable.
export function currentUnitRates(offering: SessionOffering, updatedAt: Date, rates: UnitRate[]) {
  let revision = updatedAt;
  const addOns = offering.addOns.flatMap(extra => {
    if (extra.pricingType !== "PER_UNIT" || !extra.libraryItemId) return [extra];
    const rate = rates.find(item => item.id === extra.libraryItemId);
    if (!rate || rate.pricingType !== "PER_UNIT" || rate.priceCents === null) return [];
    if (rate.updatedAt > revision) revision = rate.updatedAt;
    return [{ ...extra, priceCents: rate.priceCents }];
  });
  return { offering: { ...offering, addOns }, revision };
}

export function sessionAddOnPriceCents(item: SessionOffering["addOns"][number], durationMinutes: number, quantity = 1) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || (item.pricingType !== "PER_UNIT" && quantity !== 1)) throw new Error("Choose a valid add-on quantity.");
  if (item.pricingType === "PER_UNIT") {
    const total = item.priceCents * quantity;
    if (total > 999999999) throw new Error("The add-on total must be $9,999,999.99 or less.");
    return total;
  }
  if (item.pricingType !== "HOURLY") return item.priceCents;
  if (!item.hourlyRate) throw new Error("Choose an hourly rate for this add-on.");
  return hourlyPriceCents(item.hourlyRate.amountCents, durationMinutes);
}

export function suggestedSessionAddOns(offering: SessionOffering, tierId?: string) {
  const tier = offering.tiers.find(item => item.id === tierId);
  const included = offering.coverageItems.filter(item => tier?.coverageIds.includes(item.id));
  return offering.addOns.filter(extra => {
    if (tier?.unlimitedDuration && extra.pricingType === "HOURLY") return false;
    const addsUnlimitedAllowance = (["finalPhotos", "locations", "outfitChanges"] as const)
      .some(key => tier?.deliverables?.[key] === null && (extra.deliverables?.[key] ?? 0) > 0);
    return !addsUnlimitedAllowance && !included.some(item => extra.libraryItemId && item.libraryItemId === extra.libraryItemId || item.name.toLowerCase() === extra.name.toLowerCase());
  });
}

export function sessionOfferingDraft(value: SessionOffering | null, durationMinutes: number, priceCents: number | null): SessionOfferingDraft {
  const offering = value ?? { coverageItems: [], tiers: [{ id: "standard", name: "Standard", durationMinutes, priceCents, coverageIds: [] }], addOns: [] };
  const price = (cents: number | null) => cents == null ? "" : (cents / 100).toFixed(2);
  return {
    ...(value?.packageOrder ? { packageOrder: value.packageOrder } : {}),
    coverageItems: offering.coverageItems,
    tiers: offering.tiers.map(({ priceCents, durationMinutes, ...tier }) => ({ ...tier, price: price(priceCents), durationMinutes: String(durationMinutes) })),
    addOns: offering.addOns.map(({ priceCents, ...item }) => ({ ...item, price: price(priceCents) }))
  };
}

export const sessionPackageSnapshotSchema = z.object({
  tierId: itemId,
  name: itemName,
  durationMinutes: z.number().int().positive(),
  unlimitedDuration: z.boolean().optional(),
  priceCents: z.number().int().nonnegative().nullable(),
  pricingType: packagePricingTypeSchema.optional(),
  timeFrame: serviceTimeFrameSchema.optional(),
  hourlyRate: z.object({ id: itemId, name: itemName, amountCents: z.number().int().nonnegative() }).optional(),
  deliverables,
  coverage: z.array(z.string()),
  includedItems: z.array(coverageItem.omit({ id: true, libraryItemId: true, category: true, tags: true }).extend({ description: z.string().max(2000) })).max(100).optional(),
  extras: z.array(z.object({ libraryItemId: optionalRecordId, deliverables: sessionDeliverablesSchema.optional(), name: itemName, priceCents: z.number().int().nonnegative(), pricingType: z.enum(["PER_UNIT", "HOURLY"]).optional(), hourlyRate: hourlyRateSnapshot.optional(), quantity: z.number().int().min(1).max(10000).optional(), unitPriceCents: z.number().int().nonnegative().optional() }))
});

function sessionPriceTotal(base: number, extras: Array<{ priceCents: number }>) {
  const total = base + extras.reduce((sum, item) => sum + item.priceCents, 0);
  if (total > 999999999) throw new Error("The session total must be $9,999,999.99 or less.");
  return total;
}

export function selectSessionPackage(value: unknown, tierId?: string, addOnIds: string[] = [], durationMinutes?: number, quantities: Record<string, number> = {}) {
  quantities = addOnQuantitiesSchema.parse(quantities);
  if (Object.keys(quantities).some(id => !addOnIds.includes(id))) throw new Error("Choose quantities for selected add-ons only.");
  const offering = readSessionOffering(value);
  if (!offering) {
    if (tierId || addOnIds.length) throw new Error("Choose a package from this session type.");
    return null;
  }
  const tier = offering.tiers.find(item => item.id === tierId);
  if (!tier) throw new Error("Choose a package from this session type.");
  const bookedDuration = durationMinutes ?? tier.durationMinutes;
  const basePrice = tier.pricingType === "HOURLY" && tier.hourlyRate ? hourlyPriceCents(tier.hourlyRate.amountCents, bookedDuration) : tier.priceCents;
  const extras = suggestedSessionAddOns(offering, tierId).filter(item => addOnIds.includes(item.id)).map(item => ({ ...item, priceCents: sessionAddOnPriceCents(item, durationMinutes ?? tier.durationMinutes, quantities[item.id] ?? 1) }));
  const included = offering.coverageItems.filter(item => tier.coverageIds.includes(item.id));
  if (extras.length !== addOnIds.length) throw new Error("Choose available extras from this session type.");
  const resolvedDeliverables = { ...tier.deliverables };
  for (const { item, quantity } of [
    ...included.map(item => ({ item, quantity: 1 })),
    ...extras.map(item => ({ item, quantity: item.pricingType === "PER_UNIT" ? quantities[item.id] ?? 1 : 1 }))
  ]) {
    for (const key of ["finalPhotos", "locations", "outfitChanges"] as const) {
      if (resolvedDeliverables[key] === null || item.deliverables?.[key] === undefined) continue;
      const total = (resolvedDeliverables[key] ?? 0) + item.deliverables[key] * quantity;
      if (total > 10000) throw new Error("Session deliverables must be 10,000 or less per category.");
      resolvedDeliverables[key] = total;
    }
  }
  return {
    tierId: tier.id,
    name: tier.name,
    durationMinutes: tier.pricingType === "HOURLY" ? bookedDuration : tier.durationMinutes,
    ...(tier.unlimitedDuration ? { unlimitedDuration: true } : {}),
    priceCents: basePrice == null ? null : sessionPriceTotal(basePrice, extras),
    ...(tier.pricingType === "HOURLY" ? { pricingType: tier.pricingType, hourlyRate: tier.hourlyRate } : {}),
    ...(tier.pricingType === "TIME_FRAME" ? { pricingType: tier.pricingType, timeFrame: tier.timeFrame } : {}),
    ...(Object.keys(resolvedDeliverables).length ? { deliverables: resolvedDeliverables } : {}),
    coverage: included.map(item => item.name),
    ...(included.some(item => item.description !== undefined || item.pricingType !== undefined || item.deliverables !== undefined) ? { includedItems: included.map(item => ({ name: item.name, description: item.description || "", ...(item.deliverables ? { deliverables: item.deliverables } : {}), ...(item.pricingType ? { pricingType: item.pricingType, priceCents: item.priceCents, hourlyRateId: item.hourlyRateId } : {}) })) } : {}),
    extras: extras.map(item => ({ ...(item.libraryItemId ? { libraryItemId: item.libraryItemId } : {}), ...(item.deliverables ? { deliverables: item.deliverables } : {}), name: item.name, priceCents: item.priceCents, ...(item.pricingType === "HOURLY" ? { pricingType: "HOURLY" as const, hourlyRate: item.hourlyRate } : {}), ...(item.pricingType === "PER_UNIT" ? { pricingType: "PER_UNIT" as const, quantity: quantities[item.id] ?? 1, unitPriceCents: offering.addOns.find(extra => extra.id === item.id)!.priceCents } : {}) }))
  };
}
