import { notFound } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { resolvePrintOffer } from "@/lib/prints/checkout";
import { ShippingQuote } from "@/modules/prints/shipping-quote";
import { printFinishLabel } from "@/clients/print-preview/catalog";
export default async function PrintCheckout({ params, searchParams }: { params: Promise<{ artworkId: string }>; searchParams: Promise<{ option?: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params, { option } = await searchParams;
  const selection = option && await resolvePrintOffer(siteId, artworkId, option);
  if (!selection || !option) notFound();
  return <main className="stack" style={{ maxWidth: 640, margin: "auto", padding: 24 }}><h1>{selection.art.title}</h1><p>{selection.offer.size} · {selection.offer.name} · {printFinishLabel(selection.offer.finish)}</p>
    <ShippingQuote artworkId={artworkId} optionId={option} /></main>;
}
