import "server-only";

import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { defaultGalleryDownloadPriceCents } from "./selection-policy";

const priceCents = z.number().int().min(1).max(2147483647);
export const galleryDownloadPriceSchema = z.string().trim().regex(/^\d+(\.\d{1,2})?$/, "Enter a price in dollars and cents.")
  .transform(value => Math.round(Number(value) * 100))
  .pipe(priceCents);
const priceSetting = { moduleId: "portfolio", key: "extra-download-price-cents" };

type PricingDb = Pick<Prisma.TransactionClient, "moduleSetting" | "serviceLibraryItem">;
const linkedService = z.object({ serviceLibraryItemId: z.string().min(1) });

// A studio can link its per-photo library item instead of maintaining a second price.
export async function galleryPricing(siteId: string, db: PricingDb = prisma) {
  const setting = await db.moduleSetting.findUnique({
    where: { siteId_moduleId_key: { siteId, ...priceSetting } },
    select: { value: true }
  });
  const link = linkedService.safeParse(setting?.value);
  if (!link.success) {
    return { price: priceCents.safeParse(setting?.value).data ?? defaultGalleryDownloadPriceCents, service: null };
  }
  const service = await db.serviceLibraryItem.findFirstOrThrow({
    where: { siteId, id: link.data.serviceLibraryItemId, pricingType: "PER_UNIT", deliverables: { path: ["finalPhotos"], equals: 1 } },
    select: { id: true, name: true, priceCents: true }
  });
  return { price: priceCents.parse(service.priceCents), service };
}

export async function getGalleryDownloadPrice(siteId: string, db: PricingDb = prisma) {
  return (await galleryPricing(siteId, db)).price;
}

export async function saveGalleryDownloadPrice(siteId: string, value: number, db?: PricingDb): Promise<void> {
  if (!db) return prisma.$transaction(tx => saveGalleryDownloadPrice(siteId, value, tx));
  const { service } = await galleryPricing(siteId, db);
  if (service) {
    await db.serviceLibraryItem.update({
      where: { id: service.id, siteId, pricingType: "PER_UNIT" },
      data: { priceCents: priceCents.max(999999999).parse(value) }
    });
    return;
  }
  priceCents.parse(value);
  await db.moduleSetting.upsert({
    where: { siteId_moduleId_key: { siteId, ...priceSetting } },
    update: { value },
    create: { siteId, ...priceSetting, value }
  });
}
