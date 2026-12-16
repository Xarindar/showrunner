
import "server-only";
import type { StudioPrintOrder } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { WhccRequestError } from "./provider";
import { studioPrintStatuses, studioPrintSummary } from "./studio-print-details";
import { calculateStudioPrint, printOrderReference, StudioPrintError, type StudioPrintScope, type StudioWhccClient } from "./studio-quote";

const submission = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  reference: z.string(),
  status: z.enum(Object.keys(studioPrintStatuses) as [keyof typeof studioPrintStatuses, ...(keyof typeof studioPrintStatuses)[]]),
  orders: z.array(z.object({ orderNumber: z.string().nullish() })).nullish(),
});

function receipt(order: StudioPrintOrder) {
  const { title, quantity } = studioPrintSummary.parse(order.summary);
  return {
    id: order.id, reference: printOrderReference(order.id), title, quantity,
    attemptedAt: order.attemptedAt?.toISOString() ?? null, submissionId: order.submissionId,
    status: order.status, orderNumbers: order.orderNumbers,
    canRetry: !order.submissionId && order.status !== "rejected" && order.expiresAt.getTime() > Date.now(),
    requestedById: order.requestedById,
  };
}

export type StudioPrintReceipt = ReturnType<typeof receipt>;

export async function recentStudioPrintOrders(siteId: string, mediaAssetId: string) {
  const rows = await prisma.studioPrintOrder.findMany({
    where: { siteId, mediaAssetId, attemptedAt: { not: null } }, orderBy: { attemptedAt: "desc" }, take: 10,
  });
  return rows.map(receipt);
}

export async function findStudioPrintReceipt(siteId: string, id: string) {
  const order = await prisma.studioPrintOrder.findFirst({ where: { siteId, id, attemptedAt: { not: null } } });
  return order ? receipt(order) : null;
}

async function recordSubmission(order: StudioPrintOrder, value: unknown) {
  const result = submission.parse(value);
  if (result.reference !== printOrderReference(order.id) || result.accountId !== order.accountId ||
      (order.submissionId && order.submissionId !== result.id)) throw new Error("WHCC submission mismatch.");
  const data = { submissionId: result.id, status: result.status, orderNumbers: result.orders?.flatMap(row => row.orderNumber || []) ?? [] };
  const updated = await prisma.studioPrintOrder.updateMany({
    where: { id: order.id, revision: order.revision }, data: { ...data, revision: { increment: 1 } },
  });
  return receipt(updated.count ? { ...order, ...data } : await prisma.studioPrintOrder.findUniqueOrThrow({ where: { id: order.id } }));
}

async function lookupSubmission(client: StudioWhccClient, order: StudioPrintOrder) {
  let id = order.submissionId;
  if (!id) {
    const reference = printOrderReference(order.id);
    const response = await client.request("commerce/submissions?" + new URLSearchParams({ reference, limit: "2" }));
    const { submissions } = z.object({
      submissions: z.array(z.object({ id: z.string().min(1), reference: z.string() })),
    }).parse(response);
    if (!submissions.length) return null;
    if (submissions.length !== 1 || submissions[0].reference !== reference) throw new Error("WHCC submission mismatch.");
    id = submissions[0].id;
  }
  return recordSubmission(order, await client.request("commerce/submissions/" + encodeURIComponent(id)));
}

export async function refreshStudioPrintOrder(client: StudioWhccClient, siteId: string, mediaAssetId: string, id: string) {
  const order = await prisma.studioPrintOrder.findFirst({ where: { siteId, mediaAssetId, id, attemptedAt: { not: null } } });
  if (!order) throw new StudioPrintError("This print order is unavailable.");
  if (order.status === "rejected") return receipt(order);
  return await lookupSubmission(client, order) ?? receipt(order);
}

export async function submitStudioPrint(client: StudioWhccClient, scope: StudioPrintScope, id: string, quoteRevision?: number) {
  let order = await prisma.studioPrintOrder.findFirst({ where: { ...scope, id } });
  if (!order) throw new StudioPrintError("This print quote is unavailable.");
  if (order.submissionId) return receipt(order);
  if (!order.attemptedAt && quoteRevision !== order.revision) throw new StudioPrintError("Review the latest WHCC quote before ordering.");
  if (order.status === "rejected") throw new StudioPrintError("WHCC declined this order. Request a new quote.");
  if (order.attemptedAt) {
    const existing = await lookupSubmission(client, order);
    if (existing) return existing;
  }
  if (order.expiresAt.getTime() <= Date.now()) {
    throw new StudioPrintError(order.attemptedAt ? "Check WHCC for this submission using its reference." : "This quote expired. Request a new quote.");
  }

  const priced = await calculateStudioPrint(client, order.submissionBody);
  const summary = studioPrintSummary.parse(order.summary);
  if (!priced.valid || priced.accountId !== order.accountId || priced.fingerprint !== order.fingerprint ||
      Object.entries(priced.amounts).some(([key, value]) => summary[key as keyof typeof priced.amounts] !== value)) {
    throw new StudioPrintError(order.attemptedAt ? "The quote changed. Check WHCC for the existing submission using its reference."
      : "The WHCC quote changed. Go back and request a new quote.");
  }

  const firstAttempt = !order.attemptedAt;
  if (firstAttempt) {
    const now = new Date();
    const claimed = await prisma.studioPrintOrder.updateMany({
      where: { id, attemptedAt: null, revision: order.revision, expiresAt: { gt: now } }, data: { attemptedAt: now },
    });
    if (!claimed.count) throw new StudioPrintError("Check the order status before trying again.");
    order = await prisma.studioPrintOrder.findUniqueOrThrow({ where: { id } });
  }
  try {
    return await recordSubmission(order, await client.request("commerce/submissions", order.submissionBody, id));
  } catch (error) {
    if (firstAttempt && error instanceof WhccRequestError && [400, 401, 403, 404, 422].includes(error.status)) {
      await prisma.studioPrintOrder.updateMany({ where: { id, attemptedAt: order.attemptedAt, submissionId: null },
        data: { status: "rejected" } });
      throw new StudioPrintError("WHCC declined this order. Check the live WHCC connection and request a new quote.");
    }
    throw new StudioPrintError("WHCC has not confirmed this submission. Check its status or retry the same order.");
  }
}

export function purgeExpiredStudioPrintQuotes(now = new Date()) {
  return Promise.all([
    prisma.studioPrintOrder.deleteMany({ where: { attemptedAt: null, expiresAt: { lte: now } } }),
    prisma.studioPrintDesign.deleteMany({ where: { expiresAt: { lte: now } } }),
  ]);
}
