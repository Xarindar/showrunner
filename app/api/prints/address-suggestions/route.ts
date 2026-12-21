import { z } from "zod";
import { readBoundedText, RequestBodyTooLarge } from "@/lib/api/bounded-body";
import { publicRateLimitMessage } from "@/lib/public-rate-limit";
import { containsLikelyCardNumber } from "@/lib/payments/card-input";
import { shippingAddressSuggestions } from "@/lib/prints/shipping-address-lookup";

const contextField = z.string().trim().max(100).nullish();
const search = z.object({
  query: z.string().trim().min(3).max(100), country: z.string().regex(/^[A-Z]{2}$/),
  city: contextField, state: contextField, zip: contextField,
});
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = JSON.parse(await readBoundedText(request, 1024));
  } catch (error) {
    return Response.json({ suggestions: [] }, { status: error instanceof RequestBodyTooLarge ? 413 : 400, headers });
  }
  const input = search.safeParse(body);
  if (!input.success || Object.values(input.data).some(value => containsLikelyCardNumber(value))) {
    return Response.json({ suggestions: [] }, { status: 400, headers });
  }
  try {
    if (await publicRateLimitMessage("print-address-suggestions", { limit: 60, windowMinutes: 1 })) {
      return Response.json({ suggestions: [] }, { status: 429, headers });
    }
    const suggestions = await shippingAddressSuggestions(input.data);
    return Response.json({ suggestions }, { headers });
  } catch {
    return Response.json({ suggestions: [] }, { status: 503, headers });
  }
}
