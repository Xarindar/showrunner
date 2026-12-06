import { readBoundedText, RequestBodyTooLarge } from "@/lib/api/bounded-body";
import type { NextRequest } from "next/server";
import { authorizeEmbedRequest, embedError, embedJson, EmbedRequestError, handleEmbedPreflight, type EmbedContext } from "@/lib/embed/gateway";
import { createPublicSchedulingBooking, hasPublicSchedulingBookingHoneypot } from "@/lib/embed/public-scheduling";
import { publicRateLimitForSite } from "@/lib/public-rate-limit";

export const dynamic = "force-dynamic";

const bookingRateLimit = { limit: 30, windowMinutes: 10 };

export async function OPTIONS(request: NextRequest) {
  return handleEmbedPreflight(request);
}

export async function POST(request: NextRequest) {
  let context: EmbedContext | null = null;
  try {
    context = await authorizeEmbedRequest(request, {
      scope: "scheduling:write",
      requireModuleId: "scheduling",
      rateLimit: { bucket: "booking", ...bookingRateLimit }
    });

    let body: unknown;
    try {
      body = JSON.parse(await readBoundedText(request, 256 * 1024));
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) throw new EmbedRequestError("Booking request is too large.", 413);
      throw new EmbedRequestError("Send a valid JSON booking request.", 400);
    }

    if (hasPublicSchedulingBookingHoneypot(body)) {
      return embedJson({ ok: true, booking: null }, context, { status: 201 });
    }

    const limited = await publicRateLimitForSite(context.siteId, "booking_submission", bookingRateLimit);
    if (limited) throw new EmbedRequestError(limited, 429);

    const searchParams = Object.fromEntries(request.nextUrl.searchParams.entries());
    return embedJson(await createPublicSchedulingBooking({ body, searchParams, siteId: context.siteId }), context, { status: 201 });
  } catch (error) {
    return embedError(error, { origin: context?.origin ?? null });
  }
}
