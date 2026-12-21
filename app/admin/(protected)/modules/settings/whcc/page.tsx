import { Card } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { PrintPricingForm } from "@/modules/prints/pricing-form";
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
import { SettingsNav } from "@/modules/settings/settings-nav";
import { WhccProductsView, type WhccProductParams } from "@/modules/products/whcc-products-view";
export const dynamic = "force-dynamic";
export default async function WhccPage({ searchParams }: { searchParams: Promise<WhccProductParams & { printDraft?: string; from?: string }> }) {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const [connection, live, pricing, studio, params, environment, catalog] = await Promise.all([
    prisma.whccConnection.findUnique({ where: { siteId }, select: { revision: true, mocked: true } }),
    prisma.whccLiveConnection.findUnique({ where: { siteId }, select: { revision: true } }),
    prisma.printPricing.findUnique({ where: { siteId }, select: { revision: true, markupBps: true, normalizePrices: true } }),
    getStudioPrintAddress(siteId),
    searchParams,
    printEditorEnvironment(siteId),
    publicPrintCollection(siteId),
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
      <header className="page-header"><h1>WHCC</h1></header>
      <div className="admin-settings-layout">
        <SettingsNav active="whcc" />
        <div className="stack">
          {!params.ref && <WhccPanel connection={connection} liveRevision={live?.revision ?? 0} fixtures={localPrintFixturesEnabled()} orderStatus={orderStatus} />}
          {!params.ref && <Card as="section" aria-labelledby="whcc-studio-address" bodyClassName="stack">
            <h2 id="whcc-studio-address">Studio shipping address</h2>
            <p>Showrunner offers this address when you order your own prints from Media.</p>
            <StudioAddressForm address={studio.address} revision={studio.revision} countries={shippingCountries} />
          </Card>}
          {!params.ref && <Card as="section" aria-labelledby="whcc-default-markup" bodyClassName="stack">
            <h2 id="whcc-default-markup">Default markup</h2>
            <PrintPricingForm revision={pricing?.revision ?? 0} markup={pricing?.markupBps ?? null} normalizePrices={pricing?.normalizePrices} />
            {draftPath && <div><ButtonLink href={draftPath} variant="secondary">Back to print draft</ButtonLink></div>}
          </Card>}
          <WhccProductsView siteId={siteId} params={params} />
        </div>
      </div>
    </div>
  );
}
