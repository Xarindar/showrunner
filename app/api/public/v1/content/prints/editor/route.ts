import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { openPrintEditor, parsePrintCart, printEditorCartReview, printEditorReview, printQuantity, reopenPrintEditor } from "@/lib/prints/editor";
import { selectionsSchema } from "@/lib/prints/configure";
import { galleryPrintHeader } from "@/lib/prints/gallery-shop";

export const maxDuration = 130;
export async function OPTIONS(request: NextRequest) { return handleEmbedPreflight(request); }

export async function POST(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { bucket: "prints:editor-start", limit: 10, windowMinutes: 1 } });
    const params = request.nextUrl.searchParams;
    const artwork = params.get("artwork") || "";
    const design = params.get("design");
    if (!context.origin || (design === null && !/^[\w-]{1,128}$/.test(artwork))) throw new EmbedRequestError("Invalid print selection.", 400);
    const raw = params.get("choices");
    let choices: Record<string, string> | undefined;
    if (design === null && raw !== null) {
      if (raw.length > 6000) throw new EmbedRequestError("Too many selections.", 400);
      try { choices = selectionsSchema.parse(JSON.parse(raw)); }
      catch { throw new EmbedRequestError("Invalid print selection.", 400); }
    }
    const quick = params.get("preset") === "1" && design === null;
    const quantityParam = params.get("quantity") ?? "1";
    const quantity = quick && /^[1-9][0-9]*$/.test(quantityParam) ? printQuantity.safeParse(Number(quantityParam)).data : undefined;
    if (quick && quantity === undefined) throw new EmbedRequestError("Invalid print quantity.", 400);
    const wallSize = params.get("wallSize");
    const unitCents = Number(params.get("unitCents"));
    if (wallSize !== null && (!quick || !Number.isSafeInteger(unitCents) || unitCents <= 0)) throw new EmbedRequestError("Invalid wall print.", 400);
    const url = design !== null
      ? await reopenPrintEditor(context.siteId, design, context.origin)
      : await openPrintEditor(context.siteId, artwork, params.get("offer") || "", context.origin, params.get("returnPath") || "", choices, request.headers.get(galleryPrintHeader) ?? undefined, quantity, wallSize === null ? undefined : { size: wallSize, unitCents }, params.get("defer") === "1");
    if (!url) throw new EmbedRequestError("This print cannot be opened in the editor.", 404);
    const response = embedJson(quick ? { design: url } : { url }, context);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}

export async function GET(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, { requireModuleId: "content", scope: "content:read", rateLimit: { bucket: "prints:editor-review", limit: 30, windowMinutes: 1 } });
    const cart = request.nextUrl.searchParams.get("cart");
    const designs = cart === null ? null : parsePrintCart(cart);
    if (cart !== null && !designs) throw new EmbedRequestError("Invalid print cart.", 400);
    const review = designs ? await printEditorCartReview(context.siteId, designs)
      : await printEditorReview(context.siteId, request.nextUrl.searchParams.get("design") || "");
    if (!review) throw new EmbedRequestError("This design is unavailable.", 404);
    const response = embedJson(review, context);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) { return embedError(error, { origin: context?.origin ?? null }); }
}
