import "server-only";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { createPaymentCheckoutSessionForOrder } from "@/lib/payments/checkout";
import { z } from "zod";
import { livePrintsEnabled, whccRequest } from "./provider";
import { assignedOffer, configureProduct, selectionsSchema } from "./configure";
import { labImageUrl } from "./source";
import { retailCents } from "./pricing";
import { printFinishLabel } from "@/clients/print-preview/catalog";


const line = z.string().trim().min(1).max(100);
export const shippingForm = z.object({ name: line, email: z.string().email().max(254), addr1: line, addr2: z.string().trim().max(100), city: line, state: line, zip: line, country: z.string().regex(/^[A-Z]{2}$/) });
function money(value: { value: string; code: string }) {
  if (value?.code !== "USD" || !/^\d+(\.\d{1,2})?$/.test(String(value.value))) throw new Error("Invalid WHCC price.");
  const cents = Math.round(Number(value.value) * 100);
  if (!Number.isSafeInteger(cents) || cents > 2147483647) throw new Error("Invalid WHCC price.");
  return cents;
}
export async function resolvePrintOffer(siteId: string, artworkId: string, optionId: string) {
  if (optionId.length > 8192) return null;
  const [id, encoded, extra] = optionId.split(".");
  if (extra !== undefined) return null;
  const item = await assignedOffer(siteId, artworkId, id);
  if (!item) return null;
  if (!item.offer.dynamic) return encoded === undefined ? item : null;
  if (!encoded) return null;
  try {
    const selections = selectionsSchema.parse(JSON.parse(Buffer.from(encoded, "base64url").toString()));
    const result = await configureProduct(siteId, item.offer, item.markupBps, selections);
    if (!result.ready) return null;
    return { ...item, offer: { ...item.offer, selections, size: result.size, finish: result.finish } };
  } catch { return null; }
}
export async function quoteArtwork(artworkId: string, optionId: string, address: z.infer<typeof shippingForm>) {
  const settings = await getSiteSettings(), siteId = settings.siteId;
  const item = await resolvePrintOffer(siteId, artworkId, optionId);
  if (!item) throw new Error("This option is unavailable.");
  const { offer, art } = item;
  const built = await whccRequest(siteId, "commerce/configured-products", { configuredProducts: [{ productId: offer.ref, selections: offer.selections, images: [{ url: labImageUrl(siteId, art.id) }] }] });
  const id = z.string().min(1).parse(built.items?.[0]?.configuredProductId);
  let status = built.items[0].status;
  for (let i = 0; i < 4 && status === "processing"; i++) {
    await new Promise(resolve => setTimeout(resolve, (i + 1) * 5000));
    const response = await whccRequest(siteId, "commerce/configured-products?ids=" + encodeURIComponent(id));
    status = response.items?.find((r: { configuredProductId: string }) => r.configuredProductId === id)?.status;
  }
  if (status !== "ready") throw new Error("WHCC could not prepare a printable item.");
  const { email, ...shipTo } = address;
  const submissionBody = { items: [{ configuredProductId: id, quantity: 1 }], shipping: { type: "dropship", priority: "dropship_lowest_cost", address: shipTo } };
  const calculated = await whccRequest(siteId, "commerce/submissions/calculate", submissionBody);
  if (!calculated.validation?.isValidForSubmit || !calculated.accountId || calculated.items?.length !== 1 || calculated.items[0].configuredProductId !== id) throw new Error("WHCC could not validate this order.");
  const subtotalCents = retailCents({ fixedCents: offer.fixedCents, costCents: money(calculated.items[0].unitPrice) }, item.markupBps);
  if (!subtotalCents) throw new Error("Studio pricing is unavailable.");
  const shippingCents = money(calculated.totalPrice.subtotals.shipping);
  const taxCents = settings.commerceTaxEnabled ? Math.round((subtotalCents + (settings.commerceTaxAppliesToShipping ? shippingCents : 0)) * settings.commerceTaxRateBps / 10000) : 0;
  const quote = await prisma.printCheckout.create({ data: { siteId, artworkId, offerId: optionId, accountId: calculated.accountId, environment: (await livePrintsEnabled(siteId)) ? "live" : "test", submissionBody, email, customerName: address.name, itemName: [art.title, offer.name, offer.size, printFinishLabel(offer.finish)].join(" · "), subtotalCents, shippingCents, taxCents, expiresAt: new Date(Date.now() + 15 * 60000) } });
  const preview = calculated.items[0].previewUrl || calculated.items[0].previews?.[0]?.scale_1024;
  return { ...quote, previewUrl: typeof preview === "string" && preview.startsWith("https://") ? preview : undefined };

}
export async function payPrintQuote(id: string) {
  const { siteId } = await getSiteSettings();
  if (!(await livePrintsEnabled(siteId))) throw new Error("Live print checkout is unavailable.");
  const provider = await resolvePaymentProviderForSite(siteId, undefined, true);
  const quote = await prisma.printCheckout.findFirstOrThrow({ where: { siteId, id, environment: "live", expiresAt: { gt: new Date() } } });
  if (!await resolvePrintOffer(siteId, quote.artworkId, quote.offerId)) throw new Error("Offer unavailable.");
  const orderId = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PrintCheckout" WHERE id = ${id} FOR UPDATE`;
    const locked = await tx.printCheckout.findUniqueOrThrow({ where: { id } });
    if (locked.orderId) return locked.orderId;
    const product = await tx.product.upsert({ where: { siteId_slug: { siteId, slug: "whcc-print-" + quote.offerId.split(".")[0] } }, create: { siteId, slug: "whcc-print-" + quote.offerId.split(".")[0], name: quote.itemName, requiresShipping: true, vendor: "WHCC" }, update: {} });
    const order = await tx.order.create({ data: { siteId, orderNumber: "PR-" + id, customerName: quote.customerName, customerEmail: quote.email, subtotalCents: quote.subtotalCents, shippingCents: quote.shippingCents, taxCents: quote.taxCents, totalCents: quote.subtotalCents + quote.shippingCents + quote.taxCents, printLabName: "WHCC", payments: { create: { provider, amountCents: quote.subtotalCents + quote.shippingCents + quote.taxCents, currency: "USD" } }, items: { create: { productId: product.id, name: quote.itemName, quantity: 1, unitPriceCents: quote.subtotalCents, lineTotalCents: quote.subtotalCents } } } });
    await tx.printCheckout.update({ where: { id }, data: { orderId: order.id } });
    return order.id;
  });
  const order = await prisma.order.findFirstOrThrow({ where: { id: orderId, siteId, status: "PENDING", payments: { some: { provider, status: "PENDING" } } } });
  const url = order.checkoutUrl || (await createPaymentCheckoutSessionForOrder({ orderId, siteId, provider })).checkoutUrl;
  if (!url?.startsWith("https://")) throw new Error("Payment checkout unavailable.");
  return url;
}
export async function fulfillPaidPrint(siteId: string, orderId: string) {
  const quote = await prisma.printCheckout.findFirst({ where: { siteId, orderId, submissionId: null, environment: "live" } });
  if (!quote || !(await livePrintsEnabled(siteId))) return;
  const paid = await prisma.order.findFirst({ where: { siteId, id: orderId, status: "PAID", payments: { some: { status: "PAID", providerVerifiedAt: { not: null }, amountCents: quote.subtotalCents + quote.shippingCents + quote.taxCents, currency: "USD" } } } });
  if (!paid) return;
  const result = await whccRequest(siteId, "commerce/submissions", quote.submissionBody, orderId);
  const submissionId = z.string().min(1).parse(result.id);
  if (result.accountId !== quote.accountId) throw new Error("WHCC account mismatch.");
  await prisma.$transaction([prisma.printCheckout.update({ where: { id: quote.id }, data: { submissionId } }), prisma.order.update({ where: { id: orderId }, data: { printLabReference: submissionId, printLabHandoffAt: new Date() } })]);
}
