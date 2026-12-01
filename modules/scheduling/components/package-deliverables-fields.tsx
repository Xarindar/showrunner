"use client";

import { Field, Input } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { packageFieldNames, type PackageField, type PackageDeliverables } from "@/lib/scheduling/package-fields";
import styles from "./package-deliverables-fields.module.css";

export function PackageDeliverablesFields({ value = {}, onChange, fields = [...packageFieldNames], readOnly = false }: {
  value?: PackageDeliverables; onChange: (value: PackageDeliverables | undefined) => void; fields?: PackageField[]; readOnly?: boolean;
}) {
  return <>{([["locations", "Locations"], ["outfitChanges", "Outfit changes"], ["finalPhotos", "Final photos"]] as const).filter(([key]) => fields.includes(key)).map(([key, label]) => {
    const update = (count: number | null | undefined) => {
      const next = { ...value };
      if (count === undefined) delete next[key]; else next[key] = count;
      onChange(Object.keys(next).length ? next : undefined);
    };
    return <div className={styles.allowance} key={key}>
      <Field label={label}><Input type="number" inputMode="numeric" min="0" max="10000" step="1" disabled={value[key] === null} readOnly={readOnly}
        value={value[key] ?? ""} placeholder={value[key] === null ? "Unlimited" : readOnly ? "Not specified" : ""} onChange={event => update(event.currentTarget.value === "" ? undefined : event.currentTarget.valueAsNumber)} /></Field>
      <Switch label="Unlimited" aria-label={`Unlimited ${label.toLowerCase()}`} variant="inline" disabled={readOnly} checked={value[key] === null} onChange={event => update(event.target.checked ? null : undefined)} />
    </div>;
  })}</>;
}
