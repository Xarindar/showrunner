import { notFound } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { editedPrintLines, resolvePrintOffer } from "@/lib/prints/checkout";
import { finishedPrintCart } from "@/lib/prints/editor";
import { galleryAccessParam } from "@/lib/prints/gallery-shop";
import { shippingCountries } from "@/lib/prints/shipping-countries";
import { ShippingQuote } from "@/modules/prints/shipping-quote";
import { printFinishLabel } from "@/clients/print-preview/catalog";
import "@/clients/print-preview/print-wizard.css";
import "@/components/public/jazzr-theme.css";
import styles from "./checkout.module.css";

export const metadata = { title: "Shipping | Print Shop" };

export default async function PrintCheckout({ params, searchParams }: { params: Promise<{ artworkId: string }>; searchParams: Promise<{ option?: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params, { option } = await searchParams;
  if (!option) notFound();
  const designs = editedPrintLines(option);
  const selections = designs ? await finishedPrintCart(siteId, designs, artworkId) : null;
  const direct = designs ? null : await resolvePrintOffer(siteId, artworkId, option);
  if (!selections && !direct) notFound();
  const first = direct || selections![0];
  const shopUrl = selections ? new URL(selections[0].session.returnUrl) : null;
  const accessId = selections?.[0].accessId;
  if (accessId) shopUrl?.searchParams.set(galleryAccessParam, accessId);
  const cartUrl = shopUrl ? new URL(shopUrl) : null;
  cartUrl?.searchParams.set("cart", "");

  return <div className={styles.checkout}>
    <link rel="stylesheet" href="/proof-delivery/jazzr-fonts.css" />
    <header className="print-wizard__topbar print-wizard__topbar--flow">
      {shopUrl ? <a className="print-wizard__brand" href={shopUrl.href}>Print Shop</a> : <span className="print-wizard__brand">Print Shop</span>}
      <nav className="print-wizard__steps" aria-label="Print steps">
        {shopUrl ? <a href={shopUrl.href}>Photo</a> : <span>Photo</span>}
        <span>Prints</span>
        {cartUrl ? <a href={cartUrl.href} aria-current="step">Review</a> : <span aria-current="step">Review</span>}
      </nav>
    </header>
    <main className={styles.checkoutBody}>
      <div className={styles.checkoutHeading}>
        <h1 id="shipping-details">Shipping Details</h1>
        {cartUrl && <a href={cartUrl.href}>Back to cart</a>}
      </div>
      <ShippingQuote artworkId={artworkId} optionId={option} printCount={selections?.reduce((total, line) => total + line.quantity, 0) ?? 1} countries={shippingCountries}>
        {selections?.[0].downloads && <p>{selections[0].downloads.count} extra downloads · ${(selections[0].downloads.cents / 100).toFixed(2)}</p>}
        {selections && (selections.length > 1 || selections[0].quantity > 1) ? <ul>{selections.map(({ art, session, offer, clientPhoto, quantity }) => <li key={session.id}>{quantity > 1 && `${quantity} × `}{clientPhoto ? offer.name : `${art.title} · ${offer.name}`}</li>)}</ul>
          : <p>{!selections?.[0].clientPhoto && <>{first.art.title} · </>}
            {direct ? `${direct.offer.size} · ${direct.offer.name} · ${printFinishLabel(direct.offer.finish)}` : first.offer.name}</p>}
      </ShippingQuote>
    </main>
  </div>;
}
