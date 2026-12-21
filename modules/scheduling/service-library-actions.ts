"use server";

import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { serviceLibraryInputSchema, serviceLibraryItemSchema, type ServiceLibraryItem } from "@/lib/scheduling/service-library";
import { sessionExtraKind } from "@/lib/scheduling/package-fields";
import { slugify } from "@/lib/slug";

import { libraryItemForDisplay } from "@/lib/scheduling/service-library-store";

export async function saveServiceLibraryCategoryAction(input: unknown): Promise<{ category: string; error?: never } | { error: string; category?: never }> {
  await requireAdmin("scheduling:manage");
  const parsed = serviceLibraryItemSchema.shape.category.safeParse(input);
  if (!parsed.success || !parsed.data) return { error: "Enter a category name between 1 and 120 characters." };
  const { siteId } = await getSiteSettings();
  const label = { equals: parsed.data, mode: "insensitive" } as const;
  const saved = await prisma.serviceCategory.findFirst({ where: { siteId, name: label }, select: { name: true } });
  if (saved) return { category: saved.name };

  const legacy = await prisma.serviceLibraryItem.findFirst({ where: { siteId, category: label }, select: { category: true } });
  const name = legacy?.category ?? parsed.data;
  const baseSlug = slugify(name) || "category";
  const sortOrder = await prisma.serviceCategory.count({ where: { siteId } });
  for (let suffix = 1; ; suffix += 1) {
    const slug = suffix === 1 ? baseSlug : `${baseSlug}-${suffix}`;
    await prisma.serviceCategory.createMany({ data: { siteId, slug, name, sortOrder }, skipDuplicates: true });
    const category = await prisma.serviceCategory.findUniqueOrThrow({
      where: { siteId_slug: { siteId, slug } },
      select: { name: true }
    });
    if (category.name.toLowerCase() === name.toLowerCase()) return { category: category.name };
  }
}

export async function saveServiceLibraryItemAction(input: unknown): Promise<{ item: ServiceLibraryItem; error?: never } | { error: string; item?: never }> {
  await requireAdmin("scheduling:manage");
  const parsed = serviceLibraryInputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { siteId } = await getSiteSettings();
  const { id, imageFraming, ...values } = parsed.data;
  if (values.mediaAssetId && !await prisma.mediaAsset.findFirst({ where: { id: values.mediaAssetId, siteId, isPrivate: false, deletedAt: null }, select: { id: true } })) return { error: "Choose a public photo from this business." };
  if (values.hourlyRateId && !await prisma.hourlyRate.findFirst({ where: { id: values.hourlyRateId, siteId }, select: { id: true } })) return { error: "Choose an hourly rate from this business." };
  if (values.category
    && !await prisma.serviceCategory.findFirst({ where: { siteId, name: values.category }, select: { id: true } })
    && !await prisma.serviceLibraryItem.findFirst({ where: { siteId, category: values.category }, select: { id: true } })) {
    return { error: "Choose a saved category, or use Add category to create one." };
  }
  const data = { ...values, imageFraming: imageFraming ?? Prisma.DbNull, nameKey: values.name.toLowerCase() };
  try {
    if (id) {
      const stored = await prisma.serviceLibraryItem.findFirst({
        where: { siteId, id }, select: { pricingType: true, priceCents: true, deliverables: true }
      });
      if (!stored) return { error: "This library service is no longer available." };
      const sharedPrice = stored.priceCents !== null && sessionExtraKind(stored);
      if (sharedPrice && (data.priceCents !== stored.priceCents || sessionExtraKind(data) !== sharedPrice)) {
        return { error: "Manage this price in Settings → Session extras. Reload the session to see the latest price." };
      }
      if (data.pricingType !== "PER_UNIT" || !data.priceCents || data.deliverables?.finalPhotos !== 1) {
        const linked = await prisma.moduleSetting.findFirst({
          where: { siteId, moduleId: "portfolio", key: "extra-download-price-cents", value: { path: ["serviceLibraryItemId"], equals: id } },
          select: { id: true }
        });
        if (linked) return { error: "Client galleries use this service. Keep it priced per unit with one additional photo and a positive price." };
      }
      const result = await prisma.serviceLibraryItem.updateMany({
        where: { id, siteId }, data: sharedPrice ? { ...data, priceCents: undefined } : data
      });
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
