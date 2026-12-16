import "server-only";
import { whccRequest } from "./provider";
import { z } from "zod";
type CatalogRequest = (path: string, body?: unknown) => Promise<unknown>;

const product = z.object({
  ref: z.string(), name: z.string(), completion: z.enum(["api", "editor"]),
  kind: z.string().nullish(),
  quantity: z.object({ min: z.number().int().positive().optional(), default: z.number().int().positive().optional() }).nullish(),
  requirements: z.object({ requiresDesign: z.boolean().optional() }).nullish(),
});
const page = z.object({ products: z.array(product), nextCursor: z.string().nullish() });
const field = z.object({ field: z.string(), name: z.string(), values: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean().optional() })).optional() });

export function accountProducts(siteId: string) {
  return readAccountProducts(path => whccRequest(siteId, path));
}

export async function readAccountProducts(request: CatalogRequest) {
  const products: z.infer<typeof product>[] = [];
  const seen = new Set<string>();
  let cursor: string | null | undefined;
  do {
    const query = new URLSearchParams({ limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const result = page.parse(await request("catalog/products?" + query));
    products.push(...result.products);
    cursor = result.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error("WHCC returned an incomplete catalog.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return products;
}
export function productDetail(siteId: string, ref: string) {
  return readProductDetail(path => whccRequest(siteId, path), ref);
}

export async function readProductDetail(request: CatalogRequest, ref: string) {
  return product.extend({ sizedBy: z.array(z.string()).default([]), configuration: z.object({ fields: z.array(field) }).optional() })
    .parse(await request("catalog/products/" + encodeURIComponent(ref)));
}
export function exploreOptions(siteId: string, ref: string, selections: Record<string, string>) {
  return readProductOptions((path, body) => whccRequest(siteId, path, body), ref, selections);
}

export async function readProductOptions(request: CatalogRequest, ref: string, selections: Record<string, string>, quantity = 1) {
  const choice = z.object({ allowedValues: z.array(z.string()).optional(), value: z.string().optional(),
    workflowChanges: z.record(z.string(), z.string()).optional() }).passthrough();
  const response = await request("catalog/products/" + encodeURIComponent(ref) + "/explorer", { quantity, selections });
  return z.object({
    required: z.record(z.string(), choice), optional: z.record(z.string(), choice).default({}),
    invalid: z.record(z.string(), z.unknown()).default({}), canCreate: z.boolean(),
    status: z.object({ state: z.string(), options: z.array(z.object({ action: z.string(), result: z.string() })).optional() }),
    price: z.object({ unit: z.object({ currency: z.string(), value: z.number().nonnegative() }) }).nullish(),
  }).parse(response);
}
export async function productCost(siteId: string, ref: string, selections: Record<string,string>) {
  const result = await whccRequest(siteId, "catalog/products/" + encodeURIComponent(ref) + "/explorer", { quantity: 1, selections });
  if (Object.keys(result.invalid || {}).length || !result.canCreate) throw new Error("Choose a complete WHCC configuration.");
  if (result.price?.unit?.currency !== "USD" || typeof result.price.unit.value !== "number") return null;
  return Math.round(result.price.unit.value * 100);
}

export async function defaultProductCost(siteId: string, ref: string) {
  const state = await exploreOptions(siteId, ref, {});
  return state.price?.unit.currency === "USD" ? Math.round(state.price.unit.value * 100) : null;
}

// Each size is explored separately because WHCC can change the available finishes for that size.
export async function importProductVariants(siteId: string, ref: string, finishField: string) {
  const detail = await productDetail(siteId, ref);
  if (detail.completion !== "api") throw new Error("This product needs the WHCC editor.");
  const fields = detail.configuration?.fields || [];
  const sizes = detail.sizedBy.filter(key => fields.some(f => f.field === key));
  if (finishField && (!fields.some(f => f.field === finishField && f.values?.length) || sizes.includes(finishField))) throw new Error("Choose a catalog finish field.");
  const axes = [...sizes, ...(finishField ? [finishField] : [])];
  const label = (key: string, value: string) => fields.find(f => f.field === key)?.values?.find(v => v.id === value)?.name || value;
  const variants: { size: string; finish: string; selections: Record<string,string>; costCents: number | null }[] = [];
  async function visit(selections: Record<string,string>, depth: number) {
    const state = await exploreOptions(siteId, ref, selections);
    if (Object.keys(state.invalid).length) return;
    const key = axes[depth];
    if (key) {
      const field = state.required[key] || state.optional[key];
      const values = field?.allowedValues || [];
      if (values.length) {
        for (const value of values) {
          if (field.workflowChanges?.[value] === "editor_required") continue;
          await visit({ ...selections, [key]: value }, depth + 1);
        }
        return;
      }
      if (state.required[key] && !field.value) return;
      await visit(field?.value ? { ...selections, [key]: field.value } : selections, depth + 1);
      return;
    }
    const needsPhoto = state.status.options?.some(action => action.action === "add_image" && action.result === "ready_to_create");
    if ((!state.canCreate && !needsPhoto) || state.status.state === "editor_required" || state.status.state === "blocked") return;
    const size = sizes.map(key => selections[key] && label(key, selections[key])).filter(Boolean).join(" × ") || "Standard";
    const finish = selections[finishField] ? label(finishField, selections[finishField]) : "Standard";
    variants.push({ size, finish, selections, costCents: state.price?.unit.currency === "USD" ? Math.round(state.price.unit.value * 100) : null });
  }
  await visit({}, 0);
  return { variants, name: detail.name };
}
