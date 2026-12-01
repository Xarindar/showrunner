"use client";

import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { desktopPayload, updateMobileOverrides, resolveMobilePayload } from "./mobile-overrides";
import { Fields, type Choice } from "./editor";
import { blockRegistry, type Field } from "./registry";
import type { ContentBlockConfig } from "./manifest";
import type { LinkOptions } from "./field-layout";
import styles from "./studio.module.css";

export const MobileContentEditing = createContext(false);

export function ContentFields(props: Parameters<typeof BaseContentFields>[0]) {
  const mobile = useContext(MobileContentEditing);
  const { value, onChange } = props;
  return <>
    {mobile && <div><p>Editing mobile only. Unchanged content uses desktop values.</p>{Array.isArray(value.mobileOverrides) && value.mobileOverrides.length > 0 && <Button type="button" variant="ghost" onClick={() => onChange({ ...value, mobileOverrides: [] })}>Use desktop content for this section</Button>}</div>}
    <BaseContentFields {...props} value={mobile ? resolveMobilePayload(value) : desktopPayload(value)} onChange={next => onChange(mobile ? { ...value, mobileOverrides: updateMobileOverrides(value, next) } : { ...next, mobileOverrides: value.mobileOverrides })} />
  </>;
}

function BaseContentFields({ block, value, onChange, ...props }: { block: ContentBlockConfig; value: Record<string, unknown>; onChange: (value: Record<string, unknown>) => void; canUpload: boolean; assetBaseUrl?: string; choices: Choice[]; linkOptions: LinkOptions }) {
  const photoOptions = { allowRandomPhotos: block.allowRandomPhotos };
  const fields = Object.fromEntries(Object.entries(blockRegistry[block.type].fields).filter(([key]) => block.editableFields.includes(key)));
  if (block.type === "showcase" && fields.items) fields.items = { ...fields.items, fields: { ...fields.items.fields, variant: { ...fields.items.fields!.variant, options: block.cardVariants || [] } } };
  if (block.type === "featured" && fields.items && !block.cardVariants) {
    fields.items = { ...fields.items, fields: Object.fromEntries(Object.entries(fields.items.fields!).filter(([key]) => key !== "layout")) };
  }
  if (!block.editorGroups) return <Fields {...props} {...photoOptions} headerId={block.type === "slideshow" ? block.id : undefined} fields={fields} value={value} onChange={onChange} prefix={block.id} fixedRows={block.fixedRows} limits={block.limits} minimums={block.minimums} />;
  return <>{block.editorGroups.map((group, index) => <details className={styles.contentGroup} key={index} open><summary>{group.label}</summary><div className={styles.groupFields}>{group.fields.map(item => {
    const [list, position, key] = item.path.split(".");
    const rows = value[list] as Record<string, unknown>[];
    const row = rows?.[Number(position)];
    if (!row || !fields[list]) return null;
    const rowFields = fields[list].fields!;
    const selectedFields: Record<string, Field> = key ? { [key]: { ...rowFields[key], label: item.label } } : Object.fromEntries(Object.entries(rowFields).filter(([name]) => name !== "caption"));
    return <Fields {...props} {...photoOptions} key={item.path} prefix={`${block.id}-${list}-${row.id}`} fixedRows fields={selectedFields} value={row} onChange={next => onChange({ ...value, [list]: rows.map((row, i) => i === Number(position) ? next : row) })} />;
  })}</div></details>)}</>;
}
