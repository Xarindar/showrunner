"use client";
import { useActionState, useState } from "react";
import { preparePrint, startPrintPayment } from "./checkout-actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import styles from "./prints.module.css";
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fields = [
  ["name", "Name", "name"], ["email", "Email", "email"], ["addr1", "Street address", "address-line1"],
  ["addr2", "Apartment or suite (optional)", "address-line2"], ["city", "City", "address-level2"],
  ["state", "State or province", "address-level1"], ["zip", "Postal code", "postal-code"], ["country", "Country code", "country"],
];
export function ShippingQuote({ artworkId, optionId }: { artworkId: string; optionId: string }) {
  const [state, action, pending] = useActionState(preparePrint.bind(null, artworkId, optionId), {});
  const [paid, pay, opening] = useActionState(startPrintPayment.bind(null, state.quote?.id || ""), {});
  const [editing, setEditing] = useState(false);
  const q = editing || pending ? undefined : state.quote;
  return <div className={styles.form}>{q ? <>
    {q.previewUrl && <figure style={{ margin: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- WHCC supplies the rendered proof URL for this quote. */}
      <img alt="WHCC proof of your configured print" src={q.previewUrl} style={{ maxWidth: "100%", maxHeight: 400, objectFit: "contain" }} referrerPolicy="no-referrer" />
      <figcaption>WHCC print proof</figcaption>
    </figure>}
    <dl>{[["Print", q.subtotal], ["Shipping", q.shipping], ["Tax", q.tax], ["Total", q.subtotal + q.shipping + q.tax]].map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{format.format(Number(cents)/100)}</dd></div>)}</dl>
    {q.live ? <form action={pay}><Button disabled={opening}>Continue to payment</Button></form> : <p>Test quote</p>}
    {paid.error && <p role="alert">{paid.error}</p>}
    <Button variant="secondary" onClick={() => setEditing(true)}>Change shipping address</Button>
  </> : <form action={form => { setEditing(false); action(form); }} className={styles.form}>
    {fields.map(([key, label, auto]) => <Field key={key} label={label}><Input name={key} type={key === "email" ? "email" : "text"} autoComplete={auto} required={key !== "addr2"} defaultValue={key === "country" ? "US" : undefined} maxLength={key === "country" ? 2 : 100} /></Field>)}
    <p>WHCC uses your photograph and delivery address to prepare this quote.</p>
    <Button disabled={pending}>{pending ? "Calculating…" : "Calculate total"}</Button>
    {state.error && <p role="alert">{state.error}</p>}
  </form>}</div>;
}
