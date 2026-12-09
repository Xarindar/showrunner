import { Card } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { PrintPricingForm } from "@/modules/prints/pricing-form";
import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { localPrintFixturesEnabled } from "@/lib/prints/whcc";
import { WhccPanel } from "@/modules/prints/whcc-panel";
import { SettingsNav } from "@/modules/settings/settings-nav";
import { WhccProductsView, type WhccProductParams } from "@/modules/products/whcc-products-view";
export const dynamic = "force-dynamic";
export default async function WhccPage({ searchParams }: { searchParams: Promise<WhccProductParams & { printDraft?: string; from?: string }> }) {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const [connection, live, pricing, params] = await Promise.all([
    prisma.whccConnection.findUnique({ where: { siteId }, select: { revision: true, mocked: true } }),
    prisma.whccLiveConnection.findUnique({ where: { siteId }, select: { revision: true } }),
    prisma.printPricing.findUnique({ where: { siteId }, select: { revision: true, markupBps: true } }),
    searchParams,
  ]);
  const draftPath = typeof params.printDraft === "string" && /^[\w-]{1,64}$/.test(params.printDraft)
    ? `/admin/modules/${params.from === "content" ? "content/prints" : "products/photos"}/${params.printDraft}`
    : null;
  return (
    <div className="stack">
      <header className="page-header"><h1>WHCC</h1></header>
      <div className="admin-settings-layout">
        <SettingsNav active="whcc" />
        <div className="stack">
          {!params.ref && <WhccPanel connection={connection} liveRevision={live?.revision ?? 0} fixtures={localPrintFixturesEnabled()} />}
          {!params.ref && <Card as="section" aria-labelledby="whcc-default-markup" bodyClassName="stack">
            <h2 id="whcc-default-markup">Default markup</h2>
            <PrintPricingForm revision={pricing?.revision ?? 0} markup={pricing?.markupBps ?? null} />
            {draftPath && <div><ButtonLink href={draftPath} variant="secondary">Back to print draft</ButtonLink></div>}
          </Card>}
          <WhccProductsView siteId={siteId} params={params} />
        </div>
      </div>
    </div>
  );
}
