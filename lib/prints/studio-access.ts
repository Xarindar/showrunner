
import "server-only";
import { getAccessibleMediaWhere, getAdminUser } from "@/lib/auth";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";
import { printPhotoDrivers, printPhotoTypes } from "./artwork-source";
import { studioPrintAssetId } from "./studio-print-details";

export async function studioPrintAccess(user: Awaited<ReturnType<typeof getAdminUser>>, siteId: string, assetId: string) {
  if (!user || !hasAdminPermission(user, "media:manage") || !hasAdminPermission(user, "settings:update") ||
    !studioPrintAssetId.safeParse(assetId).success) return null;
  const asset = await prisma.mediaAsset.findFirst({
    where: await getAccessibleMediaWhere(user, siteId, {
      id: assetId, deletedAt: null, driver: { in: [...printPhotoDrivers] }, mimeType: { in: [...printPhotoTypes] },
    }),
    select: { id: true, filename: true },
  });
  return asset ? { scope: { siteId, mediaAssetId: asset.id, requestedById: user.id }, filename: asset.filename } : null;
}
