import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getProofSelection, ProofSelectionError } from "@/lib/portfolio/purchases";
import { getSiteSettings } from "@/lib/site";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { livePrintsEnabled } from "./provider";
import { hostedPrintSandboxEnabled } from "./whcc";
import { artworkOffer, publishedOption, studioOffers } from "./pricing";
import { printOptionsSchema, quotePrints } from "./validation";
import { validCoverPhotoIds } from "./gallery-cover";

import { artworkSourceWhere } from "./artwork-source";
export { artworkSourceWhere } from "./artwork-source";

export async function storePrintOptions(siteId: string) {
  const pricing = await prisma.printPricing.findUnique({ where: { siteId } });
  const options = new Map<string, import("./validation").PrintOption>();
  for (const configured of studioOffers.parse(pricing?.offers || [])) {
    const option = publishedOption(configured, pricing?.markupBps ?? null);
    if (option) options.set(option.id, option);
  }
  return options;
}
export function publishedPrintArtworkWhere(siteId: string): Prisma.PrintArtworkWhereInput {
  return {
    siteId, published: true, mediaAsset: artworkSourceWhere(siteId),
    ...(hostedPrintSandboxEnabled(siteId) ? {} : { NOT: { id: { startsWith: "print-sandbox-" } } }),
  };
}

export async function publicPrintCollection(siteId: string) {
  const pricing = await prisma.printPricing.findUnique({ where: { siteId } });
  const catalog = new Map(studioOffers.parse(pricing?.offers ?? []).map(offer => [offer.id, offer]));
  const rows = await prisma.printArtwork.findMany({
    where: publishedPrintArtworkWhere(siteId),
    orderBy: [{ sortOrder: "asc" }, { title: "asc" }, { id: "asc" }],
    include: {
      category: { select: { id: true, name: true, coverPhotoIds: true } },
      mediaAsset: { select: { variants: { where: { type: "FULL" }, select: { width: true, height: true } } } },
    },
  });
  const checkoutEnabled = (await livePrintsEnabled(siteId)) && Boolean(await resolvePaymentProviderForSite(siteId, undefined, true).catch(() => null));
  const artworks = rows.flatMap(row => {
    const options = printOptionsSchema.safeParse(row.options);
    const assetPath = `/api/media/assets/${encodeURIComponent(row.mediaAssetId)}`;
    return options.success ? [{
      id: row.id, title: row.title, category: row.category,
      imageUrl: `${assetPath}?variant=CARD`, previewUrl: `${assetPath}?variant=FULL`,
      ...row.mediaAsset.variants[0],
      options: options.data.flatMap(({ retailOverrideCents, retailMarkupBps, ...option }) => {
        if (!option.product?.startsWith("whcc-")) return { ...option, priceCents: retailOverrideCents ?? option.priceCents };
        const offer = catalog.get(option.id);
        if (!offer) return [];
        const effectiveOffer = artworkOffer(offer, retailOverrideCents);
        const priced = publishedOption(effectiveOffer, retailMarkupBps ?? pricing?.markupBps ?? null);
        return priced ? { ...priced, ...(effectiveOffer.dynamic && effectiveOffer.fixedCents !== null ? { pricedUpgrades: true } : {}) } : [];
      }),
    }] : [];
  });
  const coverCandidates = new Map<string, typeof artworks>();
  for (const photo of artworks) {
    if (!photo.category || !photo.options.length) continue;
    const candidates = coverCandidates.get(photo.category.id) || [];
    candidates.push(photo);
    coverCandidates.set(photo.category.id, candidates);
  }
  const covers = new Map<string, string[]>();
  for (const { category } of rows) {
    if (category && !covers.has(category.id)) {
      covers.set(category.id, validCoverPhotoIds(category.coverPhotoIds, coverCandidates.get(category.id) || []));
    }
  }
  return { checkoutEnabled, currency: "USD", artworks: artworks.map(photo => photo.category ? {
    ...photo, category: { ...photo.category, coverPhotoIds: covers.get(photo.category.id) || [] },
  } : photo) };
}

export async function galleryPrintView(token: string) {
  const proof = await getProofSelection(token);
  if (!proof) throw new ProofSelectionError("This private gallery is unavailable.", 404);
  const settings = await getSiteSettings();
  const plan = await prisma.galleryPrintPlan.findFirst({ where: { galleryId: proof.gallery.id, siteId: settings.siteId } });
  if (!plan) return null;
  const options = printOptionsSchema.parse(plan.options);
  const quote = quotePrints(options, plan.allowances, plan.selections, proof.items.map(item => item.id));
  return { gallerySlug: proof.gallery.slug, packageLabel: plan.packageLabel, options, allowances: quote.remaining.map(({ optionId, quantity }) => ({ optionId, quantity })),
    selections: quote.selections, extraTotalCents: quote.extraTotalCents, revision: plan.revision, items: proof.items, checkoutEnabled: false as const };
}
export type GalleryPrintView = NonNullable<Awaited<ReturnType<typeof galleryPrintView>>>;

export async function saveGalleryPrints(token: string, revision: number, selections: unknown) {
  const settings = await getSiteSettings();
  await prisma.$transaction(async tx => {
    const access = await tx.portfolioGalleryAccess.findFirst({ where: { siteId: settings.siteId, accessToken: token,
      status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      gallery: { siteId: settings.siteId, status: "PUBLISHED", visibility: "PRIVATE", clientId: { not: null } } }, include: { gallery: true } });
    if (!access?.clientId || access.clientId !== access.gallery.clientId) throw new ProofSelectionError("This private gallery is unavailable.", 404);
    await tx.$queryRaw`SELECT id FROM "PortfolioGallery" WHERE id = ${access.galleryId} FOR UPDATE`;
    const proof = await getProofSelection(token);
    if (!proof || proof.gallery.id !== access.galleryId) throw new ProofSelectionError("This private gallery is unavailable.", 404);
    const plan = await tx.galleryPrintPlan.findFirst({ where: { galleryId: access.galleryId, siteId: settings.siteId } });
    if (!plan) throw new ProofSelectionError("Prints are not configured for this gallery.", 404);
    if (plan.revision !== revision) throw new ProofSelectionError("Print options changed in another window. Reload before saving.", 409);
    let quote;
    try { quote = quotePrints(plan.options, plan.allowances, selections, proof.items.map(item => item.id)); }
    catch (error) { throw new ProofSelectionError(error instanceof Error && !('issues' in error) ? error.message : "Choose valid print quantities and options.", 400); }
    const updated = await tx.galleryPrintPlan.updateMany({ where: { galleryId: access.galleryId, siteId: settings.siteId, revision },
      data: { selections: quote.selections, revision: { increment: 1 } } });
    if (!updated.count) throw new ProofSelectionError("Print options changed. Reload before saving.", 409);
  });
  return galleryPrintView(token);
}
