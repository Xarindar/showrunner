"use server";
import { redirect } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { publicRateLimitForSite } from "@/lib/public-rate-limit";
import { payPrintQuote, quoteArtwork, shippingForm } from "@/lib/prints/checkout";
type State = { error?: string; quote?: { id: string; subtotal: number; downloadCents: number; shipping: number; tax: number; previewUrl?: string; live: boolean } };
export async function preparePrint(artworkId: string, optionId: string, _state: State, form: FormData): Promise<State> {
  const data = shippingForm.safeParse(Object.fromEntries(form));
  if (!data.success) return { error: "Enter a complete shipping address and email." };
  const { siteId } = await getSiteSettings();
  if (await publicRateLimitForSite(siteId, "whcc_quote", { limit: 6, windowMinutes: 10 })) return { error: "Too many quote requests. Try again later." };
  try {
    const q = await quoteArtwork(artworkId, optionId, data.data);
    return { quote: { id: q.id, subtotal: q.subtotalCents, downloadCents: q.downloadCents, shipping: q.shippingCents, tax: q.taxCents, previewUrl: q.previewUrl, live: q.environment === "live" } };
  } catch { return { error: "WHCC could not quote this print for your address. Check the address or try another option." }; }
}
export async function startPrintPayment(id: string, _state: State): Promise<State> {
  void _state;
  let url: string;
  try { url = await payPrintQuote(id); } catch { return { error: "Checkout is unavailable or the quote expired. Request a new quote." }; }
  redirect(url);
}
