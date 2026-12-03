import { notFound } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { editedPrintIds, resolvePrintOffer } from "@/lib/prints/checkout";
import { finishedPrintCart } from "@/lib/prints/editor";
import { ShippingQuote } from "@/modules/prints/shipping-quote";
import { printFinishLabel } from "@/clients/print-preview/catalog";
export default async function PrintCheckout({ params, searchParams }: { params: Promise<{ artworkId: string }>; searchParams: Promise<{ option?: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params, { option } = await searchParams;
  if (!option) notFound();
  const designs = editedPrintIds(option);
  const selections = designs ? await finishedPrintCart(siteId, designs, artworkId) : null;
  const direct = designs ? null : await resolvePrintOffer(siteId, artworkId, option);
  if (!selections && !direct) notFound();
  const first = direct || selections![0];
  return <main className="stack" style={{ maxWidth: 640, margin: "auto", padding: 24 }}>
    <h1>{selections && selections.length > 1 ? "Shipping for your prints" : first.art.title}</h1>
    {selections && selections.length > 1 ? <ul>{selections.map(({ art, session, offer }) => <li key={session.id}>{art.title} · {offer.name}</li>)}</ul>
      : <p>{direct ? `${direct.offer.size} · ${direct.offer.name} · ${printFinishLabel(direct.offer.finish)}` : first.offer.name}</p>}
    <ShippingQuote artworkId={artworkId} optionId={option} /></main>;
}
