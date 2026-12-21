"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Save, Upload } from "lucide-react";
import { AssetPicker, type AssetPickerAsset } from "@/components/ui/asset-picker";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Notification } from "@/components/ui/notifications";
import { SelectMenu } from "@/components/ui/select-menu";
import { Switch } from "@/components/ui/switch";
import { formatMoney } from "@/lib/format";
import { retailCents } from "@/lib/prints/pricing";
import type { ArtworkDraft, PrintOption } from "@/lib/prints/validation";
import { printProduct } from "@/clients/print-preview/catalog";
import { AdminMobileHeaderSlot } from "@/shell/admin-mobile-header";
import studioStyles from "@/modules/scheduling/service-editor.module.css";
import { createPrintCategory, createProductPrintCategory, saveArtwork, saveProductArtwork, uploadPrintPhoto, type PrintActionState } from "./actions";
import type { PrintPhoto, PrintCategory } from "./artwork-editor";
import styles from "./prints.module.css";

export type PhotoFormat = { option: Omit<PrintOption, "priceCents">; costCents: number | null; fixedCents: number | null };
type PricingMode = "at-cost" | "markup" | "fixed";
type FormatPrice = { mode: PricingMode; fixedPrice: string };

export function ArtworkForm({ offer, draft, initialPhoto, catalog, categories, markup, normalizePrices, productModule, canManageSettings, canUpload }: {
  offer?: PrintPhoto;
  draft?: ArtworkDraft;
  initialPhoto: AssetPickerAsset | null;
  catalog: PhotoFormat[];
  categories: PrintCategory[];
  markup: number | null;
  normalizePrices?: boolean;
  productModule: boolean;
  canManageSettings: boolean;
  canUpload: boolean;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(productModule ? saveProductArtwork : saveArtwork, {});
  const formRef = useRef<HTMLFormElement>(null);
  const backHref = productModule ? "/admin/modules/products" : "/admin/modules/content/prints";
  const editorPath = productModule ? `${backHref}/photos` : backHref;
  const [asset, setAsset] = useState(initialPhoto);
  const [title, setTitle] = useState(draft?.title ?? offer?.title ?? "");
  const [heading, setHeading] = useState(draft?.title ?? offer?.title ?? "New photo");
  const [categoryId, setCategoryId] = useState((draft ? draft.categoryId : offer?.categoryId) ?? "");
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [addedCategories, setAddedCategories] = useState<PrintCategory[]>([]);
  const [categoryState, addCategory, categoryPending] = useActionState(async (previous: PrintActionState, form: FormData) => {
    const create = productModule ? createProductPrintCategory : createPrintCategory;
    const result = await create(previous, form);
    if (result.category) {
      const category = result.category;
      setAddedCategories(current => [...current, category]);
      setCategoryId(category.id);
      setCategoryOpen(false);
    }
    return result;
  }, {});
  const [published, setPublished] = useState(draft?.published ?? offer?.published ?? false);
  const [prices, setPrices] = useState<Record<string, FormatPrice>>({});
  const [selectedIds, setSelectedIds] = useState(() => new Set(
    draft?.selections.map(option => option.id) ?? offer?.options.map(option => option.id) ?? catalog.map(({ option }) => option.id)
  ));
  const categoryOptions = [...new Map([...categories, ...addedCategories].map(category => [category.id, category])).values()]
    .sort((left, right) => left.name.localeCompare(right.name));

  function choosePhoto(photo: AssetPickerAsset) {
    setAsset(photo);
    if (!title || title === (asset?.alt || asset?.filename || "").slice(0, 160)) {
      setTitle((photo.alt || photo.filename).slice(0, 160));
    }
  }

  function saveDraftForMarkup() {
    if (!formRef.current) return;
    const form = new FormData(formRef.current);
    form.set("intent", "markup-draft");
    startTransition(() => action(form));
  }

  useEffect(() => {
    if (state.id && state.markupDraft) {
      const params = new URLSearchParams({ printDraft: state.id, ...(productModule ? {} : { from: "content" }) });
      router.replace(`/admin/modules/settings/whcc?${params}#whcc-default-markup`);
    } else if (!offer && state.id && state.message) router.replace(`${editorPath}/${state.id}`);
  }, [editorPath, offer, productModule, router, state.id, state.markupDraft, state.message]);

  const formats = new Map<string, { label: string; options: PhotoFormat[] }>();
  const available = new Map(catalog.map(format => [format.option.id, format]));
  const choices = [...catalog, ...(offer?.options ?? []).filter(option => !available.has(option.id))
    .map(option => ({ option, costCents: null, fixedCents: option.priceCents }))];
  for (const choice of choices) {
    const product = printProduct(choice.option);
    const format = formats.get(product.id) ?? { label: product.name, options: [] };
    format.options.push(choice);
    formats.set(product.id, format);
  }
  const allSelected = catalog.length > 0 && catalog.every(({ option }) => selectedIds.has(option.id));
  const savedOptions = new Map(offer?.options.map(option => [option.id, option]));
  const draftSelections = new Map(draft?.selections.map(selection => [selection.id, selection]));
  const formatRows = [...formats].map(([id, format]) => {
    const selected = format.options.filter(({ option }) => selectedIds.has(option.id));
    const savedChoice = selected.find(({ option }) => savedOptions.has(option.id));
    const saved = savedChoice && savedOptions.get(savedChoice.option.id);
    const fixed = saved?.retailOverrideCents === undefined ? savedChoice?.fixedCents : saved.retailOverrideCents;
    const draftPrice = selected.map(({ option }) => draftSelections.get(option.id)).find(selection => selection?.mode);
    const price: FormatPrice = prices[id] ?? (draftPrice?.mode ? {
      mode: draftPrice.mode, fixedPrice: draftPrice.fixedPrice ?? "",
    } : {
      mode: typeof fixed === "number" ? "fixed" : saved?.retailMarkupBps === 0 || (!saved && markup === null) ? "at-cost" : "markup",
      fixedPrice: typeof fixed === "number" ? (fixed / 100).toFixed(2) : ""
    });
    return { id, ...format, selected, price, draftPrice };
  });
  const selections = formatRows.flatMap(({ id, selected, price, draftPrice }) => selected.map(({ option }) => ({
    id: option.id,
    ...(prices[id] || draftPrice || !savedOptions.has(option.id) ? price : {})
  })));
  const photoPreview = asset && (
    // eslint-disable-next-line @next/next/no-img-element -- Keep the authenticated preview's intrinsic proportions without guessing its dimensions.
    <img className={styles.photoPreview} src={asset.url || asset.thumbnailUrl} alt={asset.alt} />
  );

  return <div className={`${studioStyles.page} stack product-studio-page product-editor-page service-editor-page has-mobile-shell-header`}>
    <AdminMobileHeaderSlot backHref={backHref} title={heading} />
    <header className="page-header service-studio-header"><div className={studioStyles.heading}>
      <BackLink href={backHref} size="sm" variant="ghost"><ArrowLeft size={15} />{productModule ? "Products" : "Prints"}</BackLink>
      <h1>{heading}</h1>
      {offer && <span className={!draft && published ? "ui-badge ui-badge-success" : "ui-badge"}>{!draft && published ? "Published" : "Draft"}</span>}
    </div></header>
    {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
    {state.message && <Notification eventKey={state}>{state.message}</Notification>}
    {categoryState.error && <Notification tone="danger" eventKey={categoryState}>{categoryState.error}</Notification>}
    {categoryState.message && <Notification eventKey={categoryState}>{categoryState.message}</Notification>}
    <form id="print-photo-form" ref={formRef} className={styles.photoEditor} action={action} onReset={event => event.preventDefault()} aria-busy={pending}>
      <input type="hidden" name="artworkId" value={state.id || offer?.id || ""} />
      <input type="hidden" name="revision" value={state.revision ?? offer?.revision ?? 0} />
      <input type="hidden" name="mediaAssetId" value={asset?.id ?? ""} />
      <input type="hidden" name="selections" value={JSON.stringify(selections)} />
      <div className="product-studio-main">
        <section className="studio-panel ui-section-card" aria-labelledby="print-photo-heading">
          <div className="ui-section-header"><h2 id="print-photo-heading">Photo</h2></div>
          <div className={`ui-section-body ${styles.photoDetails}`}>
            {offer || state.id ? (
              <div className={styles.photoMedia}>{photoPreview || <span className="muted-text">Photo unavailable</span>}</div>
            ) : (
              <div className={styles.photoMedia}>
                <AssetPicker assets={[]} canUpload={canUpload} libraryPurpose="print-photo" singleUpload uploadAction={uploadPrintPhoto}
                  onSelectAsset={choosePhoto} onUploadedAssets={photos => { if (photos[0]) choosePhoto(photos[0]); }}
                  title={asset ? "Change print photo" : "Choose print photo"} confirmLabel="Use photo"
                  triggerClassName={asset ? styles.photoPreviewButton : "product-image-stage product-image-stage-trigger"}>
                  {photoPreview || <span className="studio-media-empty"><Upload aria-hidden="true" size={26} />{canUpload ? "Choose or upload photo" : "Choose photo"}</span>}
                </AssetPicker>
              </div>
            )}
            <div className={styles.photoFields}>
              <Field label="Title"><Input name="title" value={title} onChange={event => setTitle(event.target.value)}
                onBlur={event => setHeading(event.currentTarget.value.trim() || "New photo")} required maxLength={160} /></Field>
              <SelectMenu className="ui-select-field" id="print-category" label="Category" name="categoryId"
                value={categoryId} onValueChange={setCategoryId}
                options={[{ value: "", label: "Uncategorized" }, ...categoryOptions.map(category => ({ value: category.id, label: category.name }))]}
                addAction={{ label: "Add Category", onClick: () => setCategoryOpen(true) }} />
              {!productModule && <Field label="Storefront position" hint="Photographs appear in ascending order."><Input type="number" min="0" max="99999" name="sortOrder" defaultValue={draft?.sortOrder ?? offer?.sortOrder ?? 0} /></Field>}
              <Switch name="published" label="Publish in the print shop" checked={published} onChange={event => setPublished(event.target.checked)} />
            </div>
          </div>
        </section>
        <section className="studio-panel ui-section-card" aria-labelledby="print-format-heading">
          <div className="ui-section-header"><h2 id="print-format-heading">Print formats</h2>
            {formats.size > 0 && <div className="ui-inline-actions">
              <Button type="button" size="sm" variant="secondary" disabled={!catalog.length || allSelected}
                onClick={() => setSelectedIds(current => new Set([...current, ...available.keys()]))}>Enable all</Button>
              <Button type="button" size="sm" variant="secondary" disabled={!selectedIds.size}
                onClick={() => setSelectedIds(new Set())}>Clear all</Button>
            </div>}
          </div>
          <div className="ui-section-body">
            {formatRows.map(({ id, label, options, selected, price }) => {
              const enabled = selected.length > 0;
              const panelId = `print-format-price-${id}`;
              const fixed = price.mode === "fixed";
              const missingMarkup = price.mode === "markup" && markup === null;
              const dynamic = selected.some(({ option }) => option.dynamic);
              const costs = selected.map(choice => choice.costCents);
              const methodHint = missingMarkup
                ? (canManageSettings ? undefined : "No markup is set. Ask a settings administrator to set the default markup.")
                : `Lab cost ${displayRange(costs)}${dynamic ? " for the default configuration" : ""}`;
              const amount = displayRange(costs.map(costCents => retailCents({
                fixedCents: null, costCents, normalizePrices
              }, price.mode === "at-cost" ? 0 : markup)));
              return <div key={id} className={styles.formatCard} data-enabled={enabled}>
                <Switch label={label} checked={enabled} aria-controls={enabled ? panelId : undefined}
                  onChange={event => {
                    const checked = event.target.checked;
                    setSelectedIds(current => {
                      const next = new Set(current);
                      for (const { option } of options) {
                        if (checked) next.add(option.id);
                        else next.delete(option.id);
                      }
                      return next;
                    });
                  }} />
                {enabled && <div id={panelId} className={styles.formatPricing} role="group" aria-label={`${label} pricing`}>
                  <div className={styles.formatMethod}>
                    <Field label="Pricing method" hint={methodHint}>
                      <Select value={price.mode} onChange={event => {
                        const mode = event.target.value as PricingMode;
                        setPrices(current => ({ ...current, [id]: { ...price, mode } }));
                      }}>
                        <option value="at-cost">No markup</option>
                        <option value="markup">Default markup</option>
                        <option value="fixed">Fixed price</option>
                      </Select>
                    </Field>
                    {missingMarkup && canManageSettings && <Button type="button" onClick={saveDraftForMarkup} variant="ghost" size="sm"
                      className={styles.markupSettingsLink} disabled={pending}>No markup is set, set default markup in settings</Button>}
                  </div>
                  <Field label="Price (USD)" hint={fixed && dynamic ? "Base price for the standard configuration. Upgrades add the lab’s cost difference." : undefined}>
                    {fixed ? <Input key="fixed" type="number" min="0.01" max="10000" step="0.01" required value={price.fixedPrice} onChange={event => {
                      const fixedPrice = event.target.value;
                      setPrices(current => ({ ...current, [id]: { ...price, fixedPrice } }));
                    }} /> : <Input key="auto" className={styles.automaticPrice} readOnly value={amount} />}
                  </Field>
                </div>}
              </div>;
            })}
            {!formats.size && <p>Configure available print formats in WHCC Settings.</p>}
            {canManageSettings && (markup === null || !catalog.length) && <Link href="/admin/modules/settings/whcc">WHCC Settings</Link>}
          </div>
        </section>
      </div>
      <footer className={studioStyles.saveFooter}>
        <Button type="submit" disabled={pending || !asset || !selections.length}>
          <Save size={16} />{pending ? "Saving…" : "Save photo"}
        </Button>
      </footer>
    </form>
    <Modal className="service-preset-modal" open={categoryOpen} onClose={() => { if (!categoryPending) setCategoryOpen(false); }} title="Add Category">
      {categoryOpen && <form action={addCategory} className="service-preset-modal-body" onReset={event => event.preventDefault()}>
        <Field label="Category name"><Input name="name" maxLength={80} required autoFocus autoComplete="off" /></Field>
        <div className="module-modal-actions">
          <Button type="button" variant="ghost" disabled={categoryPending} onClick={() => setCategoryOpen(false)}>Cancel</Button>
          <Button type="submit" disabled={categoryPending}>{categoryPending ? "Adding…" : "Add Category"}</Button>
        </div>
      </form>}
    </Modal>
  </div>;
}

function displayRange(values: (number | null)[]) {
  const amounts = values.filter((value): value is number => value !== null);
  if (!amounts.length) return "Unavailable";
  const low = Math.min(...amounts), high = Math.max(...amounts);
  return low === high ? formatMoney(low) : `${formatMoney(low)}–${formatMoney(high)}`;
}
