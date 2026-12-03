import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { productPreview } from "@/lib/prints/preview";

export const maxDuration = 120;
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }
export async function POST(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { bucket: "prints:preview", limit: 30, windowMinutes: 1 } });
    const artwork = request.nextUrl.searchParams.get("artwork") || "";
    const option = request.nextUrl.searchParams.get("option") || "";
    if (!/^[\w-]{1,128}$/.test(artwork) || option.length > 8192) throw new EmbedRequestError("Invalid print selection.", 400);
    const preview = await productPreview(context.siteId, artwork, option);
    if (!preview) throw new EmbedRequestError("This print is unavailable.", 404);
    return embedJson(preview, context);
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
