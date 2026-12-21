"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { encryptWhccKey, WHCC_API_VERSION } from "@/lib/prints/whcc";

export async function savePrintPricing(_state: { message?: string; error?: string }, form: FormData): Promise<{ message?: string; error?: string }> {
  const intent = form.get("intent");
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  try {
    const current = await prisma.printPricing.findUnique({ where: { siteId }, select: { revision: true } });
    const revision = Number(form.get("revision"));
    if (revision !== (current?.revision || 0)) return { error: "Pricing changed. Reload before saving." };
    if (intent !== "markup") return { error: "Choose a pricing action." };
    const normalizePrices = form.has("normalizePrices");
    const percent = String(form.get("markup") ?? "").trim();
    if (percent && (!/^\d{1,4}(\.\d{1,2})?$/.test(percent) || Number(percent) > 1000)) return { error: "Enter a markup between 0 and 1,000 percent." };
    const markupBps = percent ? Math.round(Number(percent) * 100) : null;
    if (current) {
      const updated = await prisma.printPricing.updateMany({ where: { siteId, revision }, data: { markupBps, normalizePrices, revision: { increment: 1 } } });
      if (!updated.count) return { error: "Pricing changed. Reload before saving." };
    } else await prisma.printPricing.create({ data: { siteId, markupBps, normalizePrices } });
    revalidatePath("/admin/modules/products");
    revalidatePath("/admin/modules/content/prints");
    revalidatePath("/admin/modules/settings");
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
