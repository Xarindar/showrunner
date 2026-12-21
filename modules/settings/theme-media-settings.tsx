import { BrandColorInput, Card } from "@/components/ui";
import { normalizeThemePreset, themePresetOptions } from "@/lib/theme/tokens";

type ThemeMediaSettingsProps = {
  section: "theme" | "storage";
  settings: {
    mediaDriver: string;
    themePreset: string | null;
    themePrimary: string | null;
  };
};

const mediaDriverOptions = [
  { label: "Repo assets", value: "REPO" },
  { label: "Server asset folder", value: "SERVER_ASSETS" },
  { label: "Railway/S3 bucket", value: "S3" },
  { label: "Cloudflare R2 uploads", value: "R2" },
  { label: "Cloudflare Images", value: "CLOUDFLARE_IMAGES" }
];

export function ThemeMediaSettings({ settings, section }: ThemeMediaSettingsProps) {
  return (
    <Card bodyClassName="stack">
      {section === "theme" ? <>
        <p>These styles apply to your website, booking pages and client portal.</p>
        <BrandColorInput defaultValue={settings.themePrimary || "#116466"} id="themePrimary" name="themePrimary" />
        <div className="ui-field">
          <label htmlFor="themePreset">Style preset</label>
          <select id="themePreset" name="themePreset" defaultValue={normalizeThemePreset(settings.themePreset)}>
            {themePresetOptions.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </div>
      </> : (
        <div className="ui-field">
          <label htmlFor="mediaDriver">Store new uploads in</label>
          <select id="mediaDriver" name="mediaDriver" defaultValue={settings.mediaDriver}>
            {mediaDriverOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </Card>
  );
}
