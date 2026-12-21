import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { publicPrintCollection } from "@/lib/prints/store";
import { printEditorEnvironment } from "@/lib/prints/editor";
import { hostedPrintSandboxEnabled } from "@/lib/prints/whcc";
import { galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { recoverGalleryCheckout } from "@/lib/portfolio/checkout-recovery";
import { galleryPrintScope, galleryPrintCollection, galleryPrintHeader } from "@/lib/prints/gallery-shop";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
export const dynamic = "force-dynamic";
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }
export async function POST(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { bucket: "prints:downloads", limit: 6, windowMinutes: 5 } });
    const scope = await galleryPrintScope(context.siteId, request.headers.get(galleryPrintHeader) || "");
    const selection = scope && await galleryShoppingSelection(context.siteId, scope.galleryId, scope.accessId);
    if (!selection?.downloads) throw new EmbedRequestError("Reopen your gallery to continue.", 409);
    const result = await recoverGalleryCheckout({ purchaseId: selection.purchaseId, siteId: context.siteId, downloadsOnly: true });
    const response = embedJson({ checkoutUrl: result.checkoutUrl }, context);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
export async function GET(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { limit: 60, windowMinutes: 1 } });
    const environment = await printEditorEnvironment(context.siteId);
    const grant = request.headers.get(galleryPrintHeader);
    if (grant !== null) {
      const preview = hostedPrintSandboxEnabled(context.siteId);
      const gallery = environment === "live" || preview ? await galleryPrintCollection(context.siteId, grant) : null;
      if (!gallery) throw new EmbedRequestError("This gallery session is unavailable. Reopen the Print Shop from your gallery.", 404);
      const editorEnabled = environment === "live" && Boolean(await resolvePaymentProviderForSite(context.siteId, undefined, true).catch(() => null));
      const response = embedJson({ ...gallery, editorEnabled, checkoutPreviewEnabled: preview }, context);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    const collection = await publicPrintCollection(context.siteId);
    const editorEnabled = environment === "test" || (environment === "live" && collection.checkoutEnabled);
    return embedJson({
      ...collection, checkoutPreviewEnabled: environment === "test",
      editorEnabled, quickAddEnabled: editorEnabled,
    }, context);
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
