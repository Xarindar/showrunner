"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Notification } from "@/components/ui/notifications";
import { movePrintArtwork, saveArtwork } from "./actions";
import type { PrintOption } from "@/lib/prints/validation";
import { printProduct } from "@/clients/print-preview/catalog";
import styles from "./prints.module.css";

type Offer = { id: string; mediaAssetId: string; title: string; sortOrder: number; published: boolean; options: PrintOption[]; revision: number };
type Asset = { id: string; alt: string | null; filename: string };
function OfferForm({ offer, assets, catalog }: { offer?: Offer; assets: Asset[]; catalog: PrintOption[] }) {
  const [state, action, pending] = useActionState(saveArtwork, {});
  const [initialRevision] = useState(offer?.revision || 0);
  const choices = [...new Map([...(offer?.options || []), ...catalog].map(o => [o.id, o])).values()];
  const [options, setOptions] = useState<PrintOption[]>(offer?.options || []);
  const [assetId, setAssetId] = useState(offer?.mediaAssetId || assets[0]?.id || "");
  const [title, setTitle] = useState(offer?.title || "");
  const [published, setPublished] = useState(offer?.published || false);
  // Keep the configured controls aligned with the submitted options after action feedback.
  return <form action={action} className={styles.form} onReset={event => event.preventDefault()}>
    {state.error ? <Notification eventKey={state} tone="danger">{state.error}</Notification> : null}
    {state.message ? <Notification eventKey={state}>{state.message}</Notification> : null}
    <input type="hidden" name="id" value={state.id || offer?.id || ""} /><input type="hidden" name="revision" value={state.revision ?? initialRevision} />
    <input type="hidden" name="options" value={JSON.stringify(options)} />
    <Field label="Artwork" hint="Choose a photo with a generated preview in a public, published portfolio album.">
      <Select name="mediaAssetId" value={assetId} onChange={event => setAssetId(event.target.value)} required disabled={Boolean(offer || state.id)}>
        {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.alt || asset.filename}</option>)}
      </Select>
    </Field>
    {offer || state.id ? <input type="hidden" name="mediaAssetId" value={assetId} /> : null}
    {assetId ? <Image unoptimized width={600} height={400} className={styles.preview} src={`/api/media/assets/${encodeURIComponent(assetId)}?variant=CARD`} alt="Artwork preview" /> : null}
    <Field label="Title"><Input name="title" value={title} onChange={event => setTitle(event.target.value)} required maxLength={160} /></Field>
    <Field label="Storefront position" hint="Photographs appear in ascending order."><Input type="number" min="0" max="99999" name="sortOrder" defaultValue={offer?.sortOrder ?? 0} /></Field>
    <fieldset className={styles.form}><legend>Available products and options</legend>
      {[...new Set(choices.filter(item => !item.dynamic).map(item => printProduct(item).id))].map(product => {
        const group = choices.filter(item => !item.dynamic && printProduct(item).id === product);
        const selected = group.every(item => options.some(o => o.id === item.id));
        return <label key={product} className={styles.check}><input type="checkbox" checked={selected} onChange={() => setOptions(rows => [
          ...rows.filter(o => o.dynamic || printProduct(o).id !== product), ...(selected ? [] : group)
        ])} />All {printProduct(group[0]).name} sizes and finishes ({group.length})</label>;
      })}
      {choices.map(item => <label key={item.id} className={styles.check}><input type="checkbox" checked={options.some(o => o.id === item.id)} onChange={e => setOptions(rows => e.target.checked ? [...rows, item] : rows.filter(o => o.id !== item.id))} />
        {printProduct(item).name} · {item.dynamic ? "All current WHCC catalog options" : item.size + " · " + item.finish + " · $" + (item.priceCents/100).toFixed(2)}
      </label>)}
      {!choices.length && <p>Configure print options in <Link href="/admin/modules/products?view=whcc">Products</Link> before adding an artwork.</p>}
    </fieldset>
    <label className={styles.check}><input name="published" type="checkbox" checked={published} onChange={event => setPublished(event.target.checked)} /> Published on the public Prints page</label>
    <Button type="submit" disabled={pending || !assetId || !options.length}>{pending ? "Saving…" : "Save artwork"}</Button>
  </form>;
}

export function ArtworkEditor({ offers, assets, catalog }: { offers: Offer[]; assets: Asset[]; catalog: PrintOption[] }) {
  const [orderState, move, moving] = useActionState(movePrintArtwork, {});
  const sequence = JSON.stringify(offers.map(o => [o.id, o.revision]));
  const [editing, setEditing] = useState<Offer | "new" | null>(null);
  return <>
    <div className={styles.toolbar}><p>Choose photographs, set their storefront order, and assign options from Products.</p><Button onClick={() => setEditing("new")} disabled={!assets.length}>Add artwork</Button></div>

    {!assets.length ? <p>Add photographs to a public portfolio album before creating print offers.</p> : null}
    {orderState.message && <Notification eventKey={orderState}>{orderState.message}</Notification>}
    {orderState.error && <Notification tone="danger" eventKey={orderState}>{orderState.error}</Notification>}
    <div className={styles.collection}>{offers.map((offer, index) => <article key={offer.id}>
      <Image unoptimized width={600} height={400} className={styles.preview} src={`/api/media/assets/${encodeURIComponent(offer.mediaAssetId)}?variant=CARD`} alt={offer.title} />
      <h2>{offer.title}</h2><p>{offer.published ? "Published" : "Unpublished"} · {offer.options.length} print options</p>
      <form action={move} className="button-row">
        <input type="hidden" name="sequence" value={sequence} /><input type="hidden" name="id" value={offer.id} />
        <Button variant="ghost" name="direction" value="earlier" disabled={moving || index === 0} aria-label={`Move ${offer.title} earlier`}>Move earlier</Button>
        <Button variant="ghost" name="direction" value="later" disabled={moving || index === offers.length - 1} aria-label={`Move ${offer.title} later`}>Move later</Button>
      </form>
      <Button variant="secondary" disabled={moving} onClick={() => setEditing(offer)}>Edit {offer.title}</Button>
    </article>)}</div>
    <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add print artwork" : "Edit print artwork"} className={styles.dialog}>
      {editing ? <OfferForm key={editing === "new" ? "new" : editing.id} offer={editing === "new" ? undefined : offers.find(offer => offer.id === editing.id)} assets={assets} catalog={catalog} /> : null}
    </Modal>
  </>;
}
