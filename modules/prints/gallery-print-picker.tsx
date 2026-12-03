"use client";
import { useState } from "react";
import type { GalleryPrintView } from "@/lib/prints/store";
import { quotePrints, type PrintSelection } from "@/lib/prints/validation";
import { PrintWizard } from "@/clients/print-preview/print-wizard";
import styles from "./gallery-prints.module.css";

export function GalleryPrintPicker({ initialView, token, onExit }: { initialView: GalleryPrintView; token: string; onExit?: () => void }) {
  const [view, setView] = useState(initialView);
  const [rows, setRows] = useState<PrintSelection[]>(initialView.selections);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const endpoint = `/api/portfolio/proofs/${encodeURIComponent(token)}/prints`;
  const quote = quotePrints(view.options, view.allowances, rows, view.items.map(item => item.id));
  function add(itemId: string, optionId: string, kind: PrintSelection["kind"]) {
    setNotice(""); setError("");
    const existing = rows.find(row => row.itemId === itemId && row.optionId === optionId && row.kind === kind);
    const next = existing ? rows.map(row => row === existing ? { ...row, quantity: row.quantity + 1 } : row) : [...rows, { itemId, optionId, kind, quantity: 1 }];
    try { quotePrints(view.options, view.allowances, next, view.items.map(item => item.id)); setRows(next); return true; }
    catch { setError("No included prints remain for that option. You can choose a paid extra separately."); return false; }
  }
  async function save() {
    setPending(true); setNotice(""); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "X-Proof-Request": "1" }, body: JSON.stringify({ revision: view.revision, selections: rows }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save your prints.");
      setView(data); setRows(data.selections); setNotice("Print choices saved. Nothing has been ordered or charged.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save your prints."); }
    finally { setPending(false); }
  }
  async function reload() {
    setPending(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data) throw new Error(data?.error || "Prints are unavailable.");
      setView(data); setRows(data.selections);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reload prints."); }
    finally { setPending(false); }
  }
  const photos = view.items.map((item, index) => ({ id: item.id, title: item.title || `Photo ${index + 1}`, alt: item.altText || "Photo proof",
    imageUrl: `/api/portfolio/galleries/${encodeURIComponent(view.gallerySlug)}/media/${encodeURIComponent(item.id)}?access=${encodeURIComponent(token)}&variant=CARD`, options: view.options }));
  return <div className={styles.studio}><PrintWizard photos={photos} rows={rows} allowances={quote.remaining} onAdd={add}
    onRemove={(index: number) => { setRows(rows.filter((_, i) => i !== index)); setNotice(""); setError(""); }}
    onSave={save} onReload={reload} onExit={onExit} saving={pending} error={error} notice={notice} privateGallery packageLabel={view.packageLabel} /></div>;
}
