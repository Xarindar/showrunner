import "server-only";
import { prisma } from "@/lib/prisma";
import { settleBillingPayment } from "@/lib/billing/payments";
import { localBookingTestEnabled } from "./local-test-mode";

export async function completeLocalTestCheckout(token: string) {
  if (!localBookingTestEnabled("site") || !/^bdoc_[A-Za-z0-9_-]{32}$/.test(token)) throw new Error("Local checkout is unavailable.");
  const document = await prisma.billingDocument.findUnique({
    where: { siteId_publicAccessToken: { siteId: "site", publicAccessToken: token } }, include: { booking: true }
  });
  if (!document?.booking?.serviceId.startsWith("jazzr-local-service-") || document.bookingApprovalRequired) throw new Error("Choose a local test booking.");
  if (document.status === "PAID" && document.booking.status === "CONFIRMED") return;
  if (document.status !== "SENT" || document.booking.status !== "PENDING" || document.booking.startsAt <= new Date() || (document.dueAt && document.dueAt <= new Date())) throw new Error("This local test checkout has expired.");
  const id = `local-test-${document.id}`;
  await prisma.billingPayment.upsert({ where: { id }, update: {}, create: {
    id, billingDocumentId: document.id, provider: "STRIPE", amountCents: document.totalCents,
    currency: document.currency, externalPaymentId: id, rawSummary: { localTest: true, realCharge: false }
  } });
  await settleBillingPayment({ billingPaymentId: id, siteId: document.siteId, capturedAt: new Date(), externalPaymentId: id, rawSummary: { localTest: true, realCharge: false } });
}
