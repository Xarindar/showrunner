
"use client";

import { ArrowUpRight, Check, Images } from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import { useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useNotify } from "@/components/ui/notifications";
import canvas from "@/clients/print-preview/materials/canvas.webp";
import fineArt from "@/clients/print-preview/materials/fine-art.webp";
import framedPrint from "@/clients/print-preview/materials/framed-product.webp";
import metal from "@/clients/print-preview/materials/metal.webp";
import photoPrint from "@/clients/print-preview/materials/photo-product.webp";
import wood from "@/clients/print-preview/materials/wood.webp";
import { studioPrintStatusLabel } from "@/lib/prints/studio-print-details";
import { loadStudioPrintOrder, openStudioPrintEditor } from "./studio-order-actions";
import styles from "./studio-print.module.css";

const productImages: Partial<Record<string, StaticImageData>> = {
  "photo-print": photoPrint,
  "framed-print": framedPrint,
  "fine-art-print": fineArt,
  "gallery-wrap": canvas,
  "portrait-canvas": canvas,
  "metal-print": metal,
  "wood-print": wood,
};

type Setup = NonNullable<Awaited<ReturnType<typeof loadStudioPrintOrder>>["data"]>;

export function StudioPrintDialog({ assetId, filename, onClose }: { assetId: string; filename: string; onClose: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedRef, setSelectedRef] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const openingLock = useRef(false);
  const notify = useNotify();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await loadStudioPrintOrder(assetId);
        if (!active) return;
        if (result.data) setSetup(result.data);
        else {
          setLoadError(true);
          notify(result.error, "danger");
        }
      } catch {
        if (active) {
          setLoadError(true);
          notify("Could not load the WHCC print catalog. Try again.", "danger");
        }
      }
    }
    void load();
    return () => { active = false; };
  }, [assetId, loadAttempt, notify]);

  async function openEditor(ref: string) {
    if (openingLock.current) return;
    openingLock.current = true;
    setOpening(ref);
    let navigating = false;
    try {
      const result = await openStudioPrintEditor(assetId, ref);
      if (result.data === undefined) { notify(result.error, "danger"); return; }
      window.location.assign(result.data);
      navigating = true;
    } catch {
      notify("Could not open the WHCC editor. Try again.", "danger");
    } finally {
      if (!navigating) {
        openingLock.current = false;
        setOpening(null);
      }
    }
  }

  return <Modal open onClose={() => { if (!openingLock.current) onClose(); }} title="Order prints" className={styles.dialog}>
    <div className={styles.picker}>
      <p className={styles.filename}>{filename}</p>
      {!setup && (loadError
        ? <div><Button variant="secondary" onClick={() => { setLoadError(false); setLoadAttempt(loadAttempt + 1); }}>Try again</Button></div>
        : <p role="status">Loading WHCC print types…</p>)}
      {setup && !setup.enabled && <div className="stack">
        <p>Connect your live WHCC account to order your own prints.</p>
        <div><ButtonLink href="/admin/modules/settings/whcc">Open WHCC settings</ButtonLink></div>
      </div>}
      {setup?.enabled && <section className={styles.picker} aria-labelledby="studio-print-products">
        <div className={styles.pickerHeading}>
          <h3 id="studio-print-products">Choose a print type</h3>
          {setup.products.length > 0 && <p>Set the size, crop, finish, and quantity in WHCC.</p>}
        </div>
        {setup.products.length ? <form className={styles.picker} onSubmit={event => {
          event.preventDefault();
          if (selectedRef) void openEditor(selectedRef);
        }}>
          <fieldset className={styles.productGrid} aria-labelledby="studio-print-products" disabled={Boolean(opening)}>
            {setup.products.map(product => {
              const preview = Object.hasOwn(productImages, product.ref) ? productImages[product.ref] : undefined;
              return <label className={styles.product} key={product.ref} data-product={product.ref}>
                <span className={styles.productPhoto}>
                  {preview ? <Image src={preview} alt="" unoptimized /> : <Images aria-hidden="true" size={36} strokeWidth={1.25} />}
                </span>
                <span className={styles.productLabel}>
                  <span>{product.name}</span>
                  <input className="ui-sr-only" type="radio" name="studio-print-type" value={product.ref}
                    checked={selectedRef === product.ref} onChange={() => setSelectedRef(product.ref)} />
                  <span className={styles.productIndicator} aria-hidden="true"><Check size={12} strokeWidth={2} /></span>
                </span>
              </label>;
            })}
          </fieldset>
          <div className={styles.pickerActions}>
            <Button type="submit" disabled={!selectedRef || Boolean(opening)}>
              {opening ? "Opening WHCC..." : "Continue to WHCC"} <ArrowUpRight aria-hidden="true" size={14} />
            </Button>
          </div>
        </form> : <p>WHCC returned no photo print or wall art types for this account.</p>}
      </section>}
      {setup && setup.recent.length > 0 && <details>
        <summary>Recent orders for this image</summary>
        <ul className={styles.orders}>{setup.recent.map(order => <li key={order.id}>
          <div><strong>{order.title}</strong> · {studioPrintStatusLabel(order.status)}</div>
          <div><ButtonLink href={"/admin/modules/media/prints/" + order.id} variant="secondary">View order</ButtonLink></div>
        </li>)}</ul>
      </details>}
    </div>
  </Modal>;
}
