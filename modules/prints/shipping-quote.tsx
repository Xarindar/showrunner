"use client";
import { PhotoImage } from "@/components/public/photo-image";
import { type ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { PrintCardFields, type CardState } from "./print-card-fields";
import { type State, preparePrint, startPrintPayment } from "./checkout-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { SkeletonLine } from "@/clients/print-preview/print-skeletons";
import { printShippingRegions } from "@/lib/prints/shipping-address";
import "@/clients/print-preview/checkout-skeleton.css";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fields = [
  ["name", "Name", "name"], ["email", "Email", "email"], ["phone", "Phone", "tel"],
];
type AddressSuggestion = { label: string; address: string; city: string; state: string; zip: string };
export function ShippingQuote({ artworkId, optionId, printCount, countries, cartHref, resume, children }: {
  resume?: { quote: State["quote"]; address: Record<string, string> };
  artworkId: string;
  optionId: string;
  printCount: number;
  cartHref?: string;
  countries: readonly { code: string; label: string }[];
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState(preparePrint.bind(null, artworkId, optionId), { quote: resume?.quote } as State);
  const [paid, pay, opening] = useActionState(startPrintPayment.bind(null, state.quote?.id || ""), {});
  const [card, setCard] = useState<CardState>("loading");
  const [editing, setEditing] = useState(false);
  const [submittedAddress, setSubmittedAddress] = useState<FormData>();
  const [country, setCountry] = useState("US");
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<{ query: string; country: string; suggestions: AddressSuggestion[] | null }>();
  const regions = printShippingRegions[country];
  const q = editing || pending ? undefined : state.quote;
  const quoteId = q?.id;
  const heading = useRef<HTMLHeadingElement>(null);
  const addressLookup = useRef<HTMLDivElement>(null);
  const searching = query.length >= 3 && !q && !pending;
  const result = lookup?.query === query && lookup.country === country ? lookup : undefined;
  const suggestions = result?.suggestions ?? [];
  useEffect(() => {
    if (query.length < 3 || quoteId || pending) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const form = addressLookup.current?.closest("form");
        const address = form ? new FormData(form) : null;
        const response = await fetch("/api/prints/address-suggestions", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, country, city: address?.get("city"), state: address?.get("state"), zip: address?.get("zip") }), signal: controller.signal,
        });
        const suggestions = response.ok ? (await response.json()).suggestions : null;
        if (!controller.signal.aborted) setLookup({ query, country, suggestions });
      } catch {
        if (!controller.signal.aborted) setLookup({ query, country, suggestions: null });
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, country, pending, quoteId]);
  useEffect(() => {
    if (quoteId || editing) heading.current?.focus();
  }, [quoteId, editing]);

  function selectAddress(match: AddressSuggestion) {
    const input = addressLookup.current?.querySelector("input");
    if (!input) return;
    input.value = match.address;
    for (const name of ["city", "state", "zip"] as const) {
      const field = input.form?.elements.namedItem(name);
      if (match[name] && (field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) field.value = match[name];
    }
    input.focus({ preventScroll: true });
    setQuery("");
  }

  const addressText = (field: string) => String(submittedAddress?.get(field) ?? resume?.address[field] ?? "").trim();

  return <>
    <div className={styles.checkoutHeading}>
      <h1 id="shipping-details" tabIndex={-1} ref={heading}>{q ? "Review your order" : "Shipping details"}</h1>
      {cartHref && !["busy", "paid", "check"].includes(card) && <a className={styles.secondaryAction} href={cartHref}>Back to cart</a>}
    </div>
    <div className={styles.checkoutLayout}>
      <section className={styles.checkoutDetails} aria-labelledby={q ? "shipping-destination" : "shipping-details"}>
        <form id="shipping-address" method="post" hidden={Boolean(q)} aria-busy={pending} className={styles.addressForm} onSubmit={event => {
          event.preventDefault();
          if (q || pending) return;
          const address = new FormData(event.currentTarget);
          setSubmittedAddress(address);
          setQuery("");
          setEditing(false);
          startTransition(() => action(address));
        }}>
          {fields.map(([key, label, auto]) => <Field key={key} label={label}><Input name={key} type={key === "name" ? "text" : auto} autoComplete={auto} required={key !== "phone"} readOnly={Boolean(q)} maxLength={key === "phone" ? 40 : 100} /></Field>)}
          <Field label="Country"><Select name="country" autoComplete="country" value={country} disabled={Boolean(q)}
            onChange={event => setCountry(event.currentTarget.value)} required>
            {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
          </Select></Field>
          <div className={styles.addressLookup} ref={addressLookup} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setQuery("");
              setLookup(undefined);
            }
          }} onKeyDown={event => {
            if (!searching) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setQuery("");
              event.currentTarget.querySelector("input")?.focus({ preventScroll: true });
            }
            if (event.key === "ArrowDown" && event.target instanceof HTMLInputElement && suggestions.length) {
              event.preventDefault();
              event.currentTarget.querySelector("button")?.focus();
            }
          }}>
            <Field label="Street address"><Input name="addr1" autoComplete="off" autoCorrect="off" spellCheck={false}
              required readOnly={Boolean(q)} maxLength={100} onFocus={event => setQuery(event.currentTarget.value.trim())}
              onChange={event => setQuery(event.currentTarget.value.trim())} /></Field>
            <span className="skeleton-status" role="status">{searching && suggestions.length
              ? `${suggestions.length} address suggestions` : ""}</span>
            {searching && (!result || suggestions.length > 0) && <div className={styles.addressSuggestions}>
              {!result && <div className={styles.addressSuggestionRow} aria-hidden="true">
                <span className={styles.addressPin}><MapPin size={16} /></span>
                <span className={styles.addressSuggestionText}><SkeletonLine width="10rem" /><SkeletonLine width="6rem" /></span>
              </div>}
              {suggestions.length > 0 && <ul aria-label="Address suggestions">
                {suggestions.map(match => <li key={match.label}>
                  <button className={styles.addressSuggestionRow} type="button" onClick={() => selectAddress(match)}>
                    <span className={styles.addressPin}><MapPin size={16} aria-hidden="true" /></span>
                    <span className={styles.addressSuggestionText}>
                      <strong>{match.address}</strong>
                      <span>{[match.city, match.state, match.zip].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                </li>)}
              </ul>}
            </div>}
          </div>
          <Field label="Apartment or suite"><Input name="addr2" autoComplete="address-line2" readOnly={Boolean(q)} maxLength={100} /></Field>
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
        </form>
        {q && <div className={styles.reviewAddress}>
          <h2 id="shipping-destination">Shipping address</h2>
          <address>
            <strong>{addressText("name")}</strong>
            <span>{addressText("addr1")}</span>
            {addressText("addr2") && <span>{addressText("addr2")}</span>}
            <span>{addressText("city")}, {addressText("state")} {addressText("zip")}</span>
            <span>{countries.find(item => item.code === addressText("country"))?.label}</span>
          </address>
          <p>{addressText("email")}</p>
          {!resume && (card === "ready" || card === "loading" || card === "unavailable") &&
            <button type="button" className={styles.secondaryAction} onClick={() => { setCard("loading"); setEditing(true); }}>Edit shipping address</button>}
        </div>}
        {q?.clientId && <PrintCardFields key={q.id} id={q.id} clientId={q.clientId} state={card} setState={setCard} />}
      </section>
      <section className={styles.checkoutSummary} aria-labelledby="shipping-summary" data-quoted={Boolean(q)} data-calculating={pending} aria-busy={pending}>
        <h2 id="shipping-summary">Order summary</h2>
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
            <PhotoImage alt="Preview of your configured print" src={q.previewUrl} referrerPolicy="no-referrer" fallback="Preview unavailable" />
            <figcaption>Print preview</figcaption>
          </figure>}
          <dl className={styles.totals}>{[["Prints", q.subtotal - q.downloadCents], ...(q.downloadCents ? [["Extra downloads", q.downloadCents]] : []), ["Shipping", q.shipping], ["Tax", q.tax], ["Total", q.subtotal + q.shipping + q.tax]].map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{format.format(Number(cents) / 100)}</dd></div>)}</dl>
        </> : null}
        <div className={styles.checkoutFooter}>
          <p className={styles.footerLabel}>
            <span>{q || pending ? "Total" : "Order summary"}</span>
            <strong>{pending ? <SkeletonLine width="4.25rem" /> : q ? format.format((q.subtotal + q.shipping + q.tax) / 100) : `${printCount} ${printCount === 1 ? "print" : "prints"}`}</strong>
          </p>
          {q ? q.live
            ? q.clientId ? <Button type="submit" form="print-card" className="checkout-primary-action" disabled={["loading", "busy", "paid", "unavailable"].includes(card)}>
              {card === "paid" ? "Payment received" : card === "busy" ? "Processing..." : card === "check" ? "Check payment" : "Pay " + format.format((q.subtotal + q.shipping + q.tax) / 100)}
            </Button> : <form action={pay}><Button type="submit" className="checkout-primary-action" aria-busy={opening} disabled={opening}>Continue to payment</Button></form>
            : <Button type="button" disabled>Test mode · No payment</Button>
            : <Button type="submit" className="checkout-primary-action" form="shipping-address" aria-busy={pending} disabled={pending}>Review order</Button>}
          {(q ? paid.error : !pending && state.error) && <p className={styles.footerStatus} role="alert">{q ? paid.error : state.error}</p>}
        </div>
      </section>
      <span className="skeleton-status" role="status">{pending ? "Getting shipping and tax" : opening ? "Opening payment" : ""}</span>
    </div>
  </>;
}
