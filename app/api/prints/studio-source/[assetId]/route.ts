
import type { NextRequest } from "next/server";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { fetchMediaAssetSource } from "@/lib/media";
import { printPhotoDrivers, printPhotoTypes } from "@/lib/prints/artwork-source";
import { labJpegResponse, validStudioLabImage } from "@/lib/prints/source";

export async function GET(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const [{ siteId }, { assetId }] = await Promise.all([getSiteSettings(), params]);
  if (!validStudioLabImage(siteId, assetId, request.nextUrl.searchParams)) return new Response(null, { status: 404 });
  // An accepted order may still need its original after the studio archives the file.
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: assetId, siteId, driver: { in: [...printPhotoDrivers] }, mimeType: { in: [...printPhotoTypes] } },
  });
  if (!asset) return new Response(null, { status: 404 });
  try {
    const source = await fetchMediaAssetSource(asset, request, "DOWNLOAD");
    return source?.ok ? await labJpegResponse(source) : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 422 });
  }
}
