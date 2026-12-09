import type { Prisma } from "@prisma/client";

export const printPhotoDrivers = ["SERVER_ASSETS", "S3", "R2"] as const;
export const printPhotoTypes = ["image/jpeg", "image/png", "image/webp"] as const;

export function artworkSourceWhere(siteId: string): Prisma.MediaAssetWhereInput {
  return {
    siteId, isPrivate: false, deletedAt: null,
    driver: { in: [...printPhotoDrivers] }, mimeType: { in: [...printPhotoTypes] },
    clientFiles: { none: {} },
    purchasedSelections: { none: {} },
    portfolioItems: { none: { gallery: { OR: [{ clientId: { not: null } }, { visibility: { not: "PUBLIC" } }] } } },
    OR: [
      { portfolioItems: { none: {} } },
      { portfolioItems: { some: { gallery: { siteId, visibility: "PUBLIC", clientId: null, status: "PUBLISHED" } } } }
    ]
  };
}
