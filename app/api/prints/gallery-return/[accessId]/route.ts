import type { NextRequest } from "next/server";
import { getReleasedGalleryPrintLink, galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { galleryPrintReturnCookie, galleryPrintScope, galleryPrintShopUrl } from "@/lib/prints/gallery-shop";
import { getSiteSettings } from "@/lib/site";

export async function GET(request: NextRequest, { params }: { params: Promise<{ accessId: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  const { siteId, enabledModuleIds } = await getSiteSettings();
  const { accessId } = await params;
  const grant = request.cookies.get(galleryPrintReturnCookie)?.value ?? "";
  const scope = await galleryPrintScope(siteId, grant);
  const resume = request.nextUrl.searchParams.get("resume") === "1";
  const authorized = enabledModuleIds.includes("portfolio") && scope?.accessId === accessId;
  if (resume) {
    const selection = authorized && await galleryShoppingSelection(siteId, scope.galleryId, scope.accessId);
    const destination = selection ? galleryPrintShopUrl(grant, accessId, request.nextUrl.searchParams)
      : new URL("https://jazzrphotography.com/prints?gallery-print&gallery-session=unavailable");
    return new Response(null, { status: 303, headers: { ...headers, Location: destination.href } });
  }
  if (!authorized) {
    return new Response("Reopen your private gallery from your photographer’s link.", { status: 404, headers });
  }
  const link = await getReleasedGalleryPrintLink(siteId, scope.galleryId, scope.accessId) ?? await galleryShoppingSelection(siteId, scope.galleryId, scope.accessId);
  return link ? new Response(null, { status: 303, headers: { ...headers, Location: `/proofs/${encodeURIComponent(link.accessToken)}` } })
    : new Response("This gallery is no longer available.", { status: 404, headers });
}
