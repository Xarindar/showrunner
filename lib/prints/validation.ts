import { z } from "zod";

export const printOptionSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  product: z.enum(["photo-print", "framed-print", "canvas-wrap", "metal-print", "fine-art-print", "wood-print"]).or(z.string().regex(/^whcc-[\w-]{1,100}$/)).optional(),
  dynamic: z.literal(true).optional(),
  productName: z.string().trim().min(1).max(120).optional(),
  size: z.string().trim().min(1).max(64),
  finish: z.string().trim().min(1).max(100),
  priceCents: z.number().int().min(1).max(1000000),
  retailOverrideCents: z.number().int().min(1).max(1000000).nullable().optional(),
  retailMarkupBps: z.literal(0).optional()
}).strict();
export const printOptionsSchema = z.array(printOptionSchema).min(1)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length && new Set(rows.map(row => `${row.product || 'photo-print'}/${row.size}/${row.finish}`)).size === rows.length, "Each product, size and finish must appear once.");
export type PrintOption = z.infer<typeof printOptionSchema>;
export const savedArtworkOptionsSchema = z.union([printOptionsSchema, z.tuple([])]);
export const artworkFormatSelectionsSchema = z.array(z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  mode: z.enum(["at-cost", "markup", "fixed"]).optional(),
  fixedPrice: z.string().optional(),
})).min(1);
export const artworkDraftSchema = z.object({
  title: z.string().min(1).max(160),
  categoryId: z.string().nullable(),
  published: z.boolean(),
  sortOrder: z.number().int().min(0).max(99999).optional(),
  selections: artworkFormatSelectionsSchema,
});
export type ArtworkDraft = z.infer<typeof artworkDraftSchema>;
export const allowanceSchema = z.array(z.object({ optionId: z.string(), quantity: z.number().int().min(1).max(100) }).strict()).max(30)
  .refine(rows => new Set(rows.map(row => row.optionId)).size === rows.length);
export const printSelectionsSchema = z.array(z.object({
  itemId: z.string().min(1).max(128), optionId: z.string().min(1).max(64),
  kind: z.enum(["included", "extra"]), quantity: z.number().int().min(1).max(100)
}).strict()).max(200).refine(rows => new Set(rows.map(row => `${row.itemId}/${row.optionId}/${row.kind}`)).size === rows.length, "Combine duplicate print choices.");
export type PrintSelection = z.infer<typeof printSelectionsSchema>[number];

export function packagePrintTerms(attributes: unknown) {
  if (!attributes || typeof attributes !== "object" || !("printOptions" in attributes)) return null;
  const value = attributes as Record<string, unknown>;
  const options = printOptionsSchema.parse(value.printOptions);
  const allowances = allowanceSchema.parse(value.printAllowances || []);
  quotePrints(options, allowances, [], []);
  return { options, allowances };
}

export function quotePrints(optionsValue: unknown, allowancesValue: unknown, selectionsValue: unknown, itemIds: string[]) {
  const options = printOptionsSchema.parse(optionsValue);
  const allowances = allowanceSchema.parse(allowancesValue);
  const selections = printSelectionsSchema.parse(selectionsValue);
  if (allowances.some(row => !options.some(option => option.id === row.optionId))) throw new Error("Print package needs review by your photographer.");
  let extraTotalCents = 0;
  for (const row of selections) {
    const option = options.find(option => option.id === row.optionId);
    if (!option || !itemIds.includes(row.itemId)) throw new Error("A photo or print option is no longer available. Reload your gallery.");
    if (row.kind === "extra") extraTotalCents += option.priceCents * row.quantity;
  }
  const remaining = allowances.map(allowance => {
    const used = selections.filter(row => row.kind === "included" && row.optionId === allowance.optionId).reduce((sum, row) => sum + row.quantity, 0);
    if (used > allowance.quantity) throw new Error("That selection exceeds the prints included in your package.");
    return { ...allowance, remaining: allowance.quantity - used };
  });
  if (selections.some(row => row.kind === "included" && !allowances.some(allowance => allowance.optionId === row.optionId))) throw new Error("That print option is not included in your package.");
  return { selections, remaining, extraTotalCents };
}
