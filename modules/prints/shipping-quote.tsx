"use client";
import { PhotoImage } from "@/components/public/photo-image";
import { useActionState, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, MapPin } from "lucide-react";
import { PrintCardFields, type CardState } from "./print-card-fields";
import { type State, checkPrintPreparation, preparePrint, startPrintPayment } from "./checkout-actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { SkeletonLine } from "@/clients/print-preview/print-skeletons";
import { cardInputMessage, containsLikelyCardNumber } from "@/lib/payments/card-input";
import { printShippingRegions } from "@/lib/prints/shipping-address";
import "@/clients/print-preview/checkout-skeleton.css";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
type AddressSuggestion = { label: string; address: string; city: string; state: string; zip: string };
export function ShippingQuote({ artworkId, optionId, printCount, countries, cartHref, resume, nonce, clientId, preparing, items, downloads }: {
  preparing?: boolean;
  clientId?: string;
  resume?: { quote: State["quote"] };
  nonce?: string;
  artworkId: string;
  optionId: string;
  printCount: number;
  cartHref?: string;
  countries: readonly { code: string; label: string }[];
  items: { name: string; quantity: number; cents: number | null }[];
  downloads?: { count: number; cents: number };
}) {
  const [state, setState] = useState<State>({ quote: resume?.quote });
  const [pending, setPending] = useState(false);
  const [preparation, setPreparation] = useState(preparing ? "pending" : "ready");
  const [address, setAddress] = useState<FormData>();
  const [paid, pay, opening] = useActionState(startPrintPayment.bind(null, state.quote?.id || ""), {});
  const [card, setCard] = useState<CardState>("loading");
  const locked = !!resume || opening || ["busy", "paid", "retry", "check"].includes(card);
  const [contact, setContact] = useState<string>();
  const [deliveryOpen, setDeliveryOpen] = useState(Boolean(resume));
  const [country, setCountry] = useState("US");
  const [cardInput, setCardInput] = useState<string>();
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<{ query: string; country: string; suggestions: AddressSuggestion[] | null }>();
  const regions = printShippingRegions[country];
  const q = state.quote;
  const [prices, setPrices] = useState<number[]>();
  const downloadCents = q?.downloadCents ?? downloads?.cents ?? 0;
  const quoteId = q?.id;
  const paymentClient = q?.clientId || clientId;
  const shippingForm = useRef<HTMLFormElement>(null);
  const addressLookup = useRef<HTMLDivElement>(null);
  const searching = query.length >= 3 && !locked && !cardInput;
  const result = lookup?.query === query && lookup.country === country ? lookup : undefined;
  const suggestions = result?.suggestions ?? [];
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const form = addressLookup.current?.closest("form");
        const address = form ? new FormData(form) : null;
        const search = { query, country, city: address?.get("city"), state: address?.get("state"), zip: address?.get("zip") };
        if (Object.values(search).some(value => containsLikelyCardNumber(value))) return;
        const response = await fetch("/api/prints/address-suggestions", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(search), signal: controller.signal,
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

  const needsPrices = preparation === "ready" && !prices && items.some(item => item.cents === null);
  useEffect(() => {
    if (resume || (preparation !== "pending" && !needsPrices)) return;
    let stopped = false;
    let timer: number;
    const deadline = Date.now() + 120000;
    async function check() {
      const result = await checkPrintPreparation(optionId).catch(() => "pending");
      if (stopped) return;
      if (typeof result === "object") setPrices(result.prices);
      if (preparation !== "pending") return;
      if (result === "failed") return setPreparation("failed");
      if (typeof result === "object" && !result.pending) return setPreparation("ready");
      if (Date.now() < deadline) timer = window.setTimeout(check, 3500);
      else setPreparation("failed");
    }
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [optionId, preparation, needsPrices, resume]);

  function checkCardInput(data: FormData) {
    const field = Array.from(data).find(([name, value]) => containsLikelyCardNumber(value, name))?.[0];
    setCardInput(field);
    return field;
  }

  function cardInputProps(name: string) {
    return cardInput === name ? { "aria-invalid": true, "aria-describedby": "shipping-card-input-warning" } : {};
  }

  function updateStreetQuery(value: string) {
    setQuery(containsLikelyCardNumber(value) ? "" : value.trim());
  }

  function updateAddress(form: HTMLFormElement) {
    if (locked) return;
    const data = new FormData(form);
    const field = checkCardInput(data);
    if (!deliveryOpen) return;
    if (field || data.get("country") !== country) {
      setState({}); setAddress(undefined); setPending(false); return;
    }
    setState({});
    const complete = form.checkValidity() && ["email", "name", "addr1", "city", "state", "zip"].every(name => String(data.get(name) ?? "").trim());
    setAddress(complete ? data : undefined);
    setPending(complete);
  }

  useEffect(() => {
    if (!contact || !pending || !address || preparation !== "ready" || searching) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await preparePrint(artworkId, optionId, {}, address).catch(() => ({ error: "Couldn’t calculate shipping. Please try again." }));
      if (!stale) {
        setState(result);
        setPending(false);
      }
    }, 650);
    return () => { stale = true; clearTimeout(timer); };
  }, [address, artworkId, contact, optionId, pending, preparation, searching]);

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

  function finishContact(form: HTMLFormElement) {
    const field = checkCardInput(new FormData(form));
    if (field) {
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
      return;
    }
    const fullName = form.querySelector<HTMLInputElement>('[name="name"]');
    if (!fullName?.reportValidity()) return;
    const email = form.querySelector<HTMLInputElement>('[name="email"]');
    if (!email?.reportValidity()) return;
    const phone = form.querySelector<HTMLInputElement>('[name="phone"]')?.value.trim();
    setContact([fullName.value.trim(), email.value, phone].filter(Boolean).join(" · "));
    setDeliveryOpen(true);
    requestAnimationFrame(() => {
      const target = form.querySelector<HTMLInputElement>('[name="addr1"]');
      target?.focus({ preventScroll: true });
      target?.closest("fieldset")?.scrollIntoView({ block: "nearest" });
      if (deliveryOpen && !q && !pending) updateAddress(form);
    });
  }

  return <>
    <div className={styles.checkoutHeading}>
      <h1 id="shipping-details">Checkout</h1>
      {cartHref && !locked && <a className={styles.secondaryAction} href={cartHref}><ChevronLeft size={17} aria-hidden="true" />Back to cart</a>}
    </div>
    <div className={styles.checkoutLayout}>
      <section className={styles.checkoutDetails} aria-labelledby="shipping-details">
        {!resume && <form ref={shippingForm} id="shipping-address" method="post" className={styles.addressForm}
          onChange={event => updateAddress(event.currentTarget)} onSubmit={event => {
            event.preventDefault();
            if (!contact) finishContact(event.currentTarget);
          }}>
          <fieldset disabled={locked} className={styles.addressFields} aria-labelledby="contact-heading">
          <h2 id="contact-heading">Contact
            {contact && !locked && <button type="button" className={styles.editContact} onClick={() => {
              setContact(undefined);
              requestAnimationFrame(() => shippingForm.current?.querySelector<HTMLInputElement>('[name="name"]')?.focus());
            }}>Edit</button>}
          </h2>
          {contact && <p className={styles.contactSummary}>{contact}</p>}
          <Field hidden={Boolean(contact)} label="Full name"><Input name="name" {...cardInputProps("name")} placeholder="First and last name" autoComplete="name" required pattern=".*\S.*" maxLength={100} /></Field>
          <Field hidden={Boolean(contact)} label="Email"><Input name="email" {...cardInputProps("email")} type="email" placeholder="you@example.com" autoComplete="email" required maxLength={254} /></Field>
          <Field hidden={Boolean(contact)} label="Phone (optional)"><Input name="phone" {...cardInputProps("phone")} type="tel" autoComplete="tel" placeholder="Phone number" maxLength={40} /></Field>
          {!contact && <button className={styles.continueContact} type="submit" formNoValidate>
            {deliveryOpen ? "Save contact" : "Continue to delivery"}
          </button>}
          </fieldset>
          <fieldset hidden={!deliveryOpen} disabled={locked || !deliveryOpen} className={styles.addressFields} aria-labelledby="delivery-heading">
          <div className={styles.deliveryHeading}>
            <h2 id="delivery-heading">Delivery</h2>
            <div className={styles.countryPicker}>
              <span aria-hidden="true">{countries.find(item => item.code === country)?.label}</span>
              <ChevronDown aria-hidden="true" size={16} />
              <Select aria-label="Country" name="country" autoComplete="country" value={country}
                onChange={event => setCountry(event.currentTarget.value)} required>
                {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
              </Select>
            </div>
          </div>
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
            <Field label="Street address"><Input name="addr1" {...cardInputProps("addr1")} placeholder="Street and number" autoComplete="off" autoCorrect="off" spellCheck={false}
              required maxLength={100} onFocus={event => { if (!q) updateStreetQuery(event.currentTarget.value); }}
              onChange={event => updateStreetQuery(event.currentTarget.value)} /></Field>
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
          <Field label="Apartment or suite (optional)"><Input name="addr2" {...cardInputProps("addr2")} placeholder="Unit number" autoComplete="address-line2" maxLength={100} /></Field>
          <div className={styles.addressLocality}>
            <Field label="City"><Input name="city" {...cardInputProps("city")} autoComplete="address-level2" maxLength={100} required /></Field>
            <Field label={country === "CA" ? "Province" : country === "US" ? "State" : "Region"}>
              {regions ? <Select key={country} name="state" autoComplete="address-level1" required defaultValue="">
                <option value="" disabled>—</option>
                {regions.map(code => <option key={code} value={code}>{code}</option>)}
              </Select> : <Input key={country} name="state" {...cardInputProps("state")} autoComplete="address-level1" required maxLength={100} />}
            </Field>
            <Field label={country === "US" ? "ZIP" : "Postal code"}><Input name="zip" {...cardInputProps("zip")} pattern={country === "US" ? "[0-9]{5}(-[0-9]{4})?" : undefined} autoComplete="postal-code" maxLength={100} required /></Field>
          </div>
          </fieldset>
          {cardInput && <p id="shipping-card-input-warning" role="status">{cardInputMessage}</p>}
        </form>}
        {locked && !resume && card !== "paid" && <p>Shipping details are locked for this payment.</p>}
        {resume && card !== "paid" && <p>Delivery details were saved with this order.</p>}
        {deliveryOpen && paymentClient && <PrintCardFields id={contact || resume ? quoteId : undefined} clientId={paymentClient} nonce={nonce} resuming={!!resume} state={card} setState={setCard} />}
      </section>
      <section className={styles.checkoutSummary} aria-labelledby="shipping-summary" data-quoted={Boolean(q)} data-calculating={pending} aria-busy={pending}>
        <h2 id="shipping-summary">Order summary</h2>
        <ul className={styles.orderLines}>
          {items.map(({ name, quantity, cents }, index) => {
            const unit = q?.linePrices?.[index] ?? prices?.[index] ?? cents;
            return <li key={index}><span>{quantity}×</span><span>{name}</span>
              <span>{unit == null ? "—" : format.format(unit * quantity / 100)}</span></li>;
          })}
          {downloadCents > 0 && <li><span>{downloads && `${downloads.count}×`}</span><span>Extra downloads</span><span>{format.format(downloadCents / 100)}</span></li>}
        </ul>
        {q ? <>
          {q.previewUrl && <figure className={styles.proof}>
            <PhotoImage alt="Preview of your configured print" src={q.previewUrl} referrerPolicy="no-referrer" fallback="Preview unavailable" />
            <figcaption>Print preview</figcaption>
          </figure>}
          <dl className={styles.totals}>{[["Subtotal", q.subtotal], ["Shipping", q.shipping], ["Tax", q.tax], ["Total", q.subtotal + q.shipping + q.tax]].map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{format.format(Number(cents) / 100)}</dd></div>)}</dl>
        </> : <dl className={styles.totals}>
          {["Shipping", "Tax", "Total"].map(label => <div key={label}><dt>{label}</dt><dd>{pending && preparation === "ready" ? <SkeletonLine width="4rem" /> : "—"}</dd></div>)}
        </dl>}
        {!q && <p role="status">{preparation === "failed" ? "We couldn’t prepare your print. Return to the cart to check it." :
          preparation === "pending" ? "Preparing your prints while you enter your details…" :
          !deliveryOpen ? "Shipping and tax are calculated after you enter your delivery address." : state.error || (pending ? "Calculating shipping and tax…" : "Enter your contact and delivery details for shipping and tax.")}</p>}
        {state.error && <button type="button" onClick={() => shippingForm.current && updateAddress(shippingForm.current)}>Retry shipping</button>}
        <div hidden={!contact && !resume} className={styles.checkoutFooter}>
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
