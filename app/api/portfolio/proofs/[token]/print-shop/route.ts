import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { galleryPrintGrant, galleryPrintReturnCookie, galleryPrintReturnPath, galleryPrintShopUrl } from "@/lib/prints/gallery-shop";
import { printEditorEnvironment } from "@/lib/prints/editor";
import { hostedPrintSandboxEnabled } from "@/lib/prints/whcc";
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
  if (!hostedPrintSandboxEnabled(siteId) && (await printEditorEnvironment(siteId) !== "live" ||
      !await resolvePaymentProviderForSite(siteId, undefined, true).catch(() => null))) {
    return new Response(null, { status: 303, headers: { ...headers, Location: `/proofs/${encodeURIComponent(token)}` } });
  }
  const grant = await galleryPrintGrant({ siteId, galleryId: bundle.galleryId, accessId: bundle.accessId });
  const response = NextResponse.redirect(galleryPrintShopUrl(grant, bundle.accessId), { status: 303, headers });
  response.cookies.set(galleryPrintReturnCookie, grant, {
    path: galleryPrintReturnPath(bundle.accessId), secure: true, httpOnly: true, sameSite: "lax", maxAge: 12 * 60 * 60,
  });
  return response;
}
