import { Notification } from "@/components/ui/notifications";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { SettingRow, SettingsCategory } from "@/components/ui/settings";
import { getClientStatusSettings } from "@/lib/clients/configuration";
import { requireAdmin } from "@/lib/auth";
import { getClientVipSettings } from "@/lib/clients/vip";
import { getSiteSettings } from "@/lib/site";
import { galleryPricing } from "@/lib/portfolio/download-pricing";
import { updateClientVipSettingsAction, updateGalleryDownloadPriceAction } from "./actions";
import { SettingsNav } from "./settings-nav";
import { ModulesSettingsPanel } from "./modules-settings-panel";

export const dynamic = "force-dynamic";

type SettingsModulesPageProps = {
  searchParams: Promise<{ error?: string; saved?: string }>;
};

export default async function SettingsModulesPage({ searchParams }: SettingsModulesPageProps) {
  await requireAdmin("settings:update");
  const [{ error, saved }, settings] = await Promise.all([searchParams, getSiteSettings()]);
  const [clientStatuses, vipSettings, downloads] = await Promise.all([
    getClientStatusSettings(settings.siteId),
    getClientVipSettings(settings.siteId),
    settings.enabledModuleIds.includes("portfolio") ? galleryPricing(settings.siteId) : null
  ]);

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>Module settings</h1>
          <p>Client, scheduling, commerce, and communication settings grouped by module and subcategory.</p>
        </div>
      </header>

      <div className="admin-settings-layout"><SettingsNav active="modules" /><div className="stack">
      {saved === "clients-vip" ? <Notification tone="success" queryKey="saved">Client module settings saved.</Notification> : null}
      {saved === "gallery-download-price" ? <Notification tone="success" queryKey="saved">Gallery download pricing saved.</Notification> : null}
      {error ? <Notification tone="danger" queryKey="error">{error}</Notification> : null}
      {downloads !== null ? <form action={updateGalleryDownloadPriceAction} className="ui-settings-surface ui-settings-form">
        <SettingsCategory title="Portfolio">
          <SettingRow title="Extra download price (USD)" description={downloads.service
            ? "Shared with the " + downloads.service.name + " booking add-on. Existing bookings and confirmed selections keep their original price."
            : "Applies to new selections in client session galleries. Confirmed selections keep their original price."}>
            <Input aria-label="Extra download price (USD)" name="extraDownloadPrice" type="number" inputMode="decimal" min="0.01" max={downloads.service ? "9999999.99" : "21474836.47"} step="0.01" defaultValue={(downloads.price / 100).toFixed(2)} required />
          </SettingRow>
        </SettingsCategory>
        <div className="ui-settings-footer"><Button type="submit">Save gallery pricing</Button></div>
      </form> : null}
      <ModulesSettingsPanel initialClientStatuses={clientStatuses} initialVipSettings={vipSettings} updateVipSettingsAction={updateClientVipSettingsAction} />
    </div></div>
    </div>
  );
}
