import { notFound } from "next/navigation";
import { getSiteSettings } from "@/lib/site";
import { editedPrintIds, resolvePrintOffer } from "@/lib/prints/checkout";
import { finishedPrintCart } from "@/lib/prints/editor";
import { ShippingQuote } from "@/modules/prints/shipping-quote";
import { printFinishLabel } from "@/clients/print-preview/catalog";
import "@/clients/print-preview/print-wizard.css";
import styles from "./checkout.module.css";

export const metadata = { title: "Shipping | Print Shop" };

export default async function PrintCheckout({ params, searchParams }: { params: Promise<{ artworkId: string }>; searchParams: Promise<{ option?: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params, { option } = await searchParams;
  if (!option) notFound();
  const designs = editedPrintIds(option);
  const selections = designs ? await finishedPrintCart(siteId, designs, artworkId) : null;
  const direct = designs ? null : await resolvePrintOffer(siteId, artworkId, option);
  if (!selections && !direct) notFound();
  const first = direct || selections![0];
  const shopUrl = selections ? new URL(selections[0].session.returnUrl) : null;
  const cartUrl = shopUrl ? new URL(shopUrl) : null;
  cartUrl?.searchParams.set("cart", "");

  return <div className={styles.checkout}>
    <header className="print-wizard__topbar print-wizard__topbar--flow">
      {shopUrl ? <a className="print-wizard__brand" href={shopUrl.href}>Print Shop</a> : <span className="print-wizard__brand">Print Shop</span>}
      <nav className="print-wizard__steps" aria-label="Print steps">
        {shopUrl ? <a href={shopUrl.href}>Photo</a> : <span>Photo</span>}
        <span>Print</span>
        <span>Review</span>
        {cartUrl ? <a href={cartUrl.href}>Cart</a> : <span>Cart</span>}
        <span aria-current="step">Shipping</span>
      </nav>
      {shopUrl && <div className="print-wizard__exit"><a href={shopUrl.href}>Continue shopping</a></div>}
    </header>
    <main className={styles.checkoutBody}>
      <div className={styles.checkoutHeading}>
        <h1>{selections && selections.length > 1 ? "Shipping for your prints" : first.art.title}</h1>
        {cartUrl && <a href={cartUrl.href}>Back to cart</a>}
      </div>
      <div className={styles.checkoutLayout}>
        <section className={styles.checkoutDetails} aria-labelledby="shipping-details">
          <h2 id="shipping-details">Shipping details</h2>
          <ShippingQuote artworkId={artworkId} optionId={option} />
        </section>
        <section className={styles.checkoutSummary} aria-labelledby="shipping-summary">
          <h2 id="shipping-summary">Order summary</h2>
          {selections && selections.length > 1 ? <ul>{selections.map(({ art, session, offer }) => <li key={session.id}>{art.title} · {offer.name}</li>)}</ul>
            : <p>{direct ? `${direct.offer.size} · ${direct.offer.name} · ${printFinishLabel(direct.offer.finish)}` : first.offer.name}</p>}
        </section>
      </div>
    </main>
  </div>;
}
