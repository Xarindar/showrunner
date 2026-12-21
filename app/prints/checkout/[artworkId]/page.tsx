import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { getSiteSettings } from "@/lib/site";
import { printCardClientId, resumePrintCard, editedPrintLines, resolvePrintOffer } from "@/lib/prints/checkout";
import { livePrintsEnabled } from "@/lib/prints/provider";
import { shippingPrintCart } from "@/lib/prints/editor";
import { galleryAccessParam } from "@/lib/prints/gallery-shop";
import { shippingCountries } from "@/lib/prints/shipping-countries";
import { CheckoutBrand } from "@/modules/prints/checkout-brand";
import { ShippingQuote } from "@/modules/prints/shipping-quote";
import { configuredPrintPrice } from "@/lib/prints/pricing";
import { printFinishLabel } from "@/clients/print-preview/catalog";
import "@/clients/print-preview/print-wizard.css";
import "@/components/public/jazzr-theme.css";
import styles from "./checkout.module.css";

export const metadata = { referrer: "no-referrer" as const, robots: { index: false, follow: false }, title: "Checkout | Print Shop" };

export default async function PrintCheckout({ params, searchParams }: { params: Promise<{ artworkId: string }>; searchParams: Promise<{ option?: string; resume?: string }> }) {
  const { siteId } = await getSiteSettings(), { artworkId } = await params, { option, resume } = await searchParams;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  if (resume) {
    const saved = await resumePrintCard(siteId, artworkId, resume);
    return <main className={styles.checkout}>
      <link rel="stylesheet" href="/proof-delivery/jazzr-fonts.css" />
      <div className={styles.checkoutBody}>
        {!saved ? <><h1>Checkout unavailable</h1><p>Try opening checkout in the original browser or return to your gallery. If you already paid, check your email for confirmation.</p></> :
          saved.paid ? <h1>Payment received</h1> :
          <ShippingQuote resume={saved} nonce={nonce} artworkId={artworkId} optionId="" printCount={saved.lines.length} countries={shippingCountries} items={saved.lines.map(({ name, cents, quantity }) => ({ name, cents, quantity }))} />}
      </div>
    </main>;
  }
  if (!option) notFound();
  const designs = editedPrintLines(option);
  const selections = designs ? await shippingPrintCart(siteId, designs, artworkId) : null;
  const direct = designs ? null : await resolvePrintOffer(siteId, artworkId, option);
  if (!selections && !direct) notFound();
  const first = direct || selections![0];
  const live = selections ? selections[0].session.environment === "live" : await livePrintsEnabled(siteId);
  const clientId = live ? await printCardClientId(siteId).catch(() => undefined) : undefined;
  const shopUrl = selections ? new URL(selections[0].session.returnUrl) : null;
  const accessId = selections?.[0].accessId;
  if (accessId) shopUrl?.searchParams.set(galleryAccessParam, accessId);
  const cartUrl = shopUrl ? new URL(shopUrl) : null;
  cartUrl?.searchParams.set("cart", "");

  return <div className={styles.checkout}>
    <link rel="stylesheet" href="/proof-delivery/jazzr-fonts.css" />
    <header className="print-wizard__topbar print-wizard__topbar--flow">
      <CheckoutBrand homeHref={shopUrl ? new URL("./", shopUrl).href : undefined} />
      <nav className="print-wizard__steps" aria-label="Print steps">
        {shopUrl ? <a href={shopUrl.href}>Photo</a> : <span>Photo</span>}
        <span>Prints</span>
        <span aria-current="step">Checkout</span>
      </nav>
    </header>
    <main className={styles.checkoutBody}>
      <ShippingQuote clientId={clientId} nonce={nonce} preparing={selections?.some(item => !item.session.completedAt)} cartHref={cartUrl?.href} artworkId={artworkId} optionId={option} printCount={selections?.reduce((total, line) => total + line.quantity, 0) ?? 1} countries={shippingCountries}
        downloads={selections?.[0].downloads ? { count: selections[0].downloads.count, cents: selections[0].downloads.cents } : undefined}
        items={selections ? selections.map(({ art, offer, clientPhoto, quantity }) => ({
          name: clientPhoto ? offer.name : art.title + " · " + offer.name, quantity, cents: null,
        })) : [{
          name: [first.art.title, first.offer.size, first.offer.name, printFinishLabel(first.offer.finish)].filter(Boolean).join(" · "),
          quantity: 1, cents: direct && "configuredCents" in direct ? (typeof direct.configuredCents === "number" ? direct.configuredCents : null) : configuredPrintPrice(first.offer, first.offer.costCents, first.markupBps).priceCents,
        }]} />
    </main>
  </div>;
}
