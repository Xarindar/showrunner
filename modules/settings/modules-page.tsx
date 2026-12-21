import { Notification } from "@/components/ui/notifications";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Card } from "@/components/ui/card";
import styles from "./settings.module.css";
import { getClientStatusSettings } from "@/lib/clients/configuration";
import { requireAdmin } from "@/lib/auth";
import { getClientVipSettings } from "@/lib/clients/vip";
import { getSiteSettings } from "@/lib/site";
import { getSessionExtraPrices } from "@/lib/scheduling/extra-pricing";
import { updateClientStatusSettingsAction, updateClientVipSettingsAction, updateSessionExtraPricesAction } from "./actions";
import { SettingsHeader } from "./settings-nav";
import { ClientStatuses, VipSettings } from "./modules-settings-panel";

export const dynamic = "force-dynamic";

type SettingsModulesPageProps = {
  searchParams: Promise<{ error?: string; saved?: string; section?: string }>;
};

export default async function SettingsModulesPage({ searchParams }: SettingsModulesPageProps) {
  await requireAdmin("settings:update");
  const [{ error, saved, section }, settings] = await Promise.all([searchParams, getSiteSettings()]);
  const extras = section === "extras" || section === "downloads" ? await getSessionExtraPrices(settings) : [];
  const vip = section === "vip" ? await getClientVipSettings(settings.siteId) : null;
  const statuses = !extras.length && !vip ? await getClientStatusSettings(settings.siteId) : null;

  return (
    <div className="stack">
      <SettingsHeader title={extras.length ? "Session extras" : vip ? "VIP clients" : "Client statuses"} />
      <div className={styles.editor}>
        {saved === "statuses" && <Notification queryKey="saved">Client statuses saved.</Notification>}
        {saved === "clients-vip" && <Notification queryKey="saved">VIP settings saved.</Notification>}
        {saved === "extras" && <Notification queryKey="saved">Extra prices saved.</Notification>}
        {error && <Notification tone="danger" queryKey="error">{error}</Notification>}
        {extras.length > 0 && <Card as="form" action={updateSessionExtraPricesAction} bodyClassName="stack">
          <p className={styles.hint}>Prices are per item. Existing bookings and confirmed photo selections keep their original prices.</p>
          {extras.map(row => (
            <Field key={row.key + "-" + row.price} label={row.label + " (USD)"} hint={row.hint}>
              <input type="hidden" name="rate" value={row.key} />
              <input type="hidden" name={"original-" + row.key} value={row.price} />
              <Input name={row.key} type="number" inputMode="decimal" min={row.serviceId ? "0" : "0.01"}
                max={row.key === "gallery" ? "21474836.47" : "9999999.99"}
                step="0.01" defaultValue={(row.price / 100).toFixed(2)} required />
            </Field>
          ))}
          <div className="module-modal-actions"><Button type="submit">Save prices</Button></div>
        </Card>}
        {statuses && <ClientStatuses settings={statuses} action={updateClientStatusSettingsAction} />}
        {vip && <VipSettings settings={vip} action={updateClientVipSettingsAction} />}
      </div>
    </div>
  );
}
