import { ArrowLeft } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";

export function SettingsHeader({ title }: { title?: string }) {
  return (
    <header className="page-header">
      <div className="ui-inline-actions">
        {title && <ButtonLink href="/admin/modules/settings" variant="ghost" aria-label="Back to settings">
          <ArrowLeft aria-hidden="true" size={18} />
        </ButtonLink>}
        <h1>{title || "Settings"}</h1>
      </div>
    </header>
  );
}
