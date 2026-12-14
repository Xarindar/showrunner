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

export async function getGalleryDownloadPrice(siteId: string, db: Pick<Prisma.TransactionClient, "moduleSetting"> = prisma) {
  const setting = await db.moduleSetting.findUnique({
    where: { siteId_moduleId_key: { siteId, ...priceSetting } },
    select: { value: true }
  });
  return priceCents.safeParse(setting?.value).data ?? defaultGalleryDownloadPriceCents;
}

export async function saveGalleryDownloadPrice(siteId: string, value: number) {
  await prisma.moduleSetting.upsert({
    where: { siteId_moduleId_key: { siteId, ...priceSetting } },
    update: { value },
    create: { siteId, ...priceSetting, value }
  });
}
