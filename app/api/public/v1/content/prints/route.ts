import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { publicPrintCollection } from "@/lib/prints/store";
import { printEditorEnvironment } from "@/lib/prints/editor";
export const dynamic = "force-dynamic";
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }
export async function GET(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { limit: 60, windowMinutes: 1 } });
    const collection = await publicPrintCollection(context.siteId);
    const environment = await printEditorEnvironment(context.siteId);
    return embedJson({
      ...collection, checkoutPreviewEnabled: environment === "test",
      editorEnabled: environment === "test" || (environment === "live" && collection.checkoutEnabled),
    }, context);
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
