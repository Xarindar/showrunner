"use client";
import { PhotoImage } from "@/components/public/photo-image";
import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { PrintCardFields, type CardState } from "./print-card-fields";
import { type State, checkPrintPreparation, preparePrint, startPrintPayment } from "./checkout-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { SkeletonLine } from "@/clients/print-preview/print-skeletons";
import { printShippingRegions } from "@/lib/prints/shipping-address";
import "@/clients/print-preview/checkout-skeleton.css";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
type AddressSuggestion = { label: string; address: string; city: string; state: string; zip: string };
export function ShippingQuote({ artworkId, optionId, printCount, countries, cartHref, resume, clientId, preparing, children }: {
  preparing?: boolean;
  clientId?: string;
  resume?: { quote: State["quote"]; address: Record<string, string> };
  artworkId: string;
  optionId: string;
  printCount: number;
  cartHref?: string;
  countries: readonly { code: string; label: string }[];
  children: ReactNode;
}) {
  const [state, setState] = useState<State>({ quote: resume?.quote });
  const [pending, setPending] = useState(false);
  const [preparation, setPreparation] = useState(preparing ? "pending" : "ready");
  const [address, setAddress] = useState<FormData>();
  const [paid, pay, opening] = useActionState(startPrintPayment.bind(null, state.quote?.id || ""), {});
  const [card, setCard] = useState<CardState>("loading");
  const locked = !!resume || opening || ["busy", "paid", "retry", "check"].includes(card);
  const [country, setCountry] = useState("US");
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<{ query: string; country: string; suggestions: AddressSuggestion[] | null }>();
  const regions = printShippingRegions[country];
  const q = state.quote;
  const quoteId = q?.id;
  const paymentClient = q?.clientId || clientId;
  const shippingForm = useRef<HTMLFormElement>(null);
  const addressLookup = useRef<HTMLDivElement>(null);
  const searching = query.length >= 3 && !locked;
  const result = lookup?.query === query && lookup.country === country ? lookup : undefined;
  const suggestions = result?.suggestions ?? [];
  useEffect(() => {
    if (!searching) return;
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
  }, [query, country, searching]);

  useEffect(() => {
    if (preparation !== "pending") return;
    let stopped = false;
    let timer: number;
    const deadline = Date.now() + 120000;
    async function check() {
      const result = await checkPrintPreparation(optionId).catch(() => "pending");
      if (stopped) return;
      if (result === "pending" && Date.now() < deadline) timer = window.setTimeout(check, 3500);
      else setPreparation(result === "ready" ? "ready" : "failed");
    }
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [optionId, preparation]);

  function updateAddress(form: HTMLFormElement) {
    if (locked) return;
    const data = new FormData(form);
    if (data.get("country") !== country) {
      setState({}); setAddress(undefined); setPending(false); return;
    }
    setState({});
    const complete = form.checkValidity() && ["email", "name", "addr1", "city", "state", "zip"].every(name => String(data.get(name) ?? "").trim());
    setAddress(complete ? data : undefined);
    setPending(complete);
  }

  useEffect(() => {
    if (!pending || !address || preparation !== "ready" || searching) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await preparePrint(artworkId, optionId, {}, address).catch(() => ({ error: "Couldn’t calculate shipping. Please try again." }));
      if (!stale) {
        setState(result);
        setPending(false);
      }
    }, 650);
    return () => { stale = true; clearTimeout(timer); };
  }, [address, artworkId, optionId, pending, preparation, searching]);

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
    if (input.form) updateAddress(input.form);
  }

  const addressText = (field: string) => String(resume?.address[field] ?? "").trim();

  return <>
    <div className={styles.checkoutHeading}>
      <h1 id="shipping-details">Checkout</h1>
      {cartHref && !locked && <a className={styles.secondaryAction} href={cartHref}>Back to cart</a>}
    </div>
    <div className={styles.checkoutLayout}>
      <section className={styles.checkoutDetails} aria-labelledby={resume ? "shipping-destination" : "shipping-details"}>
        {!resume && <form ref={shippingForm} id="shipping-address" method="post" className={styles.addressForm}
          onChange={event => updateAddress(event.currentTarget)} onSubmit={event => event.preventDefault()}>
          <fieldset disabled={locked} className={styles.addressFields}>
          <h2>Contact</h2>
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required maxLength={254} /></Field>
          <h2>Delivery</h2>
          <Field label="Country"><Select name="country" autoComplete="country" value={country}
            onChange={event => setCountry(event.currentTarget.value)} required>
            {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
          </Select></Field>
          <Field label="Full name"><Input name="name" autoComplete="name" required maxLength={100} /></Field>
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
              required maxLength={100} onFocus={event => { if (!q) setQuery(event.currentTarget.value.trim()); }}
              onChange={event => setQuery(event.currentTarget.value.trim())} /></Field>
            <span className="skeleton-status" role="status">{searching && suggestions.length
              ? `${suggestions.length} address suggestions` : ""}</span>
            {searching && <div className={styles.addressSuggestions}>
              {!result && <div className={styles.addressSuggestionRow} aria-hidden="true">
                <span className={styles.addressPin}><MapPin size={16} /></span>
                <span className={styles.addressSuggestionText}><SkeletonLine width="10rem" /><SkeletonLine width="6rem" /></span>
              </div>}
              {result && !suggestions.length && <p className={styles.addressSuggestionRow} role="status">
                {result.suggestions === null ? "Suggestions unavailable. Enter your address manually." : "No matches. Add a city or ZIP, or enter your address manually."}
              </p>}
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
          <Field label="Apartment or suite (optional)"><Input name="addr2" autoComplete="address-line2" maxLength={100} /></Field>
          <div className={styles.addressLocality}>
            <Field label="City"><Input name="city" autoComplete="address-level2" maxLength={100} required /></Field>
            <Field label={country === "CA" ? "Province" : country === "US" ? "State" : "Region"}>
              {regions ? <Select key={country} name="state" autoComplete="address-level1" required defaultValue="">
                <option value="" disabled>—</option>
                {regions.map(code => <option key={code} value={code}>{code}</option>)}
              </Select> : <Input key={country} name="state" autoComplete="address-level1" required maxLength={100} />}
            </Field>
            <Field label={country === "US" ? "ZIP" : "Postal code"}><Input name="zip" pattern={country === "US" ? "[0-9]{5}(-[0-9]{4})?" : undefined} autoComplete="postal-code" maxLength={100} required /></Field>
          </div>
          <Field label="Phone (optional)"><Input name="phone" type="tel" autoComplete="tel" maxLength={40} /></Field>
          </fieldset>
        </form>}
        {locked && !resume && card !== "paid" && <p>Shipping details are locked for this payment.</p>}
        {resume && <div className={styles.reviewAddress}>
          <h2 id="shipping-destination">Shipping address</h2>
          <address>
            <strong>{addressText("name")}</strong>
            <span>{addressText("addr1")}</span>
            {addressText("addr2") && <span>{addressText("addr2")}</span>}
            <span>{addressText("city")}, {addressText("state")} {addressText("zip")}</span>
            <span>{countries.find(item => item.code === addressText("country"))?.label}</span>
          </address>
          <p>{addressText("email")}</p>
        </div>}
        {paymentClient && <PrintCardFields id={quoteId} clientId={paymentClient} state={card} setState={setCard} />}
      </section>
      <section className={styles.checkoutSummary} aria-labelledby="shipping-summary" data-quoted={Boolean(q)} data-calculating={pending} aria-busy={pending}>
        <h2 id="shipping-summary">Order summary</h2>
        {children}
        {q ? <>
          {q.previewUrl && <figure className={styles.proof}>
            <PhotoImage alt="Preview of your configured print" src={q.previewUrl} referrerPolicy="no-referrer" fallback="Preview unavailable" />
            <figcaption>Print preview</figcaption>
          </figure>}
          <dl className={styles.totals}>{[["Prints", q.subtotal - q.downloadCents], ...(q.downloadCents ? [["Extra downloads", q.downloadCents]] : []), ["Shipping", q.shipping], ["Tax", q.tax], ["Total", q.subtotal + q.shipping + q.tax]].map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{format.format(Number(cents) / 100)}</dd></div>)}</dl>
        </> : <dl className={styles.totals}>
          {["Shipping", "Tax", "Total"].map(label => <div key={label}><dt>{label}</dt><dd>{pending && preparation === "ready" ? <SkeletonLine width="4rem" /> : "—"}</dd></div>)}
        </dl>}
        {!q && <p role="status">{preparation === "failed" ? "We couldn’t prepare your print. Return to the cart to check it." :
          preparation === "pending" ? "Preparing your prints while you enter your details…" :
          state.error || (pending ? "Calculating shipping and tax…" : "Enter your contact and delivery details for shipping and tax.")}</p>}
        {state.error && <button type="button" onClick={() => shippingForm.current && updateAddress(shippingForm.current)}>Retry shipping</button>}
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
            : <Button type="button" className="checkout-primary-action" disabled>Pay now</Button>}
          {q && paid.error && <p className={styles.footerStatus} role="alert">{paid.error}</p>}
        </div>
      </section>
      <span className="skeleton-status" role="status">{pending ? "Getting shipping and tax" : opening ? "Opening payment" : ""}</span>
    </div>
  </>;
}
