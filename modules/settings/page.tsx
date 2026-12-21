import { Notification } from "@/components/ui/notifications";
import { Field, Input, Select } from "@/components/ui/field";
import { MediaVariantType } from "@prisma/client";
import { dataScopePresets, parseDataScopeConfig, requireAdmin, scopableModules } from "@/lib/auth";
import { listSiteApiKeys } from "@/lib/embed/keys";
import { EMBED_SCOPES } from "@/lib/embed/scopes";
import { enumLabel } from "@/lib/format";
import { isMediaUploadDriverConfigured, mediaAssetDisplayUrl, mediaAssetIdFromUrl } from "@/lib/media";
import { prisma } from "@/lib/prisma";
import { isRequiredModule, moduleRegistry } from "@/shell/modules";
import { getSiteSettings, type SiteSettingsWithModules } from "@/lib/site";
import { emailBrandProfiles } from "@/lib/email/brand-profiles";
import { publicEmailImage } from "@/lib/email/customer-brand";
import {
  attachEmailHeaderLogoAction,
  attachSiteLogoAction,
  createSiteApiKeyAction,
  removeSiteLogoAction,
  removeEmailHeaderLogoAction,
  revokeSiteApiKeyAction,
  updateSettingsAction,
  updateSiteApiKeyOriginsAction,
  uploadSiteLogoAction } from "./actions";
import { Button, ButtonLink, Card, EqualGrid, Switch, type AssetPickerAsset } from "@/components/ui";
import { LogoSettings } from "./business-settings";
import { SettingsHeader } from "./settings-nav";
import { getSessionExtraPrices } from "@/lib/scheduling/extra-pricing";
import { PrintPricingForm } from "@/modules/prints/pricing-form";
import { SettingsList } from "./settings-list";
import styles from "./settings.module.css";
import { ThemeMediaSettings } from "./theme-media-settings";

export const dynamic = "force-dynamic";

const titles = {
  business: "Business details", logos: "Logos", theme: "Appearance", storage: "Media storage",
  tools: "Sidebar tools", access: "Record access", analytics: "Analytics and privacy",
  developer: "Developer settings", pricing: "Print pricing"
};

type Section = keyof typeof titles;
type SettingsPageProps = { searchParams: Promise<{ section?: string; saved?: string; error?: string }> };

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  await requireAdmin("settings:update");
  const [params, settings] = await Promise.all([searchParams, getSiteSettings()]);
  const section = typeof params.section === "string" && Object.hasOwn(titles, params.section)
    ? params.section as Section : undefined;
  const hasAccessSettings = scopableModules().length > 0;
  const active = section === "access" && !hasAccessSettings ? undefined : section;
  return (
    <div className="stack">
      <SettingsHeader title={active && titles[active]} />
      {params.saved && <Notification queryKey="saved">Settings saved.</Notification>}
      {params.error && <Notification tone="danger" queryKey="error">{params.error}</Notification>}
      {active ? (
        <div className={styles.editor} key={active}>
          <SettingsEditor section={active} settings={settings} />
        </div>
      ) : <SettingsList businessName={settings.businessName} contactEmail={settings.contactEmail}
        showExtras={settings.enabledModuleIds.includes("portfolio") || (await getSessionExtraPrices(settings)).length > 0} hasAccessSettings={hasAccessSettings} />}
    </div>
  );
}

async function SettingsEditor({ section, settings }: { section: Section; settings: SiteSettingsWithModules }) {
  if (section === "logos") return <Logos settings={settings} />;
  if (section === "developer") return <DeveloperSettings siteId={settings.siteId} />;
  if (section === "pricing") {
    const pricing = await prisma.printPricing.findUnique({
      where: { siteId: settings.siteId }, select: { revision: true, markupBps: true, normalizePrices: true }
    });
    return <Card bodyClassName="stack">
      <p className={styles.hint}>Markup is the percentage you add to the print lab’s cost. It doesn’t change fixed prices.</p>
      <PrintPricingForm revision={pricing?.revision ?? 0} markup={pricing?.markupBps ?? null} normalizePrices={pricing?.normalizePrices} />
    </Card>;
  }
  const managed = section === "business" && settings.enabledModuleIds.includes("content");
  return (
    <form action={updateSettingsAction} className="stack">
      <input type="hidden" name="section" value={section} />
      {section === "business" && <Card bodyClassName="stack">
        {managed ? <>
          <div><h2>{settings.businessName}</h2><p>{settings.contactEmail}</p></div>
          <ButtonLink href="/admin/modules/content?section=business-info">Edit business details in Content</ButtonLink>
        </> : <>
          <Field label="Business name"><Input name="businessName" defaultValue={settings.businessName} required /></Field>
          <Field label="Contact email"><Input name="contactEmail" type="email" defaultValue={settings.contactEmail} required /></Field>
        </>}
      </Card>}
      {(section === "theme" || section === "storage") && <ThemeMediaSettings settings={settings} section={section} />}
      {section === "analytics" && <Card bodyClassName="stack">
        <Field label="Keep analytics data for (days)" hint="Choose 30 to 3,650 days.">
          <Input name="analyticsRetentionDays" type="number" min="30" max="3650" required defaultValue={settings.analyticsRetentionDays} />
        </Field>
        <Field label="Google Analytics measurement ID"><Input name="ga4MeasurementId" defaultValue={settings.ga4MeasurementId} placeholder="G-XXXXXXXXXX" /></Field>
        <Field label="Google Ads tag ID"><Input name="googleAdsTagId" defaultValue={settings.googleAdsTagId} placeholder="AW-XXXXXXXXX" /></Field>
        <Field label="Meta Pixel ID"><Input name="metaPixelId" defaultValue={settings.metaPixelId} placeholder="123456789012345" /></Field>
        <Field label="Google Search Console verification"><Input name="searchConsoleVerification" defaultValue={settings.searchConsoleVerification} /></Field>
      </Card>}
      {section === "tools" && <>
        <p className={styles.hint}>Turning off a tool removes it from the sidebar and blocks access to its pages.</p>
        <div className={styles.list}>
          {moduleRegistry.filter(module => module.status === "active").map(module => {
            const required = isRequiredModule(module.id);
            return <Switch key={module.id} className={styles.tool} variant="inline" label={module.label}
              description={required ? "Required" : undefined} name="enabledModules" value={module.id}
              defaultChecked={required || settings.enabledModuleIds.includes(module.id)} disabled={required} />;
          })}
        </div>
      </>}
      {section === "access" && <AccessSettings settings={settings} />}
      {!managed && <div className="module-modal-actions"><Button type="submit">Save changes</Button></div>}
    </form>
  );
}

function AccessSettings({ settings }: { settings: SiteSettingsWithModules }) {
  const config = parseDataScopeConfig(settings.dataScopeConfig);
  return <>
    <Field label="Who can see records?" hint="Choosing a preset replaces all the choices below when you save.">
      <Select name="dataScopePreset" defaultValue="custom">
        <option value="custom">Use the choices below</option>
        {dataScopePresets.map(preset => <option key={preset} value={preset}>
          {preset === "single-person" ? "All records for these roles" : "Own records for these roles"}
        </option>)}
      </Select>
    </Field>
    <div className={styles.list}>
      {scopableModules().map(module => <section className={styles.scope} key={module.id}>
        <h2>{module.label}</h2>
        {module.scopableRoles.map(role => <label className={styles.role} key={role}>
          <span>{enumLabel(role)}</span>
          <Select aria-label={`${module.label} – ${enumLabel(role)}`} name={`dataScope:${module.id}:${role}`} defaultValue={config[module.id]?.[role] || "OWN"}>
            <option value="OWN">Own records</option>
            <option value="ALL">All records</option>
          </Select>
        </label>)}
      </section>)}
    </div>
  </>;
}

async function Logos({ settings }: { settings: SiteSettingsWithModules }) {
  const currentLogoAssetId = mediaAssetIdFromUrl(settings.logoImageUrl);
  const [logoAssets, currentLogoAsset, emailLogos] = await Promise.all([
    prisma.mediaAsset.findMany({
      where: { siteId: settings.siteId, deletedAt: null, isPrivate: false },
      orderBy: { createdAt: "desc" },
      take: 40
    }),
    currentLogoAssetId
      ? prisma.mediaAsset.findFirst({
          where: { id: currentLogoAssetId, siteId: settings.siteId, deletedAt: null, isPrivate: false },
          select: { alt: true, driver: true, filename: true, id: true, isPrivate: true, key: true, storageProviderId: true, url: true }
        })
      : Promise.resolve(null),
    prisma.emailHeaderLogo.findMany({
      where: { siteId: settings.siteId, mediaAsset: { ...publicEmailImage, siteId: settings.siteId } },
      include: { mediaAsset: true }
    })
  ]);
  const logoAssetOptions: AssetPickerAsset[] = logoAssets.map((asset) => ({
    alt: asset.alt || asset.filename,
    filename: asset.filename,
    id: asset.id,
    thumbnailUrl: mediaAssetDisplayUrl(asset, MediaVariantType.CARD)
  }));
  const logoUrl = currentLogoAssetId
    ? currentLogoAsset
      ? mediaAssetDisplayUrl(currentLogoAsset, MediaVariantType.FULL)
      : ""
    : settings.logoImageUrl;
  const activeLogo = logoUrl
    ? {
        alt: currentLogoAsset?.alt || `${settings.businessName} logo`,
        url: logoUrl
      }
    : null;
  const logoUploadFormId = "settings-logo-upload-form";
  const logoAttachFormId = "settings-logo-attach-form";
  const logoRemoveFormId = "settings-logo-remove-form";
  const emailLogoFields = emailBrandProfiles(settings).map(brand => {
    const asset = emailLogos.find(logo => logo.profile === brand.key)?.mediaAsset;
    const formId = `settings-email-logo-${brand.key}`;
    return {
      ...brand, formId,
      logo: asset ? { url: mediaAssetDisplayUrl(asset, MediaVariantType.FULL), alt: asset.alt || `${brand.name} logo` } : null
    };
  });

  return <div className="stack">
    <LogoSettings
      attachFormId={logoAttachFormId}
      canUploadLogo={isMediaUploadDriverConfigured(settings.mediaDriver)}
      emailLogoFields={emailLogoFields}
      logo={activeLogo}
      logoAssets={logoAssetOptions}
      removeFormId={logoRemoveFormId}
      uploadFormId={logoUploadFormId}
      businessName={settings.businessName}
    />
    <div hidden>
      <form action={uploadSiteLogoAction} id={logoUploadFormId} />
      <form action={attachSiteLogoAction} id={logoAttachFormId} />
      <form action={removeSiteLogoAction} id={logoRemoveFormId} />
      {emailLogoFields.map(({ key, formId }) => (
        <div key={key}>
          <form action={attachEmailHeaderLogoAction.bind(null, key)} id={formId} />
          <form action={removeEmailHeaderLogoAction.bind(null, key)} id={`${formId}-remove`} />
        </div>
      ))}
    </div>
  </div>;
}

async function DeveloperSettings({ siteId }: { siteId: string }) {
  const apiKeys = await listSiteApiKeys(siteId);
  return (
      <Card aria-label="Embeds and public API" as="section" minHeight="none" bodyClassName="form-grid">
        <h2>Embeds and public API</h2>

        {apiKeys.length ?
        <div className="foundation-list">
            {apiKeys.map((key) =>
          <div className="subpanel form-grid" key={key.id}>
                <EqualGrid>
                  <div>
                    <strong>{key.name || "Untitled key"}</strong>
                    <small className="ui-zero">
                      <code>{key.publicKey}</code>
                    </small>
                    <small className="ui-zero">
                      Scopes: {key.scopes.length ? key.scopes.join(", ") : "none"} · Last used:{" "}
                      {key.lastUsedAt ? key.lastUsedAt.toISOString().slice(0, 10) : "never"}
                    </small>
                    <small className="ui-zero">
                      Server-to-server without Origin: {key.allowServerToServer ? "allowed" : "blocked"}
                    </small>
                  </div>
                  <div className="ui-zero">
                    <span className={key.enabled ? "ui-badge ui-badge-success" : "ui-badge ui-badge-warning"}>{key.enabled ? "Active" : "Revoked"}</span>
                    {key.enabled ?
                <form action={revokeSiteApiKeyAction} className="ui-field ui-zero">
                        <input type="hidden" name="keyId" value={key.id} />
                        <label htmlFor={`revoke-${key.id}`}>Type REVOKE</label>
                        <input id={`revoke-${key.id}`} name="confirmRevoke" placeholder="REVOKE" />
                        <Button type="submit" variant="secondary">Revoke</Button>
                      </form> :
                null}
                  </div>
                </EqualGrid>
                {key.enabled ?
            <form action={updateSiteApiKeyOriginsAction} className="ui-field">
                    <label htmlFor={`origins-${key.id}`}>Allowed origins (one per line)</label>
                    <textarea
                id={`origins-${key.id}`}
                name="allowedOrigins"
                rows={2}
                defaultValue={key.allowedOrigins.join("\n")}
                placeholder="https://clientsite.com" />

                    <input type="hidden" name="keyId" value={key.id} />
                    <Button type="submit" className="ui-zero" variant="secondary">Save origins</Button>
                  </form> :
            null}
              </div>
          )}
          </div> :

        <p className="ui-zero">No embed keys yet. Create one to start embedding widgets on another site.</p>
        }

        <form action={createSiteApiKeyAction} className="form-grid">
          <h3>Create an embed key</h3>
          <div className="ui-field">
            <label htmlFor="embedKeyName">Key name</label>
            <input id="embedKeyName" name="name" placeholder="Client marketing site" required />
          </div>
          <div className="ui-field">
            <label htmlFor="embedKeyOrigins">Allowed origins (one per line)</label>
            <textarea id="embedKeyOrigins" name="allowedOrigins" rows={3} placeholder="https://clientsite.com" />
            <small className="muted-text">
              Browser widgets need every site origin they load on. Originless server calls are blocked unless enabled below.
            </small>
          </div>
          <div className="module-toggle-row">
            <Switch aria-label="Allow server-to-server calls without Origin" name="allowServerToServer" />
            <span className="module-toggle-main">
              <strong>Allow server-to-server calls without Origin</strong>
              <small>Use only for deliberate backend integrations; browser widgets should rely on the origin allowlist.</small>
            </span>
          </div>
          <div className={styles.list}>
            {EMBED_SCOPES.map((scope) =>
            <Switch key={scope} className={styles.tool} variant="inline" label={scope}
              aria-label={`Enable ${scope} scope`} name="scopes" value={scope} defaultChecked={scope === "scheduling:read"} />
            )}
          </div>
          <Button type="submit">Create key</Button>
        </form>
      </Card>
  );
}
