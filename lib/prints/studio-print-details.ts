
import { z } from "zod";
import { printShippingAddress, printShippingRegion, printShippingRegions } from "./shipping-address";

export const studioPrintAssetId = z.string().regex(/^[\w-]{1,80}$/);
export const studioPrintQuantity = z.number().int().min(1).max(10_000);
export const studioPrintAddress = printShippingAddress.extend({
  email: z.union([z.email().max(254), z.literal("")]).optional(),
  state: z.string().trim().max(100),
  zip: z.string().trim().max(100),
}).transform(address => ({ ...address, state: printShippingRegion(address.country, address.state) }))
  .refine(address => !printShippingRegions[address.country] || Boolean(address.state))
  .refine(address => address.country === "US" ? /^\d{5}(-\d{4})?$/.test(address.zip)
    : address.country !== "CA" || /^[a-z]\d[a-z] ?\d[a-z]\d$/i.test(address.zip))
  .refine(address => Object.values(address).every(value => !value || !/[\p{Cc}<>]/u.test(value)));

export type StudioPrintAddress = z.infer<typeof studioPrintAddress>;

export function printAddressFromForm(form: FormData) {
  return studioPrintAddress.safeParse(Object.fromEntries(
    Object.keys(printShippingAddress.shape).concat("email").map(key => [key, form.get(key) ?? ""])
  ));
}

export const studioPrintStatuses = {
  staged: "Staged", submitting: "Submitting", placed: "Placed", shipped: "Shipped",
  canceled: "Canceled", failed: "Failed", partially_failed: "Partially failed",
} as const;

export const studioPrintSummary = z.object({
  title: z.string(),
  options: z.array(z.object({ name: z.string(), description: z.string() })),
  quantity: studioPrintQuantity,
  printCents: z.number().int().nonnegative(),
  shippingCents: z.number().int().nonnegative(),
  taxCents: z.number().int().nonnegative().nullable(),
  otherCents: z.number().int(),
  totalCents: z.number().int().nonnegative(),
  shippingLabel: z.string().optional(),
  previewUrl: z.url({ protocol: /^https$/ }).optional(),
});

export function studioPrintStatusLabel(status: string | null) {
  if (status === "rejected") return "Declined";
  return studioPrintStatuses[status as keyof typeof studioPrintStatuses] ?? "Awaiting WHCC confirmation";
}
