import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { assignedOffer, configureProduct, InvalidCatalogSelection, selectionsSchema, withUpgradePrices } from "@/lib/prints/configure";
import { cachedMouldings } from "@/lib/prints/render-cache";
import { wallPrintPreset } from "@/lib/prints/pricing";
export const dynamic = "force-dynamic";
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }
export async function GET(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { bucket: "prints:configure", limit: 90, windowMinutes: 1 } });
    const params = request.nextUrl.searchParams;
    const raw = params.get("choices") || "{}";
    if (raw.length > 6000) throw new EmbedRequestError("Too many selections.", 400);
    let selections;
    try { selections = selectionsSchema.parse(JSON.parse(raw)); }
    catch { throw new EmbedRequestError("Invalid selections.", 400); }
    const item = await assignedOffer(context.siteId, params.get("artwork") || "", params.get("offer") || "");
    if (!item?.offer.dynamic) throw new EmbedRequestError("Product unavailable.", 404);
    const wallSize = params.get("wallSize");
    if (wallSize !== null) {
      const preset = wallPrintPreset(item.offer.ref, wallSize);
      if (!preset) throw new EmbedRequestError("Unavailable wall print.", 422);
      const quote = await configureProduct(item.art.siteId, item.offer, item.markupBps, preset.selections);
      if (!quote.ready || !quote.priceCents) throw new EmbedRequestError("Unavailable wall print.", 422);
      return embedJson({ label: preset.label, priceCents: quote.priceCents }, context);
    }
    const configure = async (choices: Record<string, string>) => {
      const config = await configureProduct(item.art.siteId, item.offer, item.markupBps, choices);
      const { effective, ...state } = config;
      const mouldings = state.fields.find(field => field.key === "moulding")?.values.map(value => value.id) || [""];
      const [mouldingPreviews, fields] = await Promise.all([
        cachedMouldings(item.art, item.offer.ref, effective, mouldings),
        withUpgradePrices(item.art.siteId, item.offer, config),
      ]);
      return { ...state, fields, effective, mouldingPreviews };
    };
    try {
      return embedJson(await configure(selections), context);
    } catch (error) {
      if (!(error instanceof InvalidCatalogSelection)) throw error;
      const changed = params.get("changed");
      if (!changed) throw new EmbedRequestError("Unavailable combination.", 422);
      // A parent choice can invalidate a dependent choice. Ask WHCC for the new defaults.
      const next = Object.hasOwn(selections, changed) ? { [changed]: selections[changed] } : {};
      return embedJson(await configure(next), context);
    }
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
