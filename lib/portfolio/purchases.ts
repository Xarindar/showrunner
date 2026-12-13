import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { GalleryCheckoutRecoveryError, recoverGalleryCheckout } from "./checkout-recovery";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { sessionPackageSnapshotSchema } from "@/lib/scheduling/session-offering";
import { bookingPhotosPaid, hasAllPhotosDelivery, purchaseReleaseStatus, sameSelection, selectionQuote } from "./selection-policy";

export const proofArchivePrefix = "proof-zips/v2/";

function downloadExpiresAt(purchase: { createdAt: Date }) {
  return new Date(purchase.createdAt.getTime() + 14 * 24 * 60 * 60 * 1000);
}

export class ProofSelectionError extends Error {
  constructor(message: string, public status: 400 | 404 | 409 | 503 = 400) { super(message); }
}
export type ProofSelectionView = {
  gallery: { id: string; slug: string; title: string; description: string | null };
  termsVersion: string;
  includedCount: number; extraImagePriceCents: number; currency: string;
  items: Array<{ id: string; title: string | null; altText: string | null }>;
  purchase: null | { id: string; status: string; downloadExpiresAt: string; downloadExpiresLabel: string; selectedItemIds: string[]; includedCount: number; extraCount: number; extraImagePriceCents: number; totalCents: number; currency: string; checkoutUrl: string | null; canRetryCheckout: boolean; bundle: null | { state: string; sizeBytes: number | null } };
};

const purchaseInclude = { selections: { include: { mediaAsset: true, item: true } }, order: { include: { payments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] } } } } satisfies Prisma.PortfolioSelectionPurchaseInclude;

type Tx = Prisma.TransactionClient;
async function activeAccess(db: Tx, token: string, siteId: string) {
  const access = await db.portfolioGalleryAccess.findFirst({
    where: { siteId, accessToken: token, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }], gallery: { siteId, status: "PUBLISHED", visibility: "PRIVATE", clientId: { not: null } } },
    include: { gallery: { include: { booking: { select: { siteId: true, clientId: true, status: true, packageSnapshot: true, billingDocument: { select: { status: true, totalCents: true, currency: true, payments: { select: { status: true, amountCents: true, currency: true, refundedCents: true, disputedAt: true } } } } } }, extraPhotoAddOn: { include: { commerceProduct: true } }, packageProduct: true, purchasedOrder: { include: { items: true, payments: true, gallerySelectionPurchase: { select: { id: true } } } }, items: { include: { mediaAsset: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }, purchase: { include: purchaseInclude } } } }
  });
  if (access?.gallery.extraPhotoAddOn) {
    access.gallery.extraPhotoPriceCents = access.gallery.purchase?.extraPriceCents ?? access.gallery.extraPhotoAddOn.priceCents;
    access.gallery.selectionCurrency = access.gallery.purchase?.currency || access.gallery.extraPhotoAddOn.commerceProduct?.currency || null;
  }
  return access;
}
function validAccess(access: Awaited<ReturnType<typeof activeAccess>>) {
  if (access?.clientId === access?.gallery.clientId && access && hasAllPhotosDelivery(access.gallery)) return true;
  return Boolean(access && access.clientId && access.clientId === access.gallery.clientId && access.gallery.proofingEnabled && access.gallery.selectionAllowance !== null && access.gallery.extraPhotoPriceCents !== null && access.gallery.selectionCurrency && (access.gallery.packageProductId || access.gallery.extraPhotoAddOnId));
}
function directSessionDelivery(access: Awaited<ReturnType<typeof activeAccess>>) {
  const gallery = access?.gallery;
  return Boolean(access?.clientId && gallery && access.clientId === gallery.clientId && gallery.bookingId &&
    gallery.booking?.siteId === gallery.siteId && gallery.booking.clientId === gallery.clientId && gallery.booking.status !== "CANCELED" &&
    !gallery.proofingEnabled && !gallery.packageProductId && !gallery.purchasedOrderId && !gallery.purchase && gallery.downloadEnabled);
}

export async function getClientSessionDelivery(token: string) {
  const settings = await getSiteSettings();
  if (!settings.enabledModuleIds.includes("portfolio") || !token || token.length > 256) return null;
  const access = await activeAccess(prisma, token, settings.siteId);
  if (!access || !directSessionDelivery(access)) return null;
  const gallery = access.gallery;
  return {
    title: gallery.title
  };
}

type Gallery = NonNullable<Awaited<ReturnType<typeof activeAccess>>>["gallery"];

function validPackage(gallery: Gallery) {
  if (hasAllPhotosDelivery(gallery)) return Boolean(gallery.booking && bookingPhotosPaid(gallery.booking) && gallery.purchase && gallery.purchase.totalCents === 0 && !gallery.purchase.orderId && !gallery.purchase.packageProductId && !gallery.purchase.extraPhotoAddOnId);
  if (gallery.extraPhotoAddOnId) {
    const addon = gallery.extraPhotoAddOn;
    return Boolean(!gallery.packageProductId && !gallery.purchasedOrderId && gallery.bookingId && gallery.booking?.siteId === gallery.siteId && gallery.booking.clientId === gallery.clientId && bookingPhotosPaid(gallery.booking) &&
      addon?.siteId === gallery.siteId && addon.commerceProduct?.siteId === gallery.siteId && (Boolean(gallery.purchase) || addon.pricingType === "PER_UNIT" && addon.priceCents !== null && addon.priceCents >= 0 && addon.commerceProduct.type === "DIGITAL" && ["ACTIVE", "DRAFT"].includes(addon.commerceProduct.status) && (addon.deliverables as { finalPhotos?: number } | null)?.finalPhotos === 1));
  }
  const order = gallery.purchasedOrder;
  const lines = order?.items.filter(item => item.productId === gallery.packageProductId);
  return Boolean(order && lines?.length && lines.every(line => line.photoSelectionAllowance !== null) && !order.gallerySelectionPurchase && order.siteId === gallery.siteId && order.clientId === gallery.clientId && ["PAID", "FULFILLED"].includes(order.status) && (order.totalCents === 0 || purchaseReleaseStatus({ totalCents: order.totalCents, currency: order.currency, order }) === "RELEASED") && gallery.packageProduct?.siteId === gallery.siteId && gallery.packageProduct.type === "SERVICE_PACKAGE");
}
function soldPhotoCount(gallery: Gallery) {
  if (gallery.purchasedOrderId) {
    return gallery.purchasedOrder!.items.filter(item => item.productId === gallery.packageProductId)
      .reduce((total, item) => total + (item.photoSelectionAllowance ?? 0) * item.quantity, 0);
  }
  const snapshot = sessionPackageSnapshotSchema.safeParse(gallery.booking?.packageSnapshot).data;
  const count = snapshot?.deliverables?.finalPhotos;
  return count === null ? Infinity : count ?? 0;
}

async function remainingPhotos(db: Tx, gallery: Gallery) {
  const sold = soldPhotoCount(gallery);
  if (!Number.isFinite(sold) || sold === 0) return sold;

  // Earlier immutable purchases keep their allocation. Pending and revoked selections
  // also count because a pending purchase may settle and a revoked one may have downloaded.
  const purchase = gallery.purchase;
  const used = await db.portfolioSelectionPurchase.findMany({
    where: {
      siteId: gallery.siteId,
      clientId: gallery.clientId!,
      gallery: gallery.purchasedOrderId
        ? { purchasedOrderId: gallery.purchasedOrderId, packageProductId: gallery.packageProductId }
        : { bookingId: gallery.bookingId, purchasedOrderId: null },
      ...(purchase && { OR: [{ createdAt: { lt: purchase.createdAt } }, { createdAt: purchase.createdAt, id: { lt: purchase.id } }] })
    },
    select: { selectedCount: true, extraCount: true }
  });
  return Math.max(0, sold - used.reduce((total, row) => total + row.selectedCount - row.extraCount, 0));
}

async function hasFundedSelection(db: Tx, gallery: Gallery) {
  const purchase = gallery.purchase;
  return Boolean(purchase &&
    (purchase.extraCount === 0 || purchase.totalCents > 0) &&
    purchase.selectedCount - purchase.extraCount <= await remainingPhotos(db, gallery));
}

function termsVersion(gallery: { selectionAllowance: number | null; extraPhotoPriceCents: number | null; selectionCurrency: string | null; packageProductId: string | null; purchasedOrderId?: string | null; extraPhotoAddOnId?: string | null }, allowance: number) {
  return createHash("sha256").update(JSON.stringify([allowance, gallery.extraPhotoPriceCents, gallery.selectionCurrency, gallery.packageProductId, gallery.purchasedOrderId, ...(gallery.extraPhotoAddOnId ? [gallery.extraPhotoAddOnId] : [])])).digest("hex");
}
function releaseStatus(purchase: Prisma.PortfolioSelectionPurchaseGetPayload<{ include: typeof purchaseInclude }>) {
  if (purchase.revokedAt) return "REFUNDED";
  if (purchase.order && (purchase.order.siteId !== purchase.siteId || purchase.order.clientId !== purchase.clientId)) return "BLOCKED";
  if (downloadExpiresAt(purchase).getTime() <= Date.now()) return "EXPIRED";
  return purchaseReleaseStatus(purchase);
}

export async function getProofSelection(token: string): Promise<ProofSelectionView | null> {
  const settings = await getSiteSettings();
  if (!settings.enabledModuleIds.includes("portfolio") || !token || token.length > 256) return null;
  const access = await activeAccess(prisma, token, settings.siteId);
  if (!validAccess(access) || !access || !validPackage(access.gallery)) return null;
  const gallery = access.gallery;
  const purchase = gallery.purchase;
  const allowance = purchase?.allowance ?? Math.min(gallery.selectionAllowance!, await remainingPhotos(prisma, gallery));
  let status = purchase && purchase.clientId === access.clientId && purchase.siteId === settings.siteId ? releaseStatus(purchase) : "BLOCKED";
  const funded = !purchase || await hasFundedSelection(prisma, gallery);
  if (!funded) status = "BLOCKED";
  const canBundle = purchase && status === "RELEASED" && gallery.downloadEnabled && releasedAssets(purchase, gallery.id, settings.siteId);
  const bundle = purchase && canBundle
    ? await prisma.portfolioProofBundle.findUnique({ where: { purchaseId: purchase.id } }) : null;
  const staleArchive = bundle?.state === "READY" && !bundle.key?.startsWith(proofArchivePrefix);
  return {
    gallery: { id: gallery.id, slug: gallery.slug, title: gallery.title, description: gallery.description },
    termsVersion: termsVersion(gallery, allowance),
    includedCount: allowance, extraImagePriceCents: purchase?.extraPriceCents ?? gallery.extraPhotoPriceCents!, currency: purchase?.currency ?? gallery.selectionCurrency!,
    items: gallery.items.filter(item => item.type === "IMAGE" && item.isDownloadable && item.mediaAsset?.isPrivate && !item.mediaAsset.deletedAt && item.mediaAsset.siteId === settings.siteId && ["S3", "R2", "SERVER_ASSETS"].includes(item.mediaAsset.driver)).map(item => ({ id: item.id, title: item.title, altText: item.altText })),
    purchase: purchase ? {
      id: purchase.id, status, downloadExpiresAt: downloadExpiresAt(purchase).toISOString(), downloadExpiresLabel: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: settings.timezone, timeZoneName: "short" }).format(downloadExpiresAt(purchase)), selectedItemIds: purchase.selections.map(s => s.itemId), includedCount: purchase.allowance, extraCount: purchase.extraCount, extraImagePriceCents: purchase.extraPriceCents, totalCents: purchase.totalCents, currency: purchase.currency,
      checkoutUrl: null,
      canRetryCheckout: funded && purchase.totalCents > 0 && !purchase.revokedAt && status !== "RELEASED" && status !== "REFUNDED" && status !== "EXPIRED" && Boolean(purchase.order && ["PENDING", "CANCELED"].includes(purchase.order.status) && purchase.order.siteId === settings.siteId && purchase.order.clientId === access.clientId && purchase.order.totalCents === purchase.totalCents && purchase.order.currency === purchase.currency),
      bundle: canBundle
        ? { state: staleArchive ? "NEW" : bundle?.state || "NEW", sizeBytes: staleArchive || bundle?.sizeBytes == null ? null : Number(bundle.sizeBytes) } : null
    } : null
  };
}

function releasedAssets(purchase: Prisma.PortfolioSelectionPurchaseGetPayload<{ include: typeof purchaseInclude }>, galleryId: string, siteId: string) {
  if (!purchase.selections.length || purchase.selections.some(s => s.item.galleryId !== galleryId || s.item.type !== "IMAGE" ||
    !s.item.isDownloadable || s.item.mediaAssetId !== s.mediaAssetId || s.mediaAsset.id !== s.mediaAssetId ||
    s.mediaAsset.siteId !== siteId || !s.mediaAsset.isPrivate || s.mediaAsset.deletedAt ||
    !["S3", "R2", "SERVER_ASSETS"].includes(s.mediaAsset.driver))) return null;
  return purchase.selections.map(s => ({ itemId: s.itemId, asset: s.mediaAsset }));
}

export async function getReleasedProofBundle(token: string, siteId: string) {
  if (!token || token.length > 256) return null;
  const access = await activeAccess(prisma, token, siteId);
  const purchase = access?.gallery.purchase;
  if (!access || !validAccess(access) || !validPackage(access.gallery) || !access.gallery.downloadEnabled ||
    !purchase || purchase.siteId !== siteId || purchase.clientId !== access.clientId || releaseStatus(purchase) !== "RELEASED" || !await hasFundedSelection(prisma, access.gallery)) return null;
  const assets = releasedAssets(purchase, access.galleryId, siteId);
  if (!assets) return null;
  return { accessId: access.id, galleryId: access.galleryId, purchaseId: purchase.id, assets };
}

export async function getReleasedGalleryPrintLink(siteId: string, galleryId: string, accessId: string) {
  const link = await prisma.portfolioGalleryAccess.findFirst({ where: { id: accessId, siteId, galleryId, status: "ACTIVE" }, select: { accessToken: true } });
  const bundle = link && await getReleasedProofBundle(link.accessToken, siteId);
  return link && bundle ? { accessToken: link.accessToken, bundle } : null;
}

export async function getReleasedGalleryPrints(siteId: string, galleryId: string, accessId: string) {
  return (await getReleasedGalleryPrintLink(siteId, galleryId, accessId))?.bundle ?? null;
}

export async function galleryPrintLabAsset(input: { siteId: string; galleryId: string; itemId: string; accessId: string; assetId: string }) {
  const bundle = await getReleasedGalleryPrints(input.siteId, input.galleryId, input.accessId);
  return bundle?.assets.find(row => row.itemId === input.itemId && row.asset.id === input.assetId)?.asset ?? null;
}

/** Called by the authenticated send flow inside its gallery-locking transaction. */
export async function releaseAllSessionPhotos(tx: Tx, token: string, siteId: string) {
  const access = await activeAccess(tx, token, siteId);
  if (!access || access.clientId !== access.gallery.clientId || !hasAllPhotosDelivery(access.gallery)) throw new ProofSelectionError("This package does not include all photos.", 409);
  const gallery = access.gallery;
  if (!gallery.booking || !bookingPhotosPaid(gallery.booking)) throw new ProofSelectionError("The booking must be paid before sharing originals.", 409);
  if (gallery.purchase) {
    if (!validPackage(gallery) || gallery.purchase.clientId !== access.clientId || gallery.purchase.siteId !== siteId || releaseStatus(gallery.purchase) !== "RELEASED") throw new ProofSelectionError("This gallery already has a different or revoked delivery.", 409);
    return;
  }
  if (gallery.processingUploads || gallery.processingError) throw new ProofSelectionError("Wait until all session images are ready before sharing.", 409);
  const items = gallery.items;
  if (!items.length || items.some(item => item.type !== "IMAGE" || !item.isDownloadable || !item.mediaAsset?.isPrivate || item.mediaAsset.deletedAt || item.mediaAsset.siteId !== siteId || !["S3", "R2", "SERVER_ASSETS"].includes(item.mediaAsset.driver))) throw new ProofSelectionError("One or more delivery photos are unavailable.", 409);
  await tx.portfolioSelectionPurchase.create({ data: {
    galleryId: gallery.id, siteId, clientId: access.clientId!, packageName: "All session photos", allowance: items.length,
    selectedCount: items.length, extraCount: 0, extraPriceCents: 0, totalCents: 0, currency: "USD",
    selections: { create: items.map(item => ({ itemId: item.id, mediaAssetId: item.mediaAssetId! })) }
  } });
}

/** Every individual download still requires a released selection. */
export async function authorizeGalleryOriginal(input: { siteId: string; galleryId: string; itemId: string; accessId: string; mediaAssetId?: string }) {
  const access = await prisma.portfolioGalleryAccess.findFirst({ where: { id: input.accessId, siteId: input.siteId, galleryId: input.galleryId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { accessToken: true } });
  if (!access) return false;
  const bundle = await getReleasedProofBundle(access.accessToken, input.siteId);
  return Boolean(bundle?.assets.some(s => s.itemId === input.itemId && (!input.mediaAssetId || s.asset.id === input.mediaAssetId)));
}

export async function finalizeProofSelection(input: { token: string; itemIds: string[]; expectedTermsVersion: string }): Promise<{ purchaseId: string; checkoutUrl: string | null; status: string }> {
  if (!input.token || input.token.length > 256 || !Array.isArray(input.itemIds) || input.itemIds.length < 1 || input.itemIds.length > 2000 || input.itemIds.some(id => typeof id !== "string" || !id || id.length > 128) || new Set(input.itemIds).size !== input.itemIds.length) throw new ProofSelectionError("Choose a valid set of photos.");
  const settings = await getSiteSettings();
  if (!settings.enabledModuleIds.includes("portfolio")) throw new ProofSelectionError("Gallery unavailable.", 404);
  // Serialize different links/selections for one gallery; the unique gallery purchase is a second backstop.
  const purchase = await prisma.$transaction(async tx => {
    let access = await activeAccess(tx, input.token, settings.siteId);
    if (!access || !validAccess(access)) throw new ProofSelectionError("Gallery unavailable.", 404);
    await tx.$queryRaw`SELECT id FROM "PortfolioGallery" WHERE id = ${access.galleryId} FOR UPDATE`;
    access = await activeAccess(tx, input.token, settings.siteId);
    if (!access || !validAccess(access) || !validPackage(access.gallery)) throw new ProofSelectionError("Gallery package is unavailable. Contact your photographer.", 409);
    const gallery = access.gallery;
    if (gallery.purchase) {
      if (gallery.purchase.siteId !== settings.siteId || gallery.purchase.clientId !== access.clientId) throw new ProofSelectionError("This selection is unavailable for this client.", 404);
      if (!sameSelection(gallery.purchase.selections.map(s => s.itemId), input.itemIds)) throw new ProofSelectionError("This gallery already has a finalized selection. Refresh to view it.", 409);
      if (!await hasFundedSelection(tx, gallery)) throw new ProofSelectionError("This selection exceeds the purchased allowance. Contact your photographer.", 409);
      return gallery.purchase;
    }
    // Every gallery drawing on the same entitlement serializes on its funding row.
    if (gallery.purchasedOrderId) {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${gallery.purchasedOrderId} FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${gallery.bookingId} FOR UPDATE`;
    }
    access = await activeAccess(tx, input.token, settings.siteId);
    if (!access || !validAccess(access) || !validPackage(access.gallery)) throw new ProofSelectionError("Gallery package is unavailable. Contact your photographer.", 409);
    const allowance = Math.min(access.gallery.selectionAllowance!, await remainingPhotos(tx, access.gallery));
    if (input.expectedTermsVersion !== termsVersion(access.gallery, allowance)) throw new ProofSelectionError("Package terms changed. Refresh and review the updated price before confirming.", 409);
    const selected = input.itemIds.map(id => gallery.items.find(item => item.id === id));
    if (selected.some(item => !item || item.type !== "IMAGE" || !item.isDownloadable || !item.mediaAsset?.isPrivate || item.mediaAsset.deletedAt || item.mediaAsset.siteId !== settings.siteId || !["S3", "R2", "SERVER_ASSETS"].includes(item.mediaAsset.driver))) throw new ProofSelectionError("One or more selected photos are unavailable.", 409);
    let quote;
    try { quote = selectionQuote(selected.length, allowance, gallery.extraPhotoPriceCents!, gallery.selectionCurrency!); } catch (error) { throw new ProofSelectionError(error instanceof Error ? error.message : "Invalid package.", 409); }
    if (quote.extraCount > 0 && quote.totalCents === 0) throw new ProofSelectionError("Extra photos are unavailable. Contact your photographer.", 409);
    const client = await tx.client.findFirst({ where: { id: access.clientId!, siteId: settings.siteId } });
    if (!client) throw new ProofSelectionError("Client unavailable.", 404);
    const provider = quote.totalCents > 0 ? await resolvePaymentProviderForSite(settings.siteId, undefined, true) : null;
    if (provider && !["STRIPE", "SQUARE", "PAYPAL"].includes(provider)) throw new ProofSelectionError("Online payment is unavailable.", 503);
    const order = quote.totalCents > 0 ? await tx.order.create({ data: {
      siteId: settings.siteId, clientId: client.id, orderNumber: `PHOTO-${randomUUID()}`, customerName: client.name, customerEmail: client.email, status: "PENDING", currency: gallery.selectionCurrency!, subtotalCents: quote.totalCents, totalCents: quote.totalCents,
      items: { create: { productId: gallery.extraPhotoAddOn?.commerceProductId || gallery.packageProductId!, name: gallery.extraPhotoAddOn?.name || `${gallery.title}: extra selected photos`, quantity: quote.extraCount, unitPriceCents: gallery.extraPhotoPriceCents!, lineTotalCents: quote.totalCents } },
      payments: { create: { provider: provider!, status: "PENDING", amountCents: quote.totalCents, currency: gallery.selectionCurrency! } }
    } }) : null;
    const created = await tx.portfolioSelectionPurchase.create({ data: { galleryId: gallery.id, siteId: settings.siteId, clientId: client.id, packageProductId: gallery.packageProductId, extraPhotoAddOnId: gallery.extraPhotoAddOnId, packageName: gallery.extraPhotoAddOn?.name || gallery.packageProduct!.name, allowance, extraPriceCents: gallery.extraPhotoPriceCents!, currency: gallery.selectionCurrency!, ...quote, selectedCount: selected.length, orderId: order?.id, selections: { create: selected.map(item => ({ itemId: item!.id, mediaAssetId: item!.mediaAssetId! })) } }, include: purchaseInclude });
    await tx.portfolioGalleryAccess.updateMany({
      where: { siteId: settings.siteId, galleryId: gallery.id, clientId: client.id, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      data: { expiresAt: downloadExpiresAt(created) }
    });
    return created;
  }, { timeout: 15000 });
  const status = releaseStatus(purchase);
  if (status === "RELEASED") {
    const released = await getReleasedProofBundle(input.token, settings.siteId);
    return { purchaseId: purchase.id, checkoutUrl: null, status: released ? "RELEASED" : "BLOCKED" };
  }
  if (status === "REFUNDED" || status === "EXPIRED" || !purchase.orderId) return { purchaseId: purchase.id, checkoutUrl: null, status };
  try {
    return await recoverGalleryCheckout({ purchaseId: purchase.id, siteId: settings.siteId });
  } catch (error) {
    if (error instanceof GalleryCheckoutRecoveryError) throw new ProofSelectionError(error.message, error.status);
    throw error;
  }
}
