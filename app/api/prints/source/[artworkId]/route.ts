import { NextRequest } from "next/server";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { fetchMediaAssetSource } from "@/lib/media";
import { labJpegResponse, validLabImage } from "@/lib/prints/source";
import { publishedPrintArtworkWhere } from "@/lib/prints/store";
export async function GET(request: NextRequest, { params }: { params: Promise<{ artworkId: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params;
  if (!validLabImage(siteId, artworkId, request.nextUrl.searchParams)) return new Response(null, { status: 404 });
  const art = await prisma.printArtwork.findFirst({ where: { ...publishedPrintArtworkWhere(siteId), id: artworkId }, include: { mediaAsset: true } });
  if (!art) return new Response(null, { status: 404 });
  const source = await fetchMediaAssetSource(art.mediaAsset, request, "DOWNLOAD");
  if (!source?.ok) return new Response(null, { status: 404 });
  const preview = request.nextUrl.searchParams.get("preview") === "1";
  return labJpegResponse(source, preview);
}
