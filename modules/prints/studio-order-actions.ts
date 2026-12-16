
"use server";

import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { liveWhccClient } from "@/lib/prints/provider";
import { shippingCountries } from "@/lib/prints/shipping-countries";
import { studioPrintAccess } from "@/lib/prints/studio-access";
import { createStudioPrintDesign, reopenStudioPrintDesign, studioPrintProducts } from "@/lib/prints/studio-editor";
import { printAddressFromForm } from "@/lib/prints/studio-print-details";
import { getStudioPrintAddress } from "@/lib/prints/studio-settings";
import { findStudioPrintReceipt, recentStudioPrintOrders, refreshStudioPrintOrder, submitStudioPrint, type StudioPrintReceipt } from "@/lib/prints/studio-orders";
import { quoteStudioPrint, StudioPrintError, type StudioPrintQuote } from "@/lib/prints/studio-quote";

type PrintResult<T> = { data: T; error?: never } | { data?: never; error: string };
type OrderReceipt = Omit<StudioPrintReceipt, "requestedById">;

async function authorizeAsset(assetId: string) {
  const [user, { siteId }] = await Promise.all([requireAdmin("media:manage"), getSiteSettings()]);
  return studioPrintAccess(user, siteId, assetId);
}

async function authorizeDesign(id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [user, { siteId }] = await Promise.all([requireAdmin("settings:update"), getSiteSettings()]);
  const [draft, order] = await Promise.all([
    prisma.studioPrintDesign.findFirst({ where: { id, siteId, requestedById: user.id } }),
    prisma.studioPrintOrder.findFirst({
      where: { id, siteId, attemptedAt: { not: null } }, select: { mediaAssetId: true },
    }),
  ]);
  const assetId = order?.mediaAssetId ?? draft?.mediaAssetId;
  const access = assetId ? await studioPrintAccess(user, siteId, assetId) : null;
  return access ? { ...access, draft } : null;
}

function report(error: unknown, fallback: string) {
  return { error: error instanceof StudioPrintError ? error.message : fallback };
}

function visibleReceipt({ requestedById, ...order }: StudioPrintReceipt, userId: string): OrderReceipt {
  return { ...order, canRetry: requestedById === userId && order.canRetry };
}

export async function loadStudioPrintOrder(assetId: string) {
  const access = await authorizeAsset(assetId);
  if (!access) return { error: "This image is unavailable for studio print ordering." };
  try {
    const { scope } = access;
    const [client, recent] = await Promise.all([
      liveWhccClient(scope.siteId), recentStudioPrintOrders(scope.siteId, scope.mediaAssetId),
    ]);
    const products = client ? await studioPrintProducts(client) : [];
    return { data: { enabled: Boolean(client), products, recent: recent.map(order => visibleReceipt(order, scope.requestedById)) } };
  } catch {
    return { error: "Could not load the WHCC print catalog. Try again." };
  }
}

export async function openStudioPrintEditor(assetId: string, ref: string): Promise<PrintResult<string>> {
  const access = await authorizeAsset(assetId);
  if (!access || !/^[\w-]{1,100}$/.test(ref)) return { error: "Choose an available print type." };
  try {
    const client = await liveWhccClient(access.scope.siteId);
    if (!client) return { error: "Connect your live WHCC account to order prints." };
    return { data: await createStudioPrintDesign(client, access.scope, ref) };
  } catch (error) {
    return report(error, "Could not open the WHCC editor. Try again.");
  }
}

export async function editStudioPrintDesign(id: string): Promise<PrintResult<string>> {
  const access = await authorizeDesign(id);
  if (!access) return { error: "This print design is unavailable." };
  try {
    const client = await liveWhccClient(access.scope.siteId);
    if (!client) return { error: "Connect your live WHCC account to edit prints." };
    return { data: await reopenStudioPrintDesign(client, access.scope, id) };
  } catch (error) {
    return report(error, "Could not reopen the WHCC editor. Try again.");
  }
}

export async function loadStudioPrintReview(id: string) {
  const access = await authorizeDesign(id);
  if (!access) return null;
  const { scope, draft, filename } = access;
  const [studio, order] = await Promise.all([
    getStudioPrintAddress(scope.siteId), findStudioPrintReceipt(scope.siteId, id),
  ]);
  return {
    filename, studio, countries: shippingCountries, productName: draft?.productName,
    finished: Boolean(draft?.finishedItemId), expired: !draft || draft.expiresAt <= new Date(),
    order: order ? visibleReceipt(order, scope.requestedById) : null,
  };
}

export async function requestStudioPrintQuote(id: string, form: FormData): Promise<PrintResult<StudioPrintQuote>> {
  const access = await authorizeDesign(id);
  if (!access) return { error: "This print design is unavailable." };
  try {
    const { scope } = access;
    const client = await liveWhccClient(scope.siteId);
    if (!client) return { error: "Connect your live WHCC account to order prints." };
    let address;
    if (form.get("addressChoice") === "studio") {
      const studio = await getStudioPrintAddress(scope.siteId);
      if (!studio.address || Number(form.get("addressRevision")) !== studio.revision) {
        return { error: "The studio address changed. Reload this page to review it." };
      }
      address = studio.address;
    } else {
      const custom = printAddressFromForm(form);
      if (form.get("addressChoice") !== "custom" || !custom.success ||
          !shippingCountries.some(country => country.code === custom.data.country)) {
        return { error: "Enter a complete shipping address." };
      }
      address = custom.data;
    }
    return { data: await quoteStudioPrint(client, scope, id, address) };
  } catch (error) {
    return report(error, "WHCC could not quote the order. Check the finished design and shipping details.");
  }
}

export async function placeStudioPrintOrder(id: string, revision?: number): Promise<PrintResult<OrderReceipt>> {
  const access = await authorizeDesign(id);
  if (!access) return { error: "This print quote is unavailable." };
  try {
    const { scope } = access;
    const client = await liveWhccClient(scope.siteId);
    if (!client) return { error: "Connect your live WHCC account to order prints." };
    const order = await submitStudioPrint(client, scope, id, revision);
    return { data: visibleReceipt(order, scope.requestedById) };
  } catch (error) {
    return report(error, "Could not confirm the order. Check its WHCC status before trying again.");
  }
}

export async function checkStudioPrintOrder(id: string): Promise<PrintResult<OrderReceipt>> {
  const access = await authorizeDesign(id);
  if (!access) return { error: "This print order is unavailable." };
  try {
    const { scope } = access;
    const client = await liveWhccClient(scope.siteId);
    if (!client) return { error: "Connect your live WHCC account to check this order." };
    const order = await refreshStudioPrintOrder(client, scope.siteId, scope.mediaAssetId, id);
    return { data: visibleReceipt(order, scope.requestedById) };
  } catch (error) {
    return report(error, "Could not check the order with WHCC. Try again.");
  }
}
