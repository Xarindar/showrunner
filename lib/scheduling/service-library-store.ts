import "server-only";
import type { MediaAsset, ServiceLibraryItem } from "@prisma/client";
import { mediaAssetDisplayUrl } from "@/lib/media";
import { prisma } from "@/lib/prisma";
import type { SessionOffering } from "./session-offering";
import { resolveIncludedServices, serviceLibraryItemSchema } from "./service-library";

export function libraryItemForDisplay(item: ServiceLibraryItem & { mediaAsset?: MediaAsset | null }) {
  const asset = item.mediaAsset;
  const visible = asset && asset.siteId === item.siteId && !asset.isPrivate && !asset.deletedAt;
  return serviceLibraryItemSchema.parse({ ...item, imageUrl: visible ? mediaAssetDisplayUrl(asset, "FULL") : "" });
}

export async function hydrateSessionServiceLibrary(offering: SessionOffering | null, siteId: string) {
  if (!offering || (!offering.coverageItems.length && !offering.addOns.some(item => item.libraryItemId))) return offering;
  const items = await prisma.serviceLibraryItem.findMany({
    where: { siteId, OR: [
      { id: { in: [...offering.coverageItems, ...offering.addOns].flatMap(item => item.libraryItemId ? [item.libraryItemId] : []) } },
      { nameKey: { in: offering.coverageItems.filter(item => !item.libraryItemId).map(item => item.name.trim().toLowerCase()) } }
    ] }, include: { mediaAsset: true }
  });
  return resolveIncludedServices(offering, items.map(libraryItemForDisplay));
}
