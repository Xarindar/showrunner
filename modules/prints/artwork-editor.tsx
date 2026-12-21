"use client";

import { useActionState, useState } from "react";
import Image from "next/image";
import { Pencil, Plus, Search, X } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notification } from "@/components/ui/notifications";
import { Pagination } from "@/components/ui/pagination";
import { ResponsiveTableFrame } from "@/components/ui/responsive-table";
import { useCatalogTablePagination } from "@/modules/scheduling/components/use-catalog-table-pagination";
import { printProduct } from "@/clients/print-preview/catalog";
import { createPrintCategory, movePrintArtwork } from "./actions";
import type { PrintOption } from "@/lib/prints/validation";
import styles from "./prints.module.css";

export type PrintPhoto = { id: string; mediaAssetId: string; title: string; sortOrder: number; published: boolean; options: PrintOption[]; revision: number; categoryId: string | null };
export type PrintCategory = { id: string; name: string };

export function ArtworkEditor({ offers, categories, hasPhotos, productModule }: {
  offers: PrintPhoto[];
  categories: PrintCategory[];
  hasPhotos: boolean;
  productModule: boolean;
}) {
  const [orderState, move, moving] = useActionState(movePrintArtwork, {});
  const [categoryState, addCategory, creating] = useActionState(createPrintCategory, {});
  const [search, setSearch] = useState("");
  const categoryName = (id: string | null) => categories.find(category => category.id === id)?.name || "Uncategorized";
  const query = search.trim().toLowerCase();
  const filtered = offers.filter(offer => `${offer.title} ${categoryName(offer.categoryId)}`.toLowerCase().includes(query));
  const pagination = useCatalogTablePagination(filtered.length);
  const sequence = JSON.stringify(offers.map(offer => [offer.id, offer.revision]));
  const editorPath = productModule ? "/admin/modules/products/photos" : "/admin/modules/content/prints";

  return <>
    {categoryState.message && <Notification eventKey={categoryState}>{categoryState.message}</Notification>}
    {categoryState.error && <Notification tone="danger" eventKey={categoryState}>{categoryState.error}</Notification>}
    {orderState.message && <Notification eventKey={orderState}>{orderState.message}</Notification>}
    {orderState.error && <Notification tone="danger" eventKey={orderState}>{orderState.error}</Notification>}
    {!productModule && <details className="product-editor-advanced">
      <summary>Add category</summary>
      <form action={addCategory} className={styles.form}>
        <Field label="Category name"><Input name="name" maxLength={80} required /></Field>
        <Button type="submit" disabled={creating}>{creating ? "Creating…" : "Create category"}</Button>
      </form>
    </details>}
    {!productModule && categories.length > 0 && <section className="ui-section-card" aria-labelledby="print-gallery-covers">
      <div className="ui-section-header"><h2 id="print-gallery-covers">Gallery covers</h2></div>
      <div className="ui-section-body ui-inline-actions">
        {categories.map(category => <ButtonLink key={category.id} variant="secondary"
          href={`/admin/modules/content/prints/categories/${encodeURIComponent(category.id)}`}>{category.name}</ButtonLink>)}
      </div>
    </section>}
    <section data-viewport-table className="service-catalog-folder-panel" aria-labelledby="print-photos-title">
      <div className="catalog-board-header">
        <div>
          <h2 id="print-photos-title">Print photos</h2>
          <p>{filtered.length ? `${pagination.startIndex + 1}–${pagination.endIndex}` : "0"} of {filtered.length} photos</p>
        </div>
        <div className="catalog-board-actions">
          <ButtonLink href={`${editorPath}/new`} size="sm"><Plus size={15} /> New photo</ButtonLink>
        </div>
      </div>
      <div className="ui-table-filter-bar catalog-board-filters">
        <div className="ui-table-filter-search" role="search">
          <label className="ui-sr-only" htmlFor="print-photo-search">Search photo or category</label>
          <span className="ui-table-filter-input"><Search aria-hidden="true" size={15} />
            <input id="print-photo-search" placeholder="Search photo or category" value={search} onChange={event => { setSearch(event.currentTarget.value); pagination.firstPage(); }} />
          </span>
          {search && <Button size="sm" variant="ghost" onClick={() => { setSearch(""); pagination.firstPage(); }}><X size={15} /> Reset</Button>}
        </div>
      </div>
      <ResponsiveTableFrame mobileLayout="columns" aria-label="Print photos" className="catalog-table-scroll catalog-viewport-table service-desktop-table" role="region" tabIndex={0}>
        <table className="catalog-product-table ui-data-table">
          <thead><tr><th data-mobile-column scope="col">Photo</th><th data-mobile-column scope="col">Status</th><th scope="col">Category</th><th scope="col">Formats</th><th data-mobile-column scope="col">Actions</th></tr></thead>
          <tbody>
            {filtered.slice(pagination.startIndex, pagination.endIndex).map(offer => {
              const edit = <ButtonLink href={`${editorPath}/${offer.id}`} size="sm" variant="secondary" aria-label={`Edit ${offer.title}`}><Pencil size={15} aria-hidden="true" /></ButtonLink>;
              return <tr key={offer.id}>
                <td data-mobile-column><div className={styles.photoCell}>
                  <Image unoptimized width={48} height={48} src={`/api/media/assets/${encodeURIComponent(offer.mediaAssetId)}?variant=CARD`} alt="" />
                  <strong>{offer.title}</strong>
                </div></td>
                <td data-mobile-column><span className={offer.published ? "ui-badge ui-badge-success" : "ui-badge"}>{offer.id.startsWith("print-sandbox-") ? "Test sample" : offer.published ? "Published" : "Draft"}</span></td>
                <td>{categoryName(offer.categoryId)}</td>
                <td>{new Set(offer.options.map(option => printProduct(option).id)).size}</td>
                <td data-mobile-column>{productModule ? edit : <form action={move} className="ui-inline-actions">
                  <input type="hidden" name="sequence" value={sequence} /><input type="hidden" name="id" value={offer.id} />
                  <Button type="submit" size="sm" variant="ghost" name="direction" value="earlier" disabled={moving || offers[0]?.id === offer.id} aria-label={`Move ${offer.title} earlier`}>↑</Button>
                  <Button type="submit" size="sm" variant="ghost" name="direction" value="later" disabled={moving || offers.at(-1)?.id === offer.id} aria-label={`Move ${offer.title} later`}>↓</Button>
                  {edit}
                </form>}</td>
              </tr>;
            })}
            {!filtered.length && <tr><td colSpan={5}>{query ? "No photos match this search." : hasPhotos ? "Choose a photo to start selling prints." : "Upload a photo to start selling prints."}</td></tr>}
          </tbody>
        </table>
      </ResponsiveTableFrame>
      <Pagination onPageSizeChange={pagination.resizePage} className="catalog-table-pagination" label="Print photo pages" onNext={pagination.nextPage} onPrevious={pagination.previousPage} page={pagination.currentPage} pageCount={pagination.pageCount} />
    </section>
  </>;
}
