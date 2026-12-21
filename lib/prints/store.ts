import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { livePrintsEnabled } from "./provider";
import { hostedPrintSandboxEnabled } from "./whcc";
import { artworkOffer, publishedOption, studioOffers } from "./pricing";
import { printOptionsSchema } from "./validation";
import { validCoverPhotoIds } from "./gallery-cover";

import { artworkSourceWhere } from "./artwork-source";
export { artworkSourceWhere } from "./artwork-source";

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
