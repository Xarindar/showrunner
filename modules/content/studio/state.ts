import { z } from "zod";
import { desktopPayload, resolveMobilePayload } from "./mobile-overrides";
import { emptyPayload, payloadSchema } from "./registry";
import type { ContentBlockConfig } from "./manifest";

export type StoredBlock = { schemaVersion: 1; revision: number; payload: Record<string, unknown>; pageIds: string[]; updatedAt: string; updatedBy: string };
export type StudioState = { version: 1; blocks: Record<string, StoredBlock> };
export function configRecord(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function readStudio(value: unknown): StudioState {
  const studio = configRecord(configRecord(value).studio);
  if (studio.version !== undefined && studio.version !== 1) throw new Error("Unsupported content studio version");
  return { version: 1, blocks: configRecord(studio.blocks) as Record<string, StoredBlock> };
}
export function resolveStudioPayload(block: ContentBlockConfig, stored?: StoredBlock) {
  // The adapter supplies a lossless read of the previous header and team field arrays.
  return ((block.type === "slideshow" && !Array.isArray(stored?.payload.slides)) || (block.type === "team" && !Array.isArray(stored?.payload.items)))
    ? block.defaults || emptyPayload(block.type)
    : stored?.payload || block.defaults || emptyPayload(block.type);
}
export const saveRequestSchema = z.strictObject({
  id: z.string(), revision: z.number().int().nonnegative(), payload: z.record(z.string(), z.unknown()), pageIds: z.array(z.string()).max(100),
});
export function validateBlockUpdate(block: ContentBlockConfig, current: StoredBlock | undefined, input: z.infer<typeof saveRequestSchema>) {
  if (input.id !== block.id) throw new Error("Unknown content instance");
  if ((current?.revision || 0) !== input.revision) throw new Error("This content changed in another session. Reload before saving; keep a copy of your edits.");
  for (const key of Object.keys(input.payload)) if (!block.editableFields.includes(key) && key !== "mobileOverrides") throw new Error(`Field ${key} is locked`);
  const payload = payloadSchema(block.type).parse({ ...emptyPayload(block.type), ...current?.payload, ...input.payload }) as Record<string, unknown>;
  if (!block.allowRandomPhotos && Object.values(payload).some(value => Array.isArray(value) && value.some(row => row?.photoMode === "random"))) throw new Error("Random photos are not enabled for this section");
  if (block.type === "showcase") {
    const rows = payload.items as { catalogKey: string; variant: string }[];
    if (new Set(rows.map(row => row.catalogKey)).size !== rows.length) throw new Error("Select each item only once");
    if (rows.some(row => row.variant && !block.cardVariants?.some(variant => variant.value === row.variant))) throw new Error("Unknown card style");
  }
  // Existing rows retain their deployment order; clients may edit, remove, or append rows.
  for (const [key, value] of Object.entries(payload)) {
    if (key === "mobileOverrides") continue;
    const before = current?.payload[key];
    if (!Array.isArray(value) || !Array.isArray(before)) continue;
    const oldIds = before.map(row => row.id);
    if (block.fixedRows && JSON.stringify(value.map(row => row.id)) !== JSON.stringify(oldIds)) throw new Error("This section's items and order are fixed by your site administrator");
    const retained = value.map(row => row.id).filter(id => oldIds.includes(id));
    if (JSON.stringify(retained) !== JSON.stringify(oldIds.filter(id => retained.includes(id)))) throw new Error("Item ordering is configured by your site administrator");
  }
  for (const [key, limit] of Object.entries(block.limits || {})) if (Array.isArray(payload[key]) && payload[key].length > limit) throw new Error(`${key} allows at most ${limit} items`);
  for (const [key, minimum] of Object.entries(block.minimums || {})) if (Array.isArray(payload[key]) && payload[key].length < minimum) throw new Error(`${key} requires at least ${minimum} items`);
  if (new Set(input.pageIds).size !== input.pageIds.length || input.pageIds.some(id => !block.pageIds.includes(id))) throw new Error("Page is not allowed for this block");
  const existingPages = current?.pageIds || block.pageIds;
  if (!block.allowPageTargeting && JSON.stringify(input.pageIds) !== JSON.stringify(existingPages)) throw new Error("Page targeting is locked");
  if (Array.isArray(payload.mobileOverrides) && payload.mobileOverrides.length) {
    for (const override of payload.mobileOverrides as { path: string[] }[]) if (!block.editableFields.includes(override.path[0])) throw new Error(`Field ${override.path[0]} is locked`);
    const mobile = resolveMobilePayload(payload);
    validateBlockUpdate(block, { schemaVersion: 1, revision: input.revision, payload: desktopPayload(payload), pageIds: input.pageIds, updatedAt: "", updatedBy: "" }, { ...input, payload: Object.fromEntries(block.editableFields.map(key => [key, mobile[key]])) });
  }
  return { payload, pageIds: input.pageIds };
}
