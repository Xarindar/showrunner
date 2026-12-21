"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { encryptWhccKey, WHCC_API_VERSION } from "@/lib/prints/whcc";
import { offerSchema, studioOffers } from "@/lib/prints/pricing";
import { defaultProductCost, importProductVariants, productCost, productDetail } from "@/lib/prints/catalog";

function fixedRetailPrice(form: FormData, field: string) {
  const mode = form.get("pricingMode");
  if (mode === "markup") return "";
  return String(form.get(field) || "").trim();
}

export async function savePrintPricing(_state: { message?: string; error?: string }, form: FormData): Promise<{ message?: string; error?: string }> {
  const intent = form.get("intent");
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  try {
    const current = await prisma.printPricing.findUnique({ where: { siteId } });
    const revision = Number(form.get("revision"));
    if (revision !== (current?.revision || 0)) return { error: "Pricing changed. Reload before saving." };
    const offers = studioOffers.parse(current?.offers ?? []);
    let normalizePrices = current?.normalizePrices ?? false;
    let markupBps = current?.markupBps ?? null;
    if (intent === "markup") {
      normalizePrices = form.has("normalizePrices");
      const percent = String(form.get("markup") ?? "").trim();
      if (percent && (!/^\d{1,4}(\.\d{1,2})?$/.test(percent) || Number(percent) > 1000)) return { error: "Enter a markup between 0 and 1,000 percent." };
      markupBps = percent ? Math.round(Number(percent) * 100) : null;
    } else if (intent === "dynamic") {
      const ref = String(form.get("ref") || "");
      if (!/^[\w-]{1,100}$/.test(ref)) return { error: "Choose a WHCC product." };
      const detail = await productDetail(siteId, ref);
      if (detail.completion !== "api") return { error: "This product requires the WHCC editor." };
      const fixed = fixedRetailPrice(form, "importPrice");
      if (form.get("pricingMode") === "fixed" && !fixed) return { error: "Enter a fixed retail price." };
      if (fixed && (!/^\d{1,5}(\.\d{1,2})?$/.test(fixed) || Number(fixed) <= 0 || Number(fixed) > 10000)) return { error: "Enter a retail price between $0.01 and $10,000." };
      const costCents = await defaultProductCost(siteId, ref);
      if (!fixed && (markupBps === null || costCents === null)) return { error: "Set a markup with a quoted WHCC cost or enter a fixed retail price." };
      const index = offers.findIndex(o => o.ref === ref && o.dynamic);
      const offer = offerSchema.parse({ id: offers[index]?.id || crypto.randomUUID(), dynamic: true, ref, name: detail.name, size: "Catalog sizes", finish: "Catalog options", selections: {}, costCents, fixedCents: fixed ? Math.round(Number(fixed) * 100) : null });
      if (index < 0) offers.push(offer); else offers[index] = offer;
    } else if (intent === "import") {
      const ref = String(form.get("ref") || "");
      const finishField = String(form.get("finishField") || "");
      const fixed = String(form.get("importPrice") || "").trim();
      if (!/^[\w-]{1,100}$/.test(ref)) return { error: "Choose a WHCC product." };
      if (fixed && (!/^\d{1,5}(\.\d{1,2})?$/.test(fixed) || Number(fixed) <= 0 || Number(fixed) > 10000)) return { error: "Enter a retail price between $0.01 and $10,000." };
      if (!fixed && markupBps === null) return { error: "Set a studio markup or enter a retail price for this import." };
      const imported = await importProductVariants(siteId, ref, finishField);
      if (!imported.variants.length) return { error: "WHCC returned no orderable combinations for this product." };
      for (const variant of imported.variants) {
        const index = offers.findIndex(o => o.ref === ref && o.size === variant.size && o.finish === variant.finish);
        const fixedCents = fixed ? Math.round(Number(fixed) * 100) : offers[index]?.fixedCents ?? null;
        if (fixedCents === null && variant.costCents === null) return { error: "WHCC did not quote every combination. Enter a fixed price to import this product." };
        const offer = offerSchema.parse({ ...variant, ref, name: imported.name, id: offers[index]?.id || crypto.randomUUID(), fixedCents });
        if (index < 0) offers.push(offer); else offers[index] = offer;
      }
    } else if (intent === "offer") {
      const ref = String(form.get("ref"));
      if (!/^[\w-]{1,100}$/.test(ref)) return { error: "Choose a WHCC product." };
      const detail = await productDetail(siteId, ref);
      const selections: Record<string,string> = {};
      for (const field of detail.configuration?.fields || []) {
        const value = String(form.get("field." + field.field) || "");
        if (value) selections[field.field] = value;
      }
      const costCents = await productCost(siteId, ref, selections);
      const fixed = fixedRetailPrice(form, "price");
      if (form.get("pricingMode") === "fixed" && !fixed) return { error: "Enter a fixed retail price." };
      if (fixed && !/^\d{1,5}(\.\d{1,2})?$/.test(fixed)) return { error: "Enter a valid USD price." };
      if (!fixed && (markupBps === null || costCents === null)) return { error: "Set a fixed price or configure a markup with a quoted WHCC cost." };
      const size = String(form.get("size")).trim(), finish = String(form.get("finish")).trim();
      const index = offers.findIndex(o => o.ref === ref && o.size === size && o.finish === finish);
      const offer = offerSchema.parse({ id: offers[index]?.id || crypto.randomUUID(), ref, name: detail.name, size, finish, selections, costCents, fixedCents: fixed ? Math.round(Number(fixed) * 100) : null });
      if (index < 0) offers.push(offer); else offers[index] = offer;
    } else return { error: "Choose a pricing action." };
    if (current) {
      const updated = await prisma.printPricing.updateMany({ where: { siteId, revision }, data: { offers, markupBps, normalizePrices, revision: { increment: 1 } } });
      if (!updated.count) return { error: "Pricing changed. Reload before saving." };
    } else await prisma.printPricing.create({ data: { siteId, offers, markupBps, normalizePrices } });
    revalidatePath("/admin/modules/products");
    revalidatePath("/admin/modules/content/prints");
    revalidatePath("/admin/modules/settings/whcc");
    return { message: "Print pricing saved." };
  } catch { return { error: "Could not save print pricing. Check the WHCC configuration and try again." }; }
}

export async function retryPrintHandoff(_state: { message?: string; error?: string }, form: FormData): Promise<{ message?: string; error?: string }> {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const orderId = String(form.get("orderId"));
  const order = await prisma.order.findFirst({ where: { siteId, id: orderId, printLabName: "WHCC", status: "PAID" } });
  if (!order) return { error: "This print order is unavailable." };
  try {
    const { fulfillPaidPrint } = await import("@/lib/prints/checkout");
    await fulfillPaidPrint(siteId, orderId);
    const quote = await prisma.printCheckout.findFirst({ where: { siteId, orderId }, select: { submissionId: true } });
    if (!quote?.submissionId) return { error: "Check the live WHCC connection and the verified payment before retrying." };
    revalidatePath("/admin/modules/products");
    revalidatePath("/admin/modules/settings/whcc");
    return { message: "WHCC accepted the submission." };
  } catch { return { error: "WHCC could not confirm the submission. You can retry this order." }; }
}

export async function updateLiveLab(_state: { message?: string; error?: string }, form: FormData): Promise<{ message?: string; error?: string }> {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const revision = Number(form.get("revision"));
  try {
    if (form.get("intent") === "disconnect") {
      if (!(await prisma.whccLiveConnection.deleteMany({ where: { siteId, revision } })).count) throw new Error();
    } else {
      const key = String(form.get("key") || "").trim();
      if (!key || key.length > 512 || /\s/.test(key)) throw new Error();
      const response = await fetch("https://apis.whcc.com/api/v1/discovery", { headers: { Authorization: "Bearer " + key, "WHCC-API-Version": WHCC_API_VERSION }, redirect: "error", signal: AbortSignal.timeout(10000), cache: "no-store" });
      if (!response.ok) throw new Error();
      const info = await response.json();
      if (info.contract !== "whcc.discovery" || !Array.isArray(info.operations) || !info.operations.some((op: {method:string;path:string}) => op.method === "POST" && op.path === "/api/v1/commerce/submissions")) throw new Error();
      const encryptedKey = encryptWhccKey(key, siteId);
      if (revision === 0) await prisma.whccLiveConnection.create({ data: { siteId, encryptedKey } });
      else if (!(await prisma.whccLiveConnection.updateMany({ where: { siteId, revision }, data: { encryptedKey, revision: { increment: 1 } } })).count) throw new Error();
    }
    revalidatePath("/admin/modules/products");
    revalidatePath("/admin/modules/settings/whcc");
    return { message: form.get("intent") === "disconnect" ? "Live WHCC connection removed." : "Live WHCC connection verified." };
  } catch { return { error: "Could not change live WHCC access. Check the key and reload the connection." }; }
}
