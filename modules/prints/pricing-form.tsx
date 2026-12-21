"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Notification } from "@/components/ui/notifications";
import { retailCents } from "@/lib/prints/pricing";
import { formatMoney } from "@/lib/format";
import { retryPrintHandoff, savePrintPricing } from "./pricing-actions";
import styles from "./prints.module.css";

export function PrintPricingForm({ revision, markup, normalizePrices }: {
  revision: number;
  markup: number | null;
  normalizePrices?: boolean;
}) {
  const [state, action, pending] = useActionState(savePrintPricing, {});
  const [percent, setPercent] = useState(markup === null ? "" : String(markup / 100));
  const [round, setRound] = useState(Boolean(normalizePrices));
  const example = percent !== "" && Number(percent) >= 0 && Number(percent) <= 1000
    ? retailCents({ costCents: 1000, fixedCents: null, normalizePrices: round }, Math.round(Number(percent) * 100))
    : null;
  return (
    <form action={action} className={styles.form}>
      {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
      {state.message && <Notification eventKey={state}>{state.message}</Notification>}
      <input type="hidden" name="intent" value="markup" />
      <input type="hidden" name="revision" value={revision} />
      <Field label="Default markup above WHCC cost (%)" hint="Leave blank to remove the default markup.">
        <Input name="markup" type="number" min="0" max="1000" step=".01" value={percent} onChange={event => setPercent(event.target.value)} />
      </Field>
      <Switch name="normalizePrices" checked={round} onChange={event => setRound(event.target.checked)} label="Round marked-up prices to .99"
        description="Round up to a whole dollar, then add 99¢. Prices already ending in .99 and prints sold at cost stay the same." />
      <output aria-live="polite">
        {example === null ? "Prints without a fixed price need a markup to go on sale." :
          <>For a $10.00 lab cost, the customer pays <strong>{formatMoney(example)}</strong> plus shipping.</>}
      </output>
      <div className="module-modal-actions"><Button disabled={pending}>{pending ? "Saving…" : "Save pricing"}</Button></div>
    </form>
  );
}

export function RetryPrintHandoff({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(retryPrintHandoff, {});
  return (
    <form action={action}>
      {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
      {state.message && <Notification eventKey={state}>{state.message}</Notification>}
      <input type="hidden" name="orderId" value={orderId} />
      <Button disabled={pending} variant="secondary">Retry lab submission</Button>
    </form>
  );
}
