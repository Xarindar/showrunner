import { hasAdminPermission, requireAdmin } from "@/lib/auth";
import { notFound } from "next/navigation";
import { isMediaUploadDriverConfigured } from "@/lib/media";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { artworkSourceWhere, printPhotoDrivers } from "@/lib/prints/artwork-source";
import { catalogPrintOption, studioOffers } from "@/lib/prints/pricing";
import { artworkDraftSchema, savedArtworkOptionsSchema } from "@/lib/prints/validation";
import { ArtworkEditor } from "@/modules/prints/artwork-editor";
import { ArtworkForm } from "@/modules/prints/artwork-form";

export async function PrintArtworkPage({ productModule = false }: { productModule?: boolean }) {
  await requireAdmin(productModule ? "products:manage" : "content:manage");
  const { siteId } = await getSiteSettings();
  const [asset, rows, categories] = await Promise.all([
    prisma.mediaAsset.findFirst({ where: artworkSourceWhere(siteId), select: { id: true } }),
    prisma.printArtwork.findMany({ where: { siteId }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }, { id: "asc" }] }),
    prisma.printCategory.findMany({ where: { siteId }, orderBy: { nameKey: "asc" }, select: { id: true, name: true } }),
  ]);
  const offers = rows.map(({ id, mediaAssetId, title, sortOrder, published, revision, categoryId, options }) =>
    ({ id, mediaAssetId, title, sortOrder, published, revision, categoryId, options: savedArtworkOptionsSchema.parse(options) }));
  return <div className="stack products-workspace service-workspace">
    <header className="page-header"><h1>{productModule ? "Products" : "Prints"}</h1></header>
    <div className="admin-index-panel">
      <ArtworkEditor offers={offers} hasPhotos={Boolean(asset)} categories={categories} productModule={productModule} />
    </div>
  </div>;
}

export async function PrintArtworkEditPage({ photoId, productModule = false }: { photoId: string; productModule?: boolean }) {
  const actor = await requireAdmin(productModule ? "products:manage" : "content:manage");
  const { siteId, mediaDriver } = await getSiteSettings();
  const [row, categories, pricing] = await Promise.all([
    photoId === "new" ? null : prisma.printArtwork.findFirst({ where: { siteId, id: photoId } }),
    prisma.printCategory.findMany({ where: { siteId }, orderBy: { nameKey: "asc" }, select: { id: true, name: true } }),
    prisma.printPricing.findUnique({ where: { siteId } }),
  ]);
  if (photoId !== "new" && !row) notFound();
  const asset = row ? await prisma.mediaAsset.findFirst({
    where: { siteId, id: row.mediaAssetId }, select: { id: true, alt: true, filename: true }
  }) : null;
  const initialPhoto = asset ? {
    id: asset.id, alt: asset.alt || asset.filename, filename: asset.filename,
    thumbnailUrl: `/api/media/assets/${encodeURIComponent(asset.id)}?variant=FULL`
  } : null;
  const markup = pricing?.markupBps ?? null;
  const catalog = studioOffers.parse(pricing?.offers ?? []).map(offer => ({
    option: catalogPrintOption(offer), costCents: offer.costCents, fixedCents: offer.fixedCents
  }));
  return <ArtworkForm key={photoId} offer={row ? { ...row, options: savedArtworkOptionsSchema.parse(row.options) } : undefined}
    draft={row?.draft ? artworkDraftSchema.parse(row.draft) : undefined}
    initialPhoto={initialPhoto} categories={categories} catalog={catalog} markup={markup} normalizePrices={pricing?.normalizePrices} productModule={productModule}
    canUpload={hasAdminPermission(actor, "media:manage") && printPhotoDrivers.some(driver => driver === mediaDriver) && isMediaUploadDriverConfigured(mediaDriver)}
    canManageSettings={hasAdminPermission(actor, "settings:update")} />;
}
