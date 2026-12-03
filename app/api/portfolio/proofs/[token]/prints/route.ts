import { NextResponse } from "next/server";
import { z } from "zod";
import { galleryPrintView, saveGalleryPrints } from "@/lib/prints/store";
import { ProofSelectionError } from "@/lib/portfolio/purchases";
import { publicRateLimitMessage } from "@/lib/public-rate-limit";
import { isSameOriginProofRequest, proofTokenSchema, readProofRequestBody } from "@/modules/portfolio/api/proof-request";
import { printSelectionsSchema } from "@/lib/prints/validation";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers });
type Props = { params: Promise<{ token: string }> };
const schema = z.object({ revision: z.number().int().min(1), selections: printSelectionsSchema }).strict();
async function handle(request: Request, props: Props, write: boolean) {
  if (write && !isSameOriginProofRequest(request)) return json({ error: "Open your private gallery to save prints." }, 403);
  try {
    const { token } = await props.params;
    if (!proofTokenSchema.safeParse(token).success) return json({ error: "Gallery unavailable." }, 404);
    const limit = await publicRateLimitMessage(write ? "print_selection_save" : "print_selection_read", { limit: write ? 30 : 120, windowMinutes: 1 });
    if (limit) return json({ error: limit }, 429);
    if (!write) return json(await galleryPrintView(token));
    let parsed;
    try { parsed = schema.safeParse(await readProofRequestBody(request)); } catch { return json({ error: "Send a valid print selection." }, 400); }
    if (!parsed.success) return json({ error: "Choose valid print quantities and options. Prices are set by your photographer." }, 400);
    return json(await saveGalleryPrints(token, parsed.data.revision, parsed.data.selections));
  } catch (error) { return json({ error: error instanceof ProofSelectionError ? error.message : "Prints could not load. Reload or contact your photographer." }, error instanceof ProofSelectionError ? error.status : 503); }
}
export async function GET(request: Request, props: Props) { return handle(request, props, false); }
export async function POST(request: Request, props: Props) { return handle(request, props, true); }
