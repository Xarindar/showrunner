
"use client";

import { useEffect, useRef, useState } from "react";
import { Button, ButtonAnchor, ButtonLink } from "@/components/ui/button";
import { useNotify } from "@/components/ui/notifications";
import { formatMoney } from "@/lib/format";
import { studioPrintStatusLabel, type StudioPrintAddress } from "@/lib/prints/studio-print-details";
import type { StudioPrintQuote } from "@/lib/prints/studio-quote";
import { StudioAddress, StudioAddressFields, type StudioShippingCountry } from "./studio-address-fields";
import {
  checkStudioPrintOrder, editStudioPrintDesign, loadStudioPrintReview, placeStudioPrintOrder, requestStudioPrintQuote,
} from "./studio-order-actions";
import styles from "./studio-print.module.css";

type Setup = NonNullable<Awaited<ReturnType<typeof loadStudioPrintReview>>>;

function QuoteSummary({ quote, countries }: { quote: StudioPrintQuote; countries: StudioShippingCountry[] }) {
  const { summary, address } = quote;
  return <div className="stack">
    <div>
      <h3>{summary.title}</h3>
      <p>Quantity {summary.quantity}</p>
      {summary.options.length > 0 && <dl className={styles.totals}>
        {summary.options.map((option, index) => <div key={index}><dt>{option.name}</dt><dd>{option.description}</dd></div>)}
      </dl>}
    </div>
    {summary.previewUrl && <div>
      <ButtonAnchor href={summary.previewUrl} target="_blank" rel="noreferrer" variant="secondary">Open WHCC print proof</ButtonAnchor>
    </div>}
    <div><h3>Ship to</h3><StudioAddress address={address} countries={countries} /></div>
    <dl className={styles.totals}>
      <div><dt>Prints at WHCC cost</dt><dd>{formatMoney(summary.printCents)}</dd></div>
      <div><dt>{summary.shippingLabel ? `Shipping · ${summary.shippingLabel}` : "Shipping"}</dt><dd>{formatMoney(summary.shippingCents)}</dd></div>
      {summary.otherCents !== 0 && <div><dt>{summary.otherCents > 0 ? "Lab fees" : "Lab adjustments"}</dt><dd>{formatMoney(summary.otherCents)}</dd></div>}
      <div><dt>Tax</dt><dd>{summary.taxCents === null ? "Determined by WHCC" : formatMoney(summary.taxCents)}</dd></div>
      <div className={styles.total}><dt>Estimated total (USD)</dt><dd>{formatMoney(summary.totalCents)}</dd></div>
    </dl>
    <p>WHCC charges your connected account at its final price when it places the order.</p>
  </div>;
}

export function StudioPrintReview({ id, initial }: { id: string; initial: Setup }) {
  const [order, setOrder] = useState(initial.order);
  const [quote, setQuote] = useState<StudioPrintQuote | null>(null);
  const [shipping, setShipping] = useState<FormData | null>(null);
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const notify = useNotify();
  const savedAddress = initial.studio.address;
  const stage = order ? "receipt" : initial.expired ? "expired" : !initial.finished ? "unfinished"
    : quote ? "review" : !savedAddress || custom ? "custom" : "default";

  useEffect(() => { heading.current?.focus(); }, [stage]);

  async function run(task: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await task();
    } catch {
      notify("Could not complete this WHCC request. Try again.", "danger");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function price(data: FormData) {
    setShipping(data);
    void run(async () => {
      const result = await requestStudioPrintQuote(id, data);
      if (result.data) setQuote(result.data);
      else notify(result.error, "danger");
    });
  }

  function edit() {
    void run(async () => {
      const result = await editStudioPrintDesign(id);
      if (result.data !== undefined) window.location.assign(result.data);
      else notify(result.error, "danger");
    });
  }

  function place() {
    void run(async () => {
      const result = await placeStudioPrintOrder(id, quote?.revision);
      if (result.data) {
        setOrder(result.data);
        if (["failed", "partially_failed", "canceled"].includes(result.data.status ?? "")) {
          notify(`WHCC order status: ${studioPrintStatusLabel(result.data.status)}.`, "danger");
        } else {
          notify("WHCC received the print submission.");
        }
      } else {
        notify(result.error, "danger");
        const latest = await loadStudioPrintReview(id);
        if (latest?.order) setOrder(latest.order);
      }
    });
  }

  return <div className={`stack ${styles.review}`} aria-busy={busy}>
    <p>{initial.filename}</p>
    {stage === "expired" && <>
      <h2 ref={heading} tabIndex={-1}>This WHCC design has expired</h2>
      <div><ButtonLink href="/admin/modules/media">Return to Media</ButtonLink></div>
    </>}
    {stage === "unfinished" && <>
      <h2 ref={heading} tabIndex={-1}>Finish your print in WHCC</h2>
      <div><Button onClick={edit} disabled={busy}>{busy ? "Opening WHCC…" : "Open WHCC editor"}</Button></div>
    </>}
    {stage === "default" && savedAddress && <>
      <h2 ref={heading} tabIndex={-1}>Use default studio address?</h2>
      <StudioAddress address={savedAddress} countries={initial.countries} />
      <div className="ui-inline-actions">
        <Button variant="secondary" disabled={busy} onClick={() => setCustom(true)}>No</Button>
        <Button disabled={busy} onClick={() => {
          const data = new FormData();
          data.set("addressChoice", "studio");
          data.set("addressRevision", String(initial.studio.revision));
          price(data);
        }}>{busy ? "Getting WHCC quote…" : "Yes"}</Button>
      </div>
    </>}
    {stage === "custom" && <form className="stack" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      data.set("addressChoice", "custom");
      price(data);
    }}>
      <h2 ref={heading} tabIndex={-1}>Shipping address</h2>
      <StudioAddressFields countries={initial.countries} value={shipping?.get("addressChoice") === "custom"
        ? Object.fromEntries(shipping) as Partial<StudioPrintAddress> : null} />
      <div className="ui-inline-actions">
        {savedAddress && <Button type="button" variant="secondary" disabled={busy} onClick={() => setCustom(false)}>Use studio address</Button>}
        <Button type="submit" disabled={busy}>{busy ? "Getting WHCC quote…" : "Review order"}</Button>
      </div>
    </form>}
    {stage === "review" && quote && <>
      <h2 ref={heading} tabIndex={-1}>Review your order</h2>
      <QuoteSummary quote={quote} countries={initial.countries} />
      <div className="ui-inline-actions">
        <Button disabled={busy} variant="secondary" onClick={() => setQuote(null)}>Change shipping address</Button>
        <Button disabled={busy} variant="secondary" onClick={edit}>Edit in WHCC</Button>
        <Button disabled={busy} onClick={place}>{busy ? "Contacting WHCC…" : "Place WHCC order"}</Button>
      </div>
    </>}
    {order && <>
      <h2 ref={heading} tabIndex={-1}>{studioPrintStatusLabel(order.status)}</h2>
      <p>{order.title} · Quantity {order.quantity}</p>
      <dl className={styles.totals}>
        <div><dt>Reference</dt><dd>{order.reference}</dd></div>
        {order.submissionId && <div><dt>WHCC submission</dt><dd>{order.submissionId}</dd></div>}
        {order.orderNumbers.length > 0 && <div><dt>WHCC order numbers</dt><dd>{order.orderNumbers.join(", ")}</dd></div>}
      </dl>
      <div className="ui-inline-actions">
        {order.status !== "rejected" && <Button disabled={busy} variant="secondary" onClick={() => {
          void run(async () => {
            const result = await checkStudioPrintOrder(id);
            if (result.data) setOrder(result.data);
            else notify(result.error, "danger");
          });
        }}>{busy ? "Contacting WHCC…" : "Check status"}</Button>}
        {order.canRetry && <Button disabled={busy} onClick={place}>Retry same order</Button>}
      </div>
    </>}
  </div>;
}
