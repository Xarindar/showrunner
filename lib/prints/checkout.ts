import "server-only";
import { randomUUID } from "node:crypto";
import { hasPrintCheckoutGrant } from "./checkout-grant";
import { getPayPalCredentialsForSite } from "@/lib/payments/credentials";
import { recoverGalleryCheckout } from "@/lib/portfolio/checkout-recovery";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { resolvePaymentProviderForSite } from "@/lib/payments/registry";
import { createPaymentCheckoutSessionForOrder } from "@/lib/payments/checkout";
import { z } from "zod";
import { livePrintsEnabled, whccRequest } from "./provider";
import { cardInputMessage, containsLikelyCardNumber } from "@/lib/payments/card-input";
import { assignedOffer, configureProduct, selectionsSchema } from "./configure";
import { labImageUrl, localPrintImageUrl } from "./source";
import { configuredPrintPrice } from "./pricing";
import { printFinishLabel } from "@/clients/print-preview/catalog";
import { editorFingerprint, finishedPrintCart, orderedPrints, parsePrintCart, readEditedItem } from "./editor";
import { Prisma, type PrintCheckout } from "@prisma/client";


const line = z.string().trim().min(1).max(100);
export const shippingForm = z.object({ name: line, email: z.string().email().max(254), phone: z.string().trim().max(40).optional(), addr1: line, addr2: z.string().trim().max(100), city: line, state: line, zip: line, country: z.string().regex(/^[A-Z]{2}$/) })
  .superRefine((address, context) => {
    for (const [field, value] of Object.entries(address)) {
      if (containsLikelyCardNumber(value, field)) context.addIssue({ code: "custom", path: [field], message: cardInputMessage });
    }
  });

// Older saved quotes still need this check before their addresses leave the application.
const safeSubmission = z.object({
  shipping: z.object({ address: z.record(z.string(), z.string()) }),
}).refine(({ shipping }) => !Object.entries(shipping.address).some(([field, value]) => containsLikelyCardNumber(value, field)));

function checkSavedShipping(quote: PrintCheckout) {
  if (!safeSubmission.safeParse(quote.submissionBody).success) {
    throw new Error("The saved shipping address cannot be used. Contact the studio for help with this order.");
  }
}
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
    return { ...item, configuredCents: result.priceCents, offer: { ...item.offer, selections, size: result.size, finish: result.finish } };
  } catch { return null; }
}
export function editedPrintLines(optionId: string) {
  if (optionId.startsWith("cart.")) return parsePrintCart(optionId.slice(5));
  if (optionId.startsWith("editor.")) return parsePrintCart(optionId.slice(7));
  return null;
}

const editorLine = z.object({
  offerId: z.string().uuid(), name: z.string().min(1), cents: z.number().int().positive(),
  quantity: z.number().int().positive().default(1),
});

async function buildDirectPrint(siteId: string, item: NonNullable<Awaited<ReturnType<typeof resolvePrintOffer>>>) {
  const { art, offer } = item;
  const url = localPrintImageUrl(art.mediaAssetId) || labImageUrl(siteId, art.id);
  const built = await whccRequest(siteId, "commerce/configured-products", {
    configuredProducts: [{ productId: offer.ref, selections: offer.selections, images: [{ url }] }],
  });
  const id = z.string().min(1).parse(built.items?.[0]?.configuredProductId);
  let status = built.items[0].status;
  for (let i = 0; i < 4 && status === "processing"; i++) {
    await new Promise(resolve => setTimeout(resolve, (i + 1) * 5000));
    const response = await whccRequest(siteId, "commerce/configured-products?ids=" + encodeURIComponent(id));
    status = response.items?.find((r: { configuredProductId: string }) => r.configuredProductId === id)?.status;
  }
  if (status !== "ready") throw new Error("WHCC could not prepare a printable item.");
  return id;
}

async function lockFinishedPrints(tx: Prisma.TransactionClient, siteId: string, edited: NonNullable<Awaited<ReturnType<typeof finishedPrintCart>>>) {
  const sessions = await tx.$queryRaw<Array<{ id: string; completedAt: Date | null }>>`SELECT id, "completedAt" FROM "PrintEditorSession"
    WHERE "siteId" = ${siteId} AND id IN (${Prisma.join(edited.map(({ session }) => session.id))}) AND "expiresAt" > timezone('UTC', now())
    ORDER BY id FOR UPDATE`;
  const revisions = new Map(sessions.map(row => [row.id, row.completedAt?.getTime()]));
  if (edited.some(({ session }) => !session.completedAt || revisions.get(session.id) !== session.completedAt.getTime())) {
    throw new Error("The print changed. Request a new quote.");
  }
}

export async function quoteArtwork(artworkId: string, optionId: string, address: z.infer<typeof shippingForm>) {
  const settings = await getSiteSettings(), siteId = settings.siteId;
  const designs = editedPrintLines(optionId);
  const edited = designs ? await finishedPrintCart(siteId, designs, artworkId) : null;
  const direct = designs ? null : await resolvePrintOffer(siteId, artworkId, optionId);
  if (!edited && !direct) throw new Error("This print is unavailable.");
  const ids = edited ? edited.map(item => item.session.providerItemId) : [await buildDirectPrint(siteId, direct!)];
  if (new Set(ids).size !== ids.length) throw new Error("The cart contains a duplicate print.");
  const environment = edited?.[0].session.environment || ((await livePrintsEnabled(siteId)) ? "live" : "test");
  const destination = environment === "live" ? address : {
    name: "Print Preview", email: "preview@example.invalid", phone: undefined,
    addr1: "1600 Pennsylvania Avenue NW", city: "Washington", state: "DC", zip: "20500", country: "US",
  };
  const { email, phone, ...shipTo } = destination;
  const submissionBody = { items: ids.map((configuredProductId, index) => ({ configuredProductId, quantity: edited?.[index].quantity ?? 1 })),
    shipping: { type: "dropship", priority: "dropship_lowest_cost", address: { ...shipTo, ...(phone ? { phone } : {}) } } };
  const calculated = await whccRequest(siteId, "commerce/submissions/calculate", submissionBody);
  if (!calculated.validation?.isValidForSubmit || !calculated.accountId || calculated.items?.length !== ids.length) {
    throw new Error("WHCC could not validate this order.");
  }
  const items = ids.map(id => {
    const row = calculated.items.find((item: { configuredProductId: string }) => item.configuredProductId === id);
    if (!row) throw new Error("A quoted print could not be found.");
    return row;
  });
  const editedItems = edited?.map((item, index) => readEditedItem(items[index], ids[index], item.session.providerProductId, item.quantity));
  const terms = edited || [{ ...direct!, quantity: 1 }];
  const lines = terms.map(({ offer, art, markupBps, quantity }, index) => {
    const { priceCents: cents } = configuredPrintPrice(offer, money(items[index].unitPrice), markupBps);
    if (!cents) throw new Error("Studio pricing is unavailable.");
    const name = editedItems
      ? [edited?.[index].clientPhoto ? "" : art.title, editedItems[index].primaryDisplayName || offer.name].filter(Boolean).join(" · ")
      : [art.title, offer.name, offer.size, printFinishLabel(offer.finish)].join(" · ");
    return { offerId: offer.id, name, cents, quantity };
  });
  const downloads = edited?.[0].downloads;
  const printCents = lines.reduce((total, line) => total + line.cents * line.quantity, 0);
  const subtotalCents = printCents + (downloads?.cents ?? 0);
  const shippingCents = money(calculated.totalPrice.subtotals.shipping);
  const taxCents = settings.commerceTaxEnabled ? Math.round((printCents + (settings.commerceTaxAppliesToShipping ? shippingCents : 0)) * settings.commerceTaxRateBps / 10000) : 0;
  if (subtotalCents + shippingCents + taxCents > 2147483647) throw new Error("The order total exceeds the supported amount.");
  const data = {
    siteId, artworkId, offerId: optionId, accountId: calculated.accountId,
    environment,
    submissionBody, email, customerName: destination.name, itemName: lines.length === 1 ? lines[0].name : "Print order",
    editorFingerprint: editedItems ? JSON.stringify(editedItems.map(editorFingerprint)) : null,
    ...(editedItems ? { editorLines: lines } : {}),
    subtotalCents, shippingCents, taxCents, expiresAt: new Date(Date.now() + 15 * 60000),
  };
  const quote = edited ? await prisma.$transaction(async tx => {
    await lockFinishedPrints(tx, siteId, edited);
    // Reuse the immutable reservation on a reload with the same materialized cart and address.
    const previous = environment === "live" && await tx.printCheckout.findFirst({
      where: {
        siteId, artworkId, offerId: optionId, accountId: data.accountId, environment: "live", orderId: { not: null },
        email: data.email, editorFingerprint: data.editorFingerprint, subtotalCents, shippingCents, taxCents,
        submissionBody: { equals: submissionBody },
      },
      orderBy: { createdAt: "desc" },
    });
    return previous || tx.printCheckout.create({ data });
  }) : await prisma.printCheckout.create({ data });
  const preview = items[0].previewUrl || items[0].previews?.[0]?.scale_1024;
  return { ...quote, linePrices: lines.map(line => line.cents), downloadCents: downloads?.cents ?? 0, previewUrl: typeof preview === "string" && preview.startsWith("https://") && items.length === 1 ? preview : undefined };
}

async function verifyEditedQuote(quote: PrintCheckout) {
  checkSavedShipping(quote);
  if (!quote.editorFingerprint) return;
  const body = z.object({ items: z.array(z.object({ configuredProductId: z.string(), quantity: z.number().int().positive().default(1) })).min(1) }).parse(quote.submissionBody);
  const calculated = await whccRequest(quote.siteId, "commerce/submissions/calculate", quote.submissionBody);
  if (!calculated.validation?.isValidForSubmit || calculated.accountId !== quote.accountId || calculated.items?.length !== body.items.length) {
    throw new Error("The print or shipping quote changed. Request a new quote.");
  }
  const fingerprints = body.items.map(({ configuredProductId, quantity }) => editorFingerprint(readEditedItem(
    calculated.items.find((item: { configuredProductId: string }) => item.configuredProductId === configuredProductId), configuredProductId, undefined, quantity,
  )));
  const fingerprint = quote.editorLines ? JSON.stringify(fingerprints) : fingerprints[0];
  if (fingerprint !== quote.editorFingerprint || money(calculated.totalPrice.subtotals.shipping) !== quote.shippingCents) {
    throw new Error("The print or shipping quote changed. Request a new quote.");
  }
}

export async function printCardClientId(siteId: string) {
  if (await resolvePaymentProviderForSite(siteId, undefined, true) !== "PAYPAL") return;
  const credentials = await getPayPalCredentialsForSite(siteId);
  if (!credentials?.clientId || credentials.environment !== "live") throw new Error("Card payment unavailable.");
  return credentials.clientId;
}

async function reservePrintPayment(id: string, card: boolean) {
  const { siteId } = await getSiteSettings();
  if (!(await livePrintsEnabled(siteId))) throw new Error("Live print checkout is unavailable.");
  const provider = await resolvePaymentProviderForSite(siteId, undefined, true);
  if (card !== (provider === "PAYPAL")) throw new Error("The payment method changed. Review your order again.");
  const quote = await prisma.printCheckout.findFirstOrThrow({ where: {
    siteId, id, environment: "live",
    OR: [{ expiresAt: { gt: new Date() } }, ...(card ? [{ orderId: { not: null } }] : [])],
  } });
  if (card && quote.orderId) return { siteId, orderId: quote.orderId, provider };
  const designs = editedPrintLines(quote.offerId);
  const edited = designs ? await finishedPrintCart(siteId, designs, quote.artworkId) : null;
  if (designs ? !edited : !await resolvePrintOffer(siteId, quote.artworkId, quote.offerId)) throw new Error("Offer unavailable.");
  const lines = quote.editorLines ? z.array(editorLine).min(1).parse(quote.editorLines)
    : [{ offerId: edited?.[0].offer.id || quote.offerId.split(".")[0], name: quote.itemName, cents: quote.subtotalCents, quantity: 1 }];
  const gallery = edited?.[0];
  const digitalCents = quote.subtotalCents - lines.reduce((sum, line) => sum + line.cents * line.quantity, 0);
  if (digitalCents !== (gallery?.downloads?.cents ?? 0)) throw new Error("Your gallery changed. Refresh your cart.");
  await verifyEditedQuote(quote);
  const cardAttempt = card ? { clientId: await printCardClientId(siteId), paypalPrintCardStartedAt: new Date().toISOString() } : {};
  const orderId = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PrintCheckout" WHERE id = ${id} FOR UPDATE`;
    const locked = await tx.printCheckout.findUniqueOrThrow({ where: { id } });
    if (locked.orderId) return locked.orderId;
    if (locked.expiresAt <= new Date()) throw new Error("The quote expired.");
    if (edited) {
      await lockFinishedPrints(tx, siteId, edited);
      if ((card || edited[0].accessId) && (await orderedPrints(tx, siteId, edited.map(({ session }) => session.id))).size) {
        throw new Error("Payment has already started for this print.");
      }
      if (edited.some(({ session }) => session.completedAt! > locked.createdAt)) {
        throw new Error("The print changed. Request a new quote.");
      }
    }
    const productIds = new Map<string, string>();
    for (const line of [...lines].sort((a, b) => a.offerId.localeCompare(b.offerId))) {
      if (productIds.has(line.offerId)) continue;
      const slug = "whcc-print-" + line.offerId;
      const product = await tx.product.upsert({ where: { siteId_slug: { siteId, slug } },
        create: { siteId, slug, name: line.name, requiresShipping: true, vendor: "WHCC" }, update: {} });
      productIds.set(line.offerId, product.id);
    }
    const totalCents = quote.subtotalCents + quote.shippingCents + quote.taxCents;
    const printItems = lines.map(line => ({
      productId: productIds.get(line.offerId)!, name: line.name, quantity: line.quantity, unitPriceCents: line.cents, lineTotalCents: line.cents * line.quantity,
    }));
    if (digitalCents && gallery?.purchaseId) {
      // Use the same lock order as gallery checkout recovery. Never mutate a hosted payment.
      await tx.$queryRaw`SELECT id FROM "PortfolioSelectionPurchase" WHERE id = ${gallery.purchaseId} AND "siteId" = ${siteId} FOR UPDATE`;
      const purchase = await tx.portfolioSelectionPurchase.findFirstOrThrow({ where: {
        id: gallery.purchaseId, siteId, checkoutStartedAt: null, revokedAt: null, totalCents: digitalCents, currency: "USD",
      } });
      const existing = purchase.orderId;
      if (!existing) throw new Error("Missing gallery order.");
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${existing} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE "orderId" = ${existing} FOR UPDATE`;
      const pending = await tx.order.findFirstOrThrow({ where: { siteId, id: existing, status: "PENDING", clientId: purchase.clientId,
        checkoutUrl: null, printLabName: "", totalCents: digitalCents, currency: "USD" }, include: { payments: true } });
      const payment = pending.payments[0];
      if (pending.payments.length !== 1 || payment.status !== "PENDING" || payment.externalCheckoutSession || payment.externalPaymentId ||
          payment.provider !== provider || payment.amountCents !== digitalCents || JSON.stringify(payment.rawSummary) !== "{}" || payment.providerVerifiedAt ||
          payment.refundedCents || payment.disputedAt || payment.confirmedRefundAt) throw new Error("Payment already started.");
      await tx.payment.update({ where: { id: payment.id }, data: { amountCents: totalCents, ...(card && { rawSummary: cardAttempt }) } });
      await tx.order.update({ where: { id: existing }, data: {
        subtotalCents: quote.subtotalCents, shippingCents: quote.shippingCents, taxCents: quote.taxCents, totalCents, printLabName: "WHCC",
        items: { create: printItems },
      } });
      await tx.portfolioSelectionPurchase.update({ where: { id: purchase.id }, data: { totalCents, ...(card && { checkoutStartedAt: new Date() }) } });
      await tx.printCheckout.update({ where: { id }, data: { orderId: existing } });
      return existing;
    }
    const order = await tx.order.create({ data: {
      siteId, orderNumber: (gallery?.accessId ? "PR-GALLERY-" : "PR-") + randomUUID(), customerName: quote.customerName, customerEmail: quote.email,
      subtotalCents: quote.subtotalCents, shippingCents: quote.shippingCents, taxCents: quote.taxCents, totalCents, printLabName: "WHCC",
      payments: { create: { provider, amountCents: totalCents, currency: "USD", ...(card && { rawSummary: cardAttempt }) } },
      items: { create: printItems },
    } });
    await tx.printCheckout.update({ where: { id }, data: { orderId: order.id } });
    return order.id;
  });
  return { siteId, orderId, provider, purchaseId: digitalCents ? gallery?.purchaseId : undefined };
}

export async function startPrintCardOrder(id: string) {
  const { createPayPalPrintCardOrder } = await import("@/lib/commerce/paypal");
  const { siteId, orderId } = await reservePrintPayment(id, true);
  return createPayPalPrintCardOrder(siteId, orderId);
}

export async function confirmPrintCardOrder(id: string) {
  const { confirmPayPalPrintCardOrder } = await import("@/lib/commerce/paypal");
  const { siteId } = await getSiteSettings();
  const quote = await prisma.printCheckout.findFirstOrThrow({ where: { id, siteId, environment: "live", orderId: { not: null } } });
  return confirmPayPalPrintCardOrder(siteId, quote.orderId!);
}

export async function payPrintQuote(id: string) {
  const { siteId, orderId, provider, purchaseId } = await reservePrintPayment(id, false);
  if (purchaseId) {
    const { checkoutUrl } = await recoverGalleryCheckout({ siteId, purchaseId });
    if (!checkoutUrl?.startsWith("https://")) throw new Error("Resume payment from your gallery.");
    return checkoutUrl;
  }
  const order = await prisma.order.findFirstOrThrow({ where: { id: orderId, siteId, status: "PENDING", payments: { some: { provider, status: "PENDING" } } } });
  const url = order.checkoutUrl || (await createPaymentCheckoutSessionForOrder({ orderId, siteId, provider, requireLive: true })).checkoutUrl;
  if (!url?.startsWith("https://")) throw new Error("Payment checkout unavailable.");
  return url;
}
export async function purgeExpiredPrintQuotes(now = new Date()) {
  const expired = await prisma.printCheckout.findMany({
    where: { orderId: null, expiresAt: { lte: now } }, select: { id: true }, orderBy: { expiresAt: "asc" }, take: 500,
  });
  if (expired.length) await prisma.printCheckout.deleteMany({
    where: { id: { in: expired.map(quote => quote.id) }, orderId: null, expiresAt: { lte: now } },
  });
}

export async function fulfillPaidPrint(siteId: string, orderId: string) {
  if (!await livePrintsEnabled(siteId)) return;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} AND "siteId" = ${siteId} FOR UPDATE`;
    const quote = await tx.printCheckout.findFirst({ where: { siteId, orderId, submissionId: null, environment: "live" } });
    if (!quote) return;
    const paid = await tx.order.findFirst({ where: { siteId, id: orderId, status: "PAID", payments: {
      some: { status: "PAID", providerVerifiedAt: { not: null }, providerVerifiedLive: true,
        refundedCents: 0, confirmedRefundAt: null, disputedAt: null,
        amountCents: quote.subtotalCents + quote.shippingCents + quote.taxCents, currency: "USD" },
      none: { OR: [{ refundedCents: { gt: 0 } }, { confirmedRefundAt: { not: null } }, { disputedAt: { not: null } }] },
    } } });
    if (!paid) return;
    await verifyEditedQuote(quote);
    const result = await whccRequest(siteId, "commerce/submissions", quote.submissionBody, orderId);
    const submissionId = z.string().min(1).parse(result.id);
    if (result.accountId !== quote.accountId) throw new Error("WHCC account mismatch.");
    await tx.printCheckout.update({ where: { id: quote.id }, data: { submissionId } });
    await tx.order.update({ where: { id: orderId }, data: { printLabReference: submissionId, printLabHandoffAt: new Date() } });
  }, { timeout: 40_000 });
}

export async function resumePrintCard(siteId: string, artworkId: string, id: string) {
  if (!await hasPrintCheckoutGrant(siteId, id)) return null;
  const q = await prisma.printCheckout.findFirst({
    where: { siteId, artworkId, id, environment: "live", orderId: { not: null } },
    select: { orderId: true, editorLines: true, itemName: true, subtotalCents: true, shippingCents: true, taxCents: true },
  });
  if (!q?.orderId) return null;
  const clientId = await printCardClientId(siteId).catch(() => undefined);
  if (!clientId) return null;
  const payment = await prisma.payment.findFirst({ where: {
    orderId: q.orderId, order: { siteId, printLabName: "WHCC" },
    provider: "PAYPAL", refundedCents: 0, confirmedRefundAt: null, disputedAt: null,
    OR: [{ status: "PENDING" }, { status: "PAID", providerVerifiedLive: true }],
    rawSummary: { path: ["clientId"], equals: clientId },
  }, select: { status: true } });
  if (!payment) return null;
  const lines = q.editorLines ? z.array(editorLine).parse(q.editorLines) : [{ name: q.itemName, cents: q.subtotalCents, quantity: 1 }];
  return { lines, paid: payment.status === "PAID",
    quote: { id, live: true, clientId, subtotal: q.subtotalCents, shipping: q.shippingCents, tax: q.taxCents,
      downloadCents: q.subtotalCents - lines.reduce((sum, line) => sum + line.quantity * line.cents, 0) } };
}
