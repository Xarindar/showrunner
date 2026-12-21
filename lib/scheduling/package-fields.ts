import { z } from "zod";

export const packageFieldNames = ["locations", "outfitChanges", "finalPhotos"] as const;
export type PackageField = typeof packageFieldNames[number];
// A single unit has a shared studio price. Bundles and multi-service add-ons keep their own pricing.
export function sessionExtraKind(item: { pricingType?: string; deliverables?: unknown }) {
  if (item.pricingType !== "PER_UNIT") return;
  const values = item.deliverables;
  if (!values || typeof values !== "object") return;
  const entries = Object.entries(values).filter(([, count]) => count !== 0 && count !== undefined);
  if (entries.length !== 1 || entries[0][1] !== 1) return;
  return packageFieldNames.find(field => field === entries[0][0]);
}

export const packageFieldsSchema = z.array(z.enum(packageFieldNames)).max(packageFieldNames.length);

export function readPackageFields(settings: unknown): PackageField[] {
  const parsed = z.object({ packageFields: packageFieldsSchema.optional() }).safeParse(settings);
  return parsed.success && parsed.data.packageFields !== undefined
    ? [...new Set(parsed.data.packageFields)] : [...packageFieldNames];
}

const allowance = z.number().int().min(0).max(10000).nullable().optional();
export const packageDeliverablesSchema = z.object({ locations: allowance, outfitChanges: allowance, finalPhotos: allowance });
export type PackageDeliverables = z.infer<typeof packageDeliverablesSchema>;
