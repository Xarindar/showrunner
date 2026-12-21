"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Notification } from "@/components/ui/notifications";
import { formatMoney } from "@/lib/format";
import { retryPrintHandoff, savePrintPricing } from "./pricing-actions";
import styles from "./prints.module.css";

type Detail = {
  completion: string;
  ref: string;
  configuration?: { fields: { field: string; name: string; values?: { id: string; name: string; enabled?: boolean }[] }[] };
};

export function PrintPricingForm({ revision, markup, normalizePrices, detail, fixedCents = null, costCents = null, costIsSaved = false }: {
  revision: number;
  markup: number | null;
  normalizePrices?: boolean;
  detail?: Detail;
  fixedCents?: number | null;
  costCents?: number | null;
  costIsSaved?: boolean;
}) {
  const [state, action, pending] = useActionState(savePrintPricing, {});
  return (
    <div className={styles.form}>
      {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
      {state.message && <Notification eventKey={state}>{state.message}</Notification>}
      {detail ? (
        <>
          {detail.completion === "api" && (
            <form action={action} className={styles.form}>
              <h2>Catalog options</h2>
              <input type="hidden" name="intent" value="dynamic" />
              <input type="hidden" name="revision" value={revision} />
              <input type="hidden" name="ref" value={detail.ref} />
              <p>{costIsSaved ? "Last saved lab cost" : "Default lab cost"} {costCents === null ? "unavailable" : formatMoney(costCents)}</p>
              <Field label="Fixed product price (USD)" hint="Applies to every configuration. Leave blank to use lab cost plus the default markup.">
                <Input type="number" name="importPrice" min="0.01" max="10000" step=".01" defaultValue={fixedCents === null ? "" : fixedCents / 100} />
              </Field>
              <div className="module-modal-actions">
                <Button disabled={pending}>{pending ? "Saving…" : "Save catalog options"}</Button>
              </div>
            </form>
          )}
          <details>
            <summary>Configure one variant manually</summary>
            <form action={action} className={styles.form}>
              <input type="hidden" name="intent" value="offer" />
              <input type="hidden" name="revision" value={revision} />
              <input type="hidden" name="ref" value={detail.ref} />
              {detail.configuration?.fields.map(field => (
                <Field key={field.field} label={field.name}>
                  {field.values?.length ? (
                    <Select name={"field." + field.field}>
                      <option value="">WHCC default</option>
                      {field.values.filter(value => value.enabled !== false).map(value => (
                        <option value={value.id} key={value.id}>{value.name}</option>
                      ))}
                    </Select>
                  ) : <Input name={"field." + field.field} />}
                </Field>
              ))}
              <Field label="Storefront size or format"><Input name="size" required maxLength={64} /></Field>
              <Field label="Storefront finish or style"><Input name="finish" required maxLength={100} /></Field>
              <Field label="Fixed retail price (USD)" hint="Leave blank to use the default markup.">
                <Input name="price" type="number" min="0.01" max="10000" step=".01" />
              </Field>
              <div className="module-modal-actions"><Button disabled={pending}>Save variant</Button></div>
            </form>
          </details>
        </>
      ) : (
        <form action={action} className={styles.form}>
          <input type="hidden" name="intent" value="markup" />
          <input type="hidden" name="revision" value={revision} />
          <Field label="Default markup above WHCC cost (%)" hint="Applies to lab-priced items. Customers pay shipping.">
            <Input name="markup" type="number" min="0" max="1000" step=".01" defaultValue={markup === null ? "" : markup / 100} />
          </Field>
          <Switch name="normalizePrices" defaultChecked={normalizePrices} label="Round marked-up prices to .99"
            description="Round up to a whole dollar, then add 99¢. For example, $158.59 becomes $159.99. Prices already ending in .99, fixed prices and at-cost prints stay the same." />
          <div className="module-modal-actions"><Button disabled={pending}>Save pricing</Button></div>
        </form>
      )}
    </div>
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
