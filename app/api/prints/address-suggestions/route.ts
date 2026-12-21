import { z } from "zod";
import { readBoundedText, RequestBodyTooLarge } from "@/lib/api/bounded-body";
import { lookupLocationMatches } from "@/lib/locations";
import { publicRateLimitMessage } from "@/lib/public-rate-limit";
import { printShippingRegion } from "@/lib/prints/shipping-address";

const contextField = z.string().trim().max(100).optional();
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
  if (!input.success) return Response.json({ suggestions: [] }, { status: 400, headers });
  try {
    if (await publicRateLimitMessage("print-address-suggestions", { limit: 60, windowMinutes: 1 })) {
      return Response.json({ suggestions: [] }, { status: 429, headers });
    }
    const { query, country, city, state, zip } = input.data;
    const locality = [city, state, zip].filter(Boolean).join(" ");
    const scopedQuery = [query, locality].filter(Boolean).join(", ");
    const number = /^(\d+[a-z]?)\s/i.exec(query)?.[1];
    const results = await lookupLocationMatches(scopedQuery.length <= 200 ? scopedQuery : query, country, number);
    const suggestions = results.filter(match => match.address.length <= 100).map(match => ({
      ...match, state: printShippingRegion(country, match.state),
    }));
    return Response.json({ suggestions }, { headers });
  } catch {
    return Response.json({ suggestions: [] }, { status: 503, headers });
  }
}
