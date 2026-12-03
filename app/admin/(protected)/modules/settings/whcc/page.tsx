import { Card } from "@/components/ui/card";
import { PrintPricingForm } from "@/modules/prints/pricing-form";
import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { localPrintFixturesEnabled } from "@/lib/prints/whcc";
import { WhccPanel } from "@/modules/prints/whcc-panel";
import { SettingsNav } from "@/modules/settings/settings-nav";
export const dynamic = "force-dynamic";
export default async function WhccPage() {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const [connection, live, pricing] = await Promise.all([
    prisma.whccConnection.findUnique({ where: { siteId }, select: { revision: true, mocked: true } }),
    prisma.whccLiveConnection.findUnique({ where: { siteId }, select: { revision: true } }),
    prisma.printPricing.findUnique({ where: { siteId }, select: { revision: true, markupBps: true } })
  ]);
  return (
    <div className="stack">
      <header className="page-header"><h1>WHCC</h1></header>
      <div className="admin-settings-layout">
        <SettingsNav active="whcc" />
        <div className="stack">
          <WhccPanel connection={connection} liveRevision={live?.revision ?? 0} fixtures={localPrintFixturesEnabled()} />
          <Card as="section" aria-labelledby="whcc-default-markup" bodyClassName="stack">
            <h2 id="whcc-default-markup">Default markup</h2>
            <PrintPricingForm revision={pricing?.revision ?? 0} markup={pricing?.markupBps ?? null} />
          </Card>
        </div>
      </div>
    </div>
  );
}
