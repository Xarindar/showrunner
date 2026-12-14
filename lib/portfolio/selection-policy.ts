import { sessionPackageSnapshotSchema } from "../scheduling/session-offering";

export const defaultGalleryDownloadPriceCents = 1500;

export function supportsPhotoCurrency(currency: string) {
  try {
    return Intl.supportedValuesOf("currency").includes(currency) && new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits === 2;
  } catch { return false; }
}

export function hasPhotoSelectionTerms(gallery: {
  proofingEnabled?: boolean; selectionAllowance?: number | null; extraPhotoPriceCents?: number | null;
  selectionCurrency?: string | null; packageProductId?: string | null; extraPhotoAddOnId?: string | null;
}) {
  return Boolean(gallery.proofingEnabled && Number.isSafeInteger(gallery.selectionAllowance) && gallery.selectionAllowance! >= 0 &&
    Number.isSafeInteger(gallery.extraPhotoPriceCents) && gallery.extraPhotoPriceCents! >= 0 &&
    gallery.selectionCurrency && supportsPhotoCurrency(gallery.selectionCurrency) && (gallery.packageProductId || gallery.extraPhotoAddOnId));
}

/** Shared pure policy. All prices are integer minor units, never client supplied. */
export function selectionQuote(count: number, allowance: number, extraPriceCents: number, currency: string) {
  if (![count, allowance, extraPriceCents].every(Number.isSafeInteger) || count < 1 || count > 2000 || allowance < 0 || extraPriceCents < 0 || (!/^[A-Z]{3}$/.test(currency) || !supportsPhotoCurrency(currency))) {
    throw new Error("Configure a valid package allowance, extra-photo price, and supported two-decimal currency.");
  }
  const extraCount = Math.max(0, count - allowance);
  const totalCents = extraCount * extraPriceCents;
  if (!Number.isSafeInteger(totalCents) || totalCents > 2147483647) throw new Error("Selection total exceeds the supported amount.");
  return { extraCount, totalCents };
}

export function sameSelection(a: string[], b: string[]) {
  return a.length === b.length && new Set(a).size === a.length && new Set(b).size === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]);
}

export function bookingPhotosPaid(booking: {
  status: string;
  billingDocument?: {
    status: string; totalCents: number; currency: string;
    payments: Array<{ status: string; amountCents: number; currency: string; refundedCents: number; disputedAt: Date | null }>;
  } | null;
}) {
  if (!["CONFIRMED", "COMPLETED"].includes(booking.status)) return false;
  const invoice = booking.billingDocument;
  if (!invoice) return true; // Free and staff-recorded bookings have no online invoice.
  return invoice.status === "PAID" && invoice.payments
    .filter(payment => payment.status === "PAID" && payment.currency === invoice.currency && !payment.disputedAt)
    .reduce((paid, payment) => paid + payment.amountCents - payment.refundedCents, 0) >= invoice.totalCents;
}

type PaymentEvidence = { provider: string; status: string; amountCents: number; currency: string; refundedCents: number; providerVerifiedAt: Date | null; providerVerifiedLive?: boolean | null; confirmedRefundAt?: Date | null; disputedAt?: Date | null; externalPaymentId: string | null };
export function purchaseReleaseStatus(input: {
  totalCents: number; currency: string; order: null | { status: string; totalCents: number; currency: string; payments: PaymentEvidence[] };
}): "RELEASED" | "PENDING" | "FAILED" | "REFUNDED" | "BLOCKED" {
  if (input.totalCents === 0) return input.order ? "BLOCKED" : "RELEASED";
  const order = input.order;
  if (!order || order.totalCents !== input.totalCents || order.currency !== input.currency) return "BLOCKED";
  if (order.status === "REFUNDED" || order.payments.some(p => p.status === "REFUNDED")) return "REFUNDED";
  // Existing commerce reserves refundedCents before provider confirmation. Hold delivery,
  // but only verified refund handlers permanently revoke the purchase.
  if (order.payments.some(p => p.refundedCents > 0 || p.confirmedRefundAt || p.disputedAt)) return "BLOCKED";
  if (order.status === "CANCELED") return "BLOCKED";
  const verified = order.payments.some(p => ["STRIPE", "SQUARE", "PAYPAL"].includes(p.provider) && p.status === "PAID" && p.providerVerifiedAt !== null && p.providerVerifiedLive === true && Boolean(p.externalPaymentId) && p.amountCents === input.totalCents && p.currency === input.currency);
  if (verified && ["PAID", "FULFILLED"].includes(order.status)) return "RELEASED";
  // Payment attempts are ordered newest first; an earlier failure does not cancel a fresh attempt.
  if (order.payments[0]?.status === "FAILED") return "FAILED";
  return ["PAID", "FULFILLED"].includes(order.status) ? "BLOCKED" : "PENDING";
}

/** A late verified payment may settle its own canceled gallery order, never arbitrary canceled orders. */
export function canSettleCanceledGalleryOrder(input: {
  isGallery: boolean; providerConfirmed: boolean; targetStatus: string;
  order: { status: string; totalCents: number; currency: string; payments: PaymentEvidence[] };
}) {
  return input.isGallery && input.providerConfirmed && input.targetStatus === "PAID" && input.order.status === "CANCELED" && input.order.totalCents > 0 &&
    purchaseReleaseStatus({ totalCents: input.order.totalCents, currency: input.order.currency, order: { ...input.order, status: "PAID" } }) === "RELEASED";
}

type SessionGallery = {
  siteId?: string; clientId?: string | null; bookingId?: string | null; proofingEnabled?: boolean;
  packageProductId?: string | null; purchasedOrderId?: string | null; extraPhotoAddOnId?: string | null; downloadEnabled?: boolean;
  selectionAllowance?: number | null; extraPhotoPriceCents?: number | null; selectionCurrency?: string | null;
  booking?: { siteId: string; clientId: string | null; status: string; packageSnapshot?: unknown } | null;
  purchase?: { extraPhotoAddOnId?: string | null } | null;
};

function isSessionGallery(gallery: SessionGallery) {
  return Boolean(gallery.bookingId && gallery.booking && gallery.booking.siteId === gallery.siteId &&
    gallery.clientId && gallery.booking.clientId === gallery.clientId && gallery.booking.status !== "CANCELED" &&
    !gallery.packageProductId && !gallery.purchasedOrderId && gallery.downloadEnabled);
}

export function gallerySessionDownloadTerms(gallery: SessionGallery) {
  if (!isSessionGallery(gallery) || gallery.purchase?.extraPhotoAddOnId) return null;
  const booked = sessionPackageSnapshotSchema.safeParse(gallery.booking?.packageSnapshot).data?.deliverables?.finalPhotos;
  if (booked === null && !gallery.proofingEnabled && !gallery.extraPhotoAddOnId) return null;
  const allowance = booked === null ? gallery.selectionAllowance ?? 0 : Math.min(gallery.selectionAllowance ?? Infinity, booked ?? 0);
  return { allowance };
}

export function studioGalleryDownloadTerms(gallery: SessionGallery, extraPriceCents = defaultGalleryDownloadPriceCents) {
  const sessionTerms = gallerySessionDownloadTerms(gallery);
  const orderAllowance = gallery.proofingEnabled && gallery.packageProductId && gallery.purchasedOrderId &&
    gallery.extraPhotoPriceCents === null && gallery.selectionCurrency === null ? gallery.selectionAllowance : null;
  const allowance = sessionTerms?.allowance ?? orderAllowance;
  return typeof allowance === "number" && Number.isSafeInteger(allowance) && allowance >= 0 ? { allowance, extraPriceCents, currency: "USD" } : null;
}

/** Only a booked package explicitly promising all photos can bypass client selection. */
export function hasAllPhotosDelivery(gallery: SessionGallery) {
  return Boolean(isSessionGallery(gallery) && !gallery.proofingEnabled && !gallery.extraPhotoAddOnId &&
    sessionPackageSnapshotSchema.safeParse(gallery.booking?.packageSnapshot).data?.deliverables?.finalPhotos === null);
}
