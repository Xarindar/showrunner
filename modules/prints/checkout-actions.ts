"use server";
import { redirect } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { publicRateLimitForSite } from "@/lib/public-rate-limit";
import { cardInputMessage } from "@/lib/payments/card-input";
import { printEditorCartReview } from "@/lib/prints/editor";
import { hasPrintCheckoutGrant, issuePrintCheckoutGrant } from "@/lib/prints/checkout-grant";
import { editedPrintLines, printCardClientId, startPrintCardOrder, confirmPrintCardOrder, payPrintQuote, quoteArtwork, shippingForm } from "@/lib/prints/checkout";
export type State = { error?: string; quote?: { linePrices?: number[]; clientId?: string; id: string; subtotal: number; downloadCents: number; shipping: number; tax: number; previewUrl?: string; live: boolean } };
export async function checkPrintPreparation(optionId: string) {
  const { siteId } = await getSiteSettings();
  const lines = typeof optionId === "string" && editedPrintLines(optionId);
  if (!lines || await publicRateLimitForSite(siteId, "print_preparation", { limit: 30, windowMinutes: 1 })) return "failed";
  const rows = await printEditorCartReview(siteId, lines);
  if (rows.some(row => !row.print || row.ordered)) return "failed";
  return { pending: rows.some(row => "pending" in row && row.pending), prices: rows.map(row => row.print!.priceCents) };
}

export async function preparePrint(artworkId: string, optionId: string, _state: State, form: FormData): Promise<State> {
  const data = shippingForm.safeParse(Object.fromEntries(form));
  if (!data.success) {
    const error = data.error.issues.some(issue => issue.message === cardInputMessage)
      ? cardInputMessage : "Enter a complete shipping address and email.";
    return { error };
  }
  const { siteId } = await getSiteSettings();
  if (await publicRateLimitForSite(siteId, "whcc_quote", { limit: 6, windowMinutes: 10 })) return { error: "Too many quote requests. Try again later." };
  try {
    const q = await quoteArtwork(artworkId, optionId, data.data);
    if (q.environment === "live") {
      if (q.orderId && !await hasPrintCheckoutGrant(siteId, q.id)) {
        return { error: "Payment already started for this order. Check your email, or reopen your gallery to resume." };
      }
      if (!q.orderId) await issuePrintCheckoutGrant(siteId, q.id);
    }
    return { quote: { linePrices: q.linePrices, clientId: q.environment === "live" ? await printCardClientId(siteId) : undefined, id: q.id, subtotal: q.subtotalCents, downloadCents: q.downloadCents, shipping: q.shippingCents, tax: q.taxCents, previewUrl: q.previewUrl, live: q.environment === "live" } };
  } catch { return { error: "WHCC could not quote this print for your address. Check the address or try another option." }; }
}
export async function startPrintPayment(id: string, _state: State): Promise<State> {
  void _state;
  let url: string;
  try {
    const { siteId } = await getSiteSettings();
    if (typeof id !== "string" || !await hasPrintCheckoutGrant(siteId, id)) throw new Error();
    url = await payPrintQuote(id);
  } catch {
    return { error: "Checkout is unavailable or the quote expired. Request a new quote." };
  }
  redirect(url);
}

export async function cardPayment(id: string, operation: "start" | "confirm") {
  const { siteId } = await getSiteSettings();
  if (typeof id !== "string" || !await hasPrintCheckoutGrant(siteId, id) ||
      await publicRateLimitForSite(siteId, "print_card", { limit: 30, windowMinutes: 10 })) return null;
  try {
    if (operation === "confirm") return await confirmPrintCardOrder(id);
    if (operation === "start") return await startPrintCardOrder(id);
  } catch { /* Never expose provider or database details. */ }
  return null;
}
