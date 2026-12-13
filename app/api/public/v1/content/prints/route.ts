import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { publicPrintCollection } from "@/lib/prints/store";
import { printEditorEnvironment } from "@/lib/prints/editor";
import { galleryPrintCollection, galleryPrintHeader } from "@/lib/prints/gallery-shop";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
export const dynamic = "force-dynamic";
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }
export async function GET(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { limit: 60, windowMinutes: 1 } });
    const environment = await printEditorEnvironment(context.siteId);
    const grant = request.headers.get(galleryPrintHeader);
    if (grant !== null) {
      const gallery = environment === "live" ? await galleryPrintCollection(context.siteId, grant) : null;
      if (!gallery) throw new EmbedRequestError("This gallery session is unavailable. Reopen the Print Shop from your gallery.", 404);
      const editorEnabled = Boolean(await resolvePaymentProviderForSite(context.siteId, undefined, true).catch(() => null));
      const response = embedJson({ ...gallery, editorEnabled }, context);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    const collection = await publicPrintCollection(context.siteId);
    return embedJson({
      ...collection, checkoutPreviewEnabled: environment === "test",
      editorEnabled: environment === "test" || (environment === "live" && collection.checkoutEnabled),
    }, context);
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
