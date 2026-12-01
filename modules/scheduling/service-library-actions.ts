"use server";

import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { serviceLibraryInputSchema, type ServiceLibraryItem } from "@/lib/scheduling/service-library";

import { libraryItemForDisplay } from "@/lib/scheduling/service-library-store";

export async function saveServiceLibraryItemAction(input: unknown): Promise<{ item: ServiceLibraryItem; error?: never } | { error: string; item?: never }> {
  await requireAdmin("scheduling:manage");
  const parsed = serviceLibraryInputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { siteId } = await getSiteSettings();
  const { id, imageFraming, ...values } = parsed.data;
  if (values.mediaAssetId && !await prisma.mediaAsset.findFirst({ where: { id: values.mediaAssetId, siteId, isPrivate: false, deletedAt: null }, select: { id: true } })) return { error: "Choose a public photo from this business." };
  if (values.hourlyRateId && !await prisma.hourlyRate.findFirst({ where: { id: values.hourlyRateId, siteId }, select: { id: true } })) return { error: "Choose an hourly rate from this business." };
  const data = { ...values, imageFraming: imageFraming ?? Prisma.DbNull, nameKey: values.name.toLowerCase() };
  try {
    if (id) {
      const result = await prisma.serviceLibraryItem.updateMany({ where: { id, siteId }, data });
      if (!result.count) return { error: "This library service is no longer available." };
      return { item: libraryItemForDisplay(await prisma.serviceLibraryItem.findFirstOrThrow({ where: { id, siteId }, include: { mediaAsset: true } })) };
    }
    const item = await prisma.serviceLibraryItem.create({ data: { ...data, siteId }, include: { mediaAsset: true } });
    return { item: libraryItemForDisplay(item) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A service with this name already exists. Choose it from the library or use a different name." };
    }
    return { error: "The service could not be saved. Your details are still here; please try again." };
  }
}
