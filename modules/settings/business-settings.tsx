import NextImage from "next/image";
import { Upload, X } from "lucide-react";
import { AssetPicker, Button, type AssetPickerAsset } from "@/components/ui";

type Logo = { alt: string; url: string } | null;

type LogoSettingsProps = {
  attachFormId: string;
  canUploadLogo: boolean;
  logo: Logo;
  emailLogoFields: { key: string; name: string; formId: string; logo: Logo }[];
  logoAssets: AssetPickerAsset[];
  removeFormId: string;
  businessName: string;
  uploadFormId: string;
};

export function LogoSettings({
  attachFormId,
  canUploadLogo,
  emailLogoFields,
  logo,
  logoAssets,
  removeFormId,
  businessName,
  uploadFormId
}: LogoSettingsProps) {
  return (
    <section className="stack">
      <LogoField
        title="Site logo" logo={logo} alt={`${businessName} logo`} assets={logoAssets} canUpload={canUploadLogo}
        attachFormId={attachFormId} uploadFormId={uploadFormId} removeFormId={removeFormId}
        help="Upload a reusable logo or choose one from the media library."
      />
      {emailLogoFields.map(brand => (
        <LogoField
          key={brand.key}
          title={emailLogoFields.length > 1 ? `${brand.name} email header logo` : "Email header logo"}
          logo={brand.logo} alt={`${brand.name} logo`} assets={logoAssets} canUpload={canUploadLogo}
          attachFormId={brand.formId} uploadFormId={brand.formId} removeFormId={`${brand.formId}-remove`}
          help="Uses the site logo or business name when left empty."
        />
      ))}

    </section>
  );
}

function LogoField({ title, logo, alt, assets, canUpload, attachFormId, uploadFormId, removeFormId, help }: {
  title: string; logo: Logo; alt: string; assets: AssetPickerAsset[]; canUpload: boolean;
  attachFormId: string; uploadFormId: string; removeFormId: string; help: string;
}) {
  const logoAlt = logo?.alt || alt;
  return (
    <div className="ui-logo-field">
        <AssetPicker
          assets={assets}
          attachFormId={attachFormId}
          canUpload={canUpload}
          defaultAlt={logoAlt}

          title={title}
          triggerClassName={logo ? "ui-logo-picker-trigger has-logo" : "ui-logo-picker-trigger"}
          triggerHint={logo ? `Replace ${title}` : ""}
          uploadFormId={uploadFormId}
          uploadUnavailableMessage="Uploads are unavailable. Choose an existing image.">
          <span className="ui-logo-preview">
            {logo ? (
              <NextImage alt={logoAlt} fill sizes="160px" src={logo.url} unoptimized />
            ) : (
              <span className="ui-logo-preview-empty">
                <Upload aria-hidden="true" size={24} />
                <span>Pick an image</span>
              </span>
            )}
          </span>
        </AssetPicker>

        <div className="ui-logo-copy">
          <strong>{title}</strong>
          {!logo ? <small>{help}</small> : null}
        </div>

        {logo ? (
          <Button aria-label={`Remove ${title}`} form={removeFormId} size="sm" title={`Remove ${title}`} type="submit" variant="ghost">
            <X size={15} />
          </Button>
        ) : null}
    </div>
  );
}
