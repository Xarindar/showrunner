
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { liveWhccClient } from "./provider";
import { studioPrintQuantity, studioPrintSummary, type StudioPrintAddress } from "./studio-print-details";

export type StudioWhccClient = NonNullable<Awaited<ReturnType<typeof liveWhccClient>>>;
export type StudioPrintScope = { siteId: string; mediaAssetId: string; requestedById: string };
export class StudioPrintError extends Error {}

const cents = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).transform(value => Math.round(Number(value) * 100));
const money = z.object({ code: z.literal("USD"), value: cents }).transform(({ value }) => value);
const proof = z.url({ protocol: /^https$/ }).nullish().catch(null);
const selectionsSummary = z.array(z.object({ name: z.string(), description: z.string() })).nullish();
const calculatedPrice = z.object({
  accountId: z.string().min(1),
  validation: z.object({ isValidForSubmit: z.boolean() }),
  items: z.array(z.object({
    configuredProductId: z.string().min(1),
    productId: z.string().min(1),
    quantity: studioPrintQuantity,
    isValidForOrder: z.boolean(),
    primaryDisplayName: z.string().nullish(),
    selectionsSummary,
    previewUrl: proof,
    previews: z.array(z.object({ scale_1024: proof })).nullish(),
    links: z.object({ placementProof: proof }).nullish(),
    totalPrice: money,
  })).length(1),
  totalPrice: z.object({
    code: z.literal("USD"),
    value: cents,
    subtotals: z.object({
      shipping: z.object({ code: z.literal("USD"), value: cents, label: z.string().nullish() }).nullish(),
      salesTax: z.union([money, z.object({ value: z.literal("TBD") }).transform(() => null)]).nullish(),
    }),
  }),
});

export function printOrderReference(id: string) {
  return id.replaceAll("-", "");
}

export async function calculateStudioPrint(client: StudioWhccClient, body: unknown) {
  const priced = calculatedPrice.parse(await client.request("commerce/submissions/calculate", body));
  const item = priced.items[0];
  const printCents = item.totalPrice;
  const shippingCents = priced.totalPrice.subtotals.shipping?.value ?? 0;
  const taxCents = priced.totalPrice.subtotals.salesTax ?? null;
  const totalCents = priced.totalPrice.value;
  const shippingLabel = priced.totalPrice.subtotals.shipping?.label ?? undefined;
  const preview = item.previewUrl ?? item.previews?.[0]?.scale_1024;
  const proofUrl = item.links?.placementProof ?? preview ?? undefined;
  const artwork = preview ? new URL(preview) : undefined;
  const selections = item.selectionsSummary?.map(option => JSON.stringify([option.name, option.description])).sort();
  const fingerprint = createHash("sha256").update(JSON.stringify([
    item.configuredProductId, item.productId, item.quantity, selections, artwork && artwork.origin + artwork.pathname,
  ])).digest("hex");
  return {
    item, accountId: priced.accountId, proofUrl, fingerprint,
    valid: priced.validation.isValidForSubmit && item.isValidForOrder,
    amounts: {
      printCents, shippingCents, taxCents, totalCents, shippingLabel,
      otherCents: totalCents - printCents - shippingCents - (taxCents ?? 0),
    },
  };
}

function shippingType(address: StudioPrintAddress) {
  const poBox = /\bP\s*\.?\s*O\s*\.?\s+Box\b/i.test(address.addr1);
  return ["US", "CA"].includes(address.country) && !poBox ? "studio" : "dropship";
}

export async function quoteStudioPrint(client: StudioWhccClient, scope: StudioPrintScope, designId: string, address: StudioPrintAddress) {
  const design = await prisma.studioPrintDesign.findFirst({
    where: { ...scope, id: designId, finishedItemId: { not: null }, expiresAt: { gt: new Date() } },
  });
  if (!design?.finishedItemId) throw new StudioPrintError("Finish the print in the WHCC editor before requesting a quote.");
  if (await prisma.studioPrintOrder.count({ where: { id: designId, attemptedAt: { not: null } } })) {
    throw new StudioPrintError("This design already has an order. Check its status.");
  }
  const body = {
    reference: printOrderReference(designId),
    priceBasis: "wholesale",
    // WHCC uses the quantity saved in its editor when the line omits quantity.
    items: [{ configuredProductId: design.finishedItemId }],
    shipping: { type: shippingType(address), address: Object.fromEntries(Object.entries(address).filter(([, value]) => value)) },
  };
  const priced = await calculateStudioPrint(client, body);
  if (!priced.valid || priced.accountId !== design.accountId) {
    throw new StudioPrintError("WHCC could not validate the finished design and shipping address. Check both and try again.");
  }
  const summary = studioPrintSummary.parse({
    ...priced.amounts, title: priced.item.primaryDisplayName || design.productName, quantity: priced.item.quantity,
    options: priced.item.selectionsSummary ?? [], previewUrl: priced.proofUrl,
  });
  const data = {
    accountId: priced.accountId,
    submissionBody: { ...body, items: [{ configuredProductId: priced.item.configuredProductId, quantity: priced.item.quantity }] },
    summary, fingerprint: priced.fingerprint, revision: design.revision + 1, expiresAt: new Date(Date.now() + 15 * 60_000),
  };
  const saved = await prisma.$transaction(async tx => {
    const current = await tx.studioPrintDesign.updateMany({
      where: { id: designId, revision: design.revision, expiresAt: { gt: new Date() } },
      data: { providerItemId: priced.item.configuredProductId, revision: { increment: 1 } },
    });
    if (!current.count) throw new StudioPrintError("The design changed. Review it again before ordering.");
    const previous = await tx.studioPrintOrder.findUnique({ where: { id: designId }, select: { attemptedAt: true, revision: true } });
    if (!previous) return tx.studioPrintOrder.create({ data: { id: designId, ...scope, ...data } });
    const updated = await tx.studioPrintOrder.updateMany({
      where: { id: designId, attemptedAt: null, revision: previous.revision },
      data,
    });
    if (!updated.count) throw new StudioPrintError("This design already has an order. Check its status.");
    return tx.studioPrintOrder.findUniqueOrThrow({ where: { id: designId } });
  });
  return { id: designId, revision: saved.revision, summary, address };
}

export type StudioPrintQuote = Awaited<ReturnType<typeof quoteStudioPrint>>;
