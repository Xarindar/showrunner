import { ChevronDown } from "lucide-react";
import styles from "@/modules/settings/settings.module.css";
import { Card } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { PrintPricingForm, RetryPrintHandoff } from "@/modules/prints/pricing-form";
import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { localPrintFixturesEnabled } from "@/lib/prints/whcc";
import { printEditorEnvironment } from "@/lib/prints/editor";
import { hostedPrintSandboxEnabled } from "@/lib/prints/whcc";
import { publicPrintCollection } from "@/lib/prints/store";
import { WhccPanel } from "@/modules/prints/whcc-panel";
import { StudioAddressForm } from "@/modules/prints/studio-address-form";
import { getStudioPrintAddress } from "@/lib/prints/studio-settings";
import { shippingCountries } from "@/lib/prints/shipping-countries";
import { SettingsHeader } from "@/modules/settings/settings-nav";

export const dynamic = "force-dynamic";
export default async function WhccPage({ searchParams }: { searchParams: Promise<{ printDraft?: string; from?: string }> }) {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const [connection, live, pricing, studio, params, environment, catalog, pending] = await Promise.all([
    prisma.whccConnection.findUnique({ where: { siteId }, select: { revision: true, mocked: true } }),
    prisma.whccLiveConnection.findUnique({ where: { siteId }, select: { revision: true } }),
    prisma.printPricing.findUnique({ where: { siteId }, select: { revision: true, markupBps: true, normalizePrices: true } }),
    getStudioPrintAddress(siteId),
    searchParams,
    printEditorEnvironment(siteId),
    publicPrintCollection(siteId),
    prisma.order.findMany({
      where: { siteId, status: "PAID", printLabName: "WHCC", printLabHandoffAt: null },
      select: { id: true, orderNumber: true },
      take: 100,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }]
    })
  ]);
  const orderStatus = hostedPrintSandboxEnabled(siteId) || environment === "test" ? "Test mode. Customers can’t place print orders." :
    environment !== "live" ? "Print orders are off. Connect live WHCC or ask support to check the connection." :
    !catalog.checkoutEnabled ? "Print orders are off. Connect a live checkout account in Payments." :
    !catalog.artworks.some(photo => photo.options.length) ? "Print orders are off. Publish a photo with print options." :
    "Live print checkout is enabled.";
  const draftPath = typeof params.printDraft === "string" && /^[\w-]{1,64}$/.test(params.printDraft)
    ? `/admin/modules/${params.from === "content" ? "content/prints" : "products/photos"}/${params.printDraft}`
    : null;
  return (
    <div className="stack">
      <SettingsHeader title="Print orders" />
      <div className={styles.editor}>
        <WhccPanel connection={connection} liveRevision={live?.revision ?? 0} fixtures={localPrintFixturesEnabled()} orderStatus={orderStatus} />
        <details className="ui-disclosure">
          <summary><span>Studio shipping address</span><ChevronDown size={16} className="ui-disclosure-caret" aria-hidden="true" /></summary>
          <div className="stack">
            <p>Use this address when you order prints for yourself from Media.</p>
            <StudioAddressForm address={studio.address} revision={studio.revision} countries={shippingCountries} />
          </div>
        </details>
        <Card as="section" aria-labelledby="whcc-default-markup" bodyClassName="stack">
          <h2 id="whcc-default-markup">Default markup</h2>
          <PrintPricingForm revision={pricing?.revision ?? 0} markup={pricing?.markupBps ?? null} normalizePrices={pricing?.normalizePrices} />
          {draftPath && <div><ButtonLink href={draftPath} variant="secondary">Back to print draft</ButtonLink></div>}
        </Card>
      </div>
      {pending.length > 0 && (
        <section aria-labelledby="whcc-handoff" className="ui-data-table-shell">
          <header className="ui-data-table-titlebar"><h2 id="whcc-handoff">Paid orders awaiting WHCC</h2></header>
          <Table aria-label="Paid orders awaiting WHCC" tableClassName="ui-data-table">
            <thead><tr><th scope="col">Order</th><th scope="col">Actions</th></tr></thead>
            <tbody>{pending.map(order => (
              <tr key={order.id}><td>{order.orderNumber}</td><td><RetryPrintHandoff orderId={order.id} /></td></tr>
            ))}</tbody>
          </Table>
        </section>
      )}
    </div>
  );
}
