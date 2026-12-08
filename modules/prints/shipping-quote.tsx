"use client";
import { type ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import { preparePrint, startPrintPayment } from "./checkout-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { SkeletonLine } from "@/clients/print-preview/print-skeletons";
import "@/clients/print-preview/checkout-skeleton.css";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const regionCodes: Record<string, string[]> = {
  US: "AA AE AK AL AP AR AS AZ CA CO CT DC DE FL GA GU HI IA ID IL IN KS KY LA MA MD ME MI MN MO MP MS MT NC ND NE NH NJ NM NV NY OH OK OR PA PR RI SC SD TN TX UT VA VI VT WA WI WV WY".split(" "),
  CA: "AB BC MB NB NL NS NT NU ON PE QC SK YT".split(" "),
};
const fields = [
  ["name", "Name", "name"], ["email", "Email", "email"], ["phone", "Phone", "tel"],
  ["addr1", "Street address", "address-line1"],
  ["addr2", "Apartment or suite", "address-line2"],
];
export function ShippingQuote({ artworkId, optionId, printCount, countries, children }: {
  artworkId: string;
  optionId: string;
  printCount: number;
  countries: readonly { code: string; label: string }[];
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState(preparePrint.bind(null, artworkId, optionId), {});
  const [paid, pay, opening] = useActionState(startPrintPayment.bind(null, state.quote?.id || ""), {});
  const [editing, setEditing] = useState(false);
  const [country, setCountry] = useState("US");
  const regions = regionCodes[country];
  const q = editing || pending ? undefined : state.quote;
  const quoteId = q?.id;
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!quoteId) return;
    const heading = summaryHeading.current;
    heading?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 920px)").matches) heading?.scrollIntoView({ block: "start" });
  }, [quoteId]);
  return <div className={styles.checkoutLayout}>
    <section className={styles.checkoutDetails} aria-labelledby="shipping-details">
      <h2 id="shipping-details">Shipping details</h2>
      <form id="shipping-address" method="post" aria-busy={pending} className={styles.addressForm} onSubmit={event => {
        event.preventDefault();
        if (q || pending) return;
        const address = new FormData(event.currentTarget);
        setEditing(false);
        startTransition(() => action(address));
      }}>
        {fields.map(([key, label, auto]) => <Field key={key} label={label}><Input name={key} type={key === "email" || key === "phone" ? auto : "text"} autoComplete={auto} required={key !== "addr2" && key !== "phone"} readOnly={Boolean(q)} maxLength={key === "phone" ? 40 : 100} /></Field>)}
        <div className={styles.addressLocality}>
          <Field label="City"><Input name="city" autoComplete="address-level2" readOnly={Boolean(q)} maxLength={100} required /></Field>
          <Field label={country === "CA" ? "Province" : country === "US" ? "State" : "Region"}>
            {regions ? <Select key={country} name="state" autoComplete="address-level1" disabled={Boolean(q)} required defaultValue="">
              <option value="" disabled>—</option>
              {regions.map(code => <option key={code} value={code}>{code}</option>)}
            </Select> : <Input key={country} name="state" autoComplete="address-level1" readOnly={Boolean(q)} required maxLength={100} />}
          </Field>
          <Field label={country === "US" ? "ZIP" : "Postal code"}><Input name="zip" autoComplete="postal-code" readOnly={Boolean(q)} maxLength={100} required /></Field>
        </div>
        <Field label="Country"><Select name="country" autoComplete="country" value={country} disabled={Boolean(q)}
          onChange={event => setCountry(event.target.value)} required>
          {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
        </Select></Field>
      </form>
    </section>
    <section className={styles.checkoutSummary} aria-labelledby="shipping-summary" data-quoted={Boolean(q)} data-calculating={pending} aria-busy={pending}>
      <h2 id="shipping-summary" ref={summaryHeading} tabIndex={-1}>Order summary</h2>
      {children}
      {pending && <div className={styles.quoteSkeleton} aria-hidden="true">
        {printCount === 1 && <div className={`skeleton-block ${styles.proofSkeleton}`} />}
        <dl className={styles.totals}>
          {["Print", "Shipping", "Tax", "Total"].map(label =>
            <div key={label}><dt>{label}</dt><dd><SkeletonLine width="3.5rem" /></dd></div>
          )}
        </dl>
      </div>}
      {q ? <>
        {q.previewUrl && <figure className={styles.proof}>
          {/* eslint-disable-next-line @next/next/no-img-element -- WHCC supplies the rendered proof URL for this quote. */}
          <img alt="Preview of your configured print" src={q.previewUrl} referrerPolicy="no-referrer" />
          <figcaption>Print preview</figcaption>
        </figure>}
        <dl className={styles.totals}>{[["Print", q.subtotal], ["Shipping", q.shipping], ["Tax", q.tax], ["Total", q.subtotal + q.shipping + q.tax]].map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{format.format(Number(cents) / 100)}</dd></div>)}</dl>
        <Button type="button" variant="secondary" onClick={() => setEditing(true)}>Change shipping address</Button>
      </> : null}
      <div className={styles.checkoutFooter}>
        <p className={styles.footerLabel}>
          <span>{q || pending ? "Total" : "Order summary"}</span>
          <strong>{pending ? <SkeletonLine width="4.25rem" /> : q ? format.format((q.subtotal + q.shipping + q.tax) / 100) : `${printCount} ${printCount === 1 ? "print" : "prints"}`}</strong>
        </p>
        {q ? q.live
          ? <form action={pay}><Button type="submit" className="checkout-primary-action" aria-busy={opening} disabled={opening}>Continue to payment</Button></form>
          : <Button type="button" disabled>Awaiting Live Key</Button>
          : <Button type="submit" className="checkout-primary-action" form="shipping-address" aria-busy={pending} disabled={pending}>Calculate total</Button>}
        {(q ? paid.error : !pending && state.error) && <p className={styles.footerStatus} role="alert">{q ? paid.error : state.error}</p>}
      </div>
    </section>
    <span className="skeleton-status" role="status">{pending ? "Calculating total" : opening ? "Opening payment" : ""}</span>
  </div>;
}
