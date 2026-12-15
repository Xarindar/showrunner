import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { galleryPrintGrant, galleryPrintReturnCookie, galleryPrintReturnPath } from "@/lib/prints/gallery-shop";
import { livePrintsEnabled } from "@/lib/prints/provider";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { publicRateLimitMessage } from "@/lib/public-rate-limit";
import { proofTokenSchema } from "@/modules/portfolio/api/proof-request";

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  const { token } = await params;
  if (!proofTokenSchema.safeParse(token).success) return new Response(null, { status: 404, headers });
  const limit = await publicRateLimitMessage("gallery_print_shop", { limit: 30, windowMinutes: 1 });
  if (limit) return new Response(limit, { status: 429, headers });
  const { siteId, enabledModuleIds } = await getSiteSettings();
  const jazzr = await prisma.siteDomain.findFirst({ where: { siteId, hostname: "admin.jazzrphotography.com" }, select: { id: true } });
  if (!jazzr || !enabledModuleIds.includes("portfolio")) return new Response(null, { status: 404, headers });
  const access = await prisma.portfolioGalleryAccess.findFirst({ where: { siteId, accessToken: token }, select: { id: true, galleryId: true } });
  const bundle = access && await galleryShoppingSelection(siteId, access.galleryId, access.id);
  if (!bundle) return new Response("Finish confirming your download selections to shop your photos.", { status: 404, headers });
  if (!await livePrintsEnabled(siteId) || !await resolvePaymentProviderForSite(siteId, undefined, true).catch(() => null)) {
    return new Response("The Print Shop is currently unavailable.", { status: 503, headers });
  }
  const shop = new URL("https://jazzrphotography.com/prints?gallery-print");
  const grant = await galleryPrintGrant({ siteId, galleryId: bundle.galleryId, accessId: bundle.accessId });
  if (new URL(_request.url).searchParams.has("suggestions")) shop.searchParams.set("suggestions", "1");
  shop.hash = new URLSearchParams({ gallery: grant, back: bundle.accessId }).toString();
  const response = NextResponse.redirect(shop, { status: 303, headers });
  response.cookies.set(galleryPrintReturnCookie, grant, {
    path: galleryPrintReturnPath(bundle.accessId), secure: true, httpOnly: true, sameSite: "lax", maxAge: 12 * 60 * 60,
  });
  return response;
}
