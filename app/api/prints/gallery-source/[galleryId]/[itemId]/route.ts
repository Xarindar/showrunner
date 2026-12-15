import { NextRequest } from "next/server";
import { renderGalleryProof } from "@/lib/media-proofs";
import sharp from "sharp";
import { fetchMediaAssetSource } from "@/lib/media";
import { readGalleryPrintImage } from "@/lib/prints/gallery-shop";

export async function GET(request: NextRequest, { params }: { params: Promise<{ galleryId: string; itemId: string }> }) {
  const preview = request.nextUrl.searchParams.get("preview") === "1";
  const asset = await readGalleryPrintImage(await params, request.nextUrl.searchParams.get("token") || "", preview);
  const source = asset && await fetchMediaAssetSource(asset, request, "DOWNLOAD");
  if (!asset || !source?.ok) return new Response(null, { status: 404 });
  if ("proofOnly" in asset) {
    const proof = await renderGalleryProof(Buffer.from(await source.arrayBuffer()));
    return new Response(new Uint8Array(proof.data), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store" } });
  }
  const image = sharp(Buffer.from(await source.arrayBuffer())).rotate().flatten({ background: "#fff" });
  if (preview) image.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
  const jpeg = await image.jpeg({ quality: preview ? 86 : 96 }).toBuffer();
  if (jpeg.length > 40_000_000) return new Response(null, { status: 413 });
  return new Response(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
}
