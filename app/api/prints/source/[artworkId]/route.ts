import { NextRequest } from "next/server";
import sharp from "sharp";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { fetchMediaAssetSource } from "@/lib/media";
import { validLabImage } from "@/lib/prints/source";
import { artworkSourceWhere } from "@/lib/prints/store";
export async function GET(request: NextRequest, { params }: { params: Promise<{ artworkId: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params;
  if (!validLabImage(siteId, artworkId, request.nextUrl.searchParams)) return new Response(null, { status: 404 });
  const art = await prisma.printArtwork.findFirst({ where: { id: artworkId, siteId, published: true, mediaAsset: artworkSourceWhere(siteId) }, include: { mediaAsset: true } });
  if (!art) return new Response(null, { status: 404 });
  const source = await fetchMediaAssetSource(art.mediaAsset, request, "DOWNLOAD");
  if (!source?.ok) return new Response(null, { status: 404 });
  const preview = request.nextUrl.searchParams.get("preview") === "1";
  const image = sharp(Buffer.from(await source.arrayBuffer())).rotate().flatten({ background: "#fff" });
  if (preview) image.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
  const jpeg = await image.jpeg({ quality: preview ? 86 : 96 }).toBuffer();
  if (jpeg.length > 40_000_000) return new Response(null, { status: 413 });
  return new Response(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } });
}
