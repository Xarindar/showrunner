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
