"use client";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Notification } from "@/components/ui/notifications";
import { saveWhccConnection } from "./actions";
import { ConnectWizard, type WizardConfig } from "@/modules/payments/components/connect-wizard";
import { updateLiveLab } from "./pricing-actions";
import styles from "./prints.module.css";

export function WhccPanel({ connection, liveRevision, fixtures }: { liveRevision: number; connection: { revision: number; mocked: boolean } | null; fixtures: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(saveWhccConnection, {});
  const [environment, setEnvironment] = useState<"test" | "live" | null>(null);
  const [liveState, disconnectLive, livePending] = useActionState(updateLiveLab, {});
  const live = environment === "live";
  const name = live ? "WHCC Live" : "WHCC Test";
  const link = { href: "https://www.whcc.com/account/connected-accounts/", label: "Open WHCC Connected Accounts" };
  const wizard: WizardConfig = { provider: "WHCC", name, steps: [
    { kind: "intro", title: "Open your studio’s WHCC account", lead: "Sign in to the account that will produce your prints.", link,
      instructions: [live ? "Under API access, choose Live. Request live access if it is pending." : "Under API access, choose Test to work with the WHCC test catalog.", "Create a key for Showrunner, then return here."] },
    { kind: "field", title: "Enter your WHCC API key", lead: `Copy the ${environment} key from WHCC Connected Accounts.`, link,
      field: { name: live ? "key" : "apiKey", label: `WHCC ${environment} API key`, secret: true, pattern: /^\S{1,512}$/ } },
    { kind: "review", title: "Verify your WHCC connection", lead: live ? "Showrunner will check live fulfillment access. Once Payments is connected, paid print orders can be submitted to WHCC for production." : "Showrunner will check access to the test catalog. This verification places no order." }
  ], action: async (_previous, data) => {
    data.set("revision", String(live ? liveRevision : connection?.revision || 0));
    data.set("intent", "connect");
    const result = live ? await updateLiveLab({}, data) : await saveWhccConnection({}, data);
    return result.error ? { status: "error", message: result.error } : { status: "success", message: result.message };
  }};
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.message) form.current?.reset(); }, [state]);
  return <div className={styles.panel}>
    {state.error ? <Notification eventKey={state} tone="danger">{state.error}</Notification> : null}
    {state.message ? <Notification eventKey={state}>{state.message}</Notification> : null}
    <h2>{connection ? connection.mocked ? "Mock test connection" : "Test connection verified" : "WHCC is disconnected"}</h2>
    <p>Use your own WHCC test API key. Showrunner verifies read-only catalog access on WHCC’s test host and encrypts the key for this studio.</p>
    <p>Customers pay shipping on print orders, including package prints.</p>
    <Button onClick={() => setEnvironment("test")}>{connection ? "Replace WHCC connection" : "Connect WHCC"}</Button>
    {connection ? <form action={action}><input type="hidden" name="revision" value={connection.revision} /><Button variant="secondary" name="intent" value="disconnect" disabled={pending}>Disconnect WHCC</Button></form> : null}
    <h2>Live fulfillment</h2>
    <p>{liveRevision ? "Live WHCC connection verified" : "Live WHCC is disconnected"}</p>
    <Button variant="secondary" onClick={() => setEnvironment("live")}>{liveRevision ? "Replace live WHCC connection" : "Connect live WHCC"}</Button>
    {liveRevision > 0 && <form action={disconnectLive}><input type="hidden" name="revision" value={liveRevision} /><Button name="intent" value="disconnect" variant="secondary" disabled={livePending}>Disconnect live WHCC</Button></form>}
    {liveState.error && <Notification tone="danger" eventKey={liveState}>{liveState.error}</Notification>}
    {liveState.message && <Notification eventKey={liveState}>{liveState.message}</Notification>}
    {environment && <ConnectWizard open config={wizard} defaultUseForCheckout={false} onClose={() => setEnvironment(null)} />}
    {fixtures && <Button variant="secondary" onClick={() => setOpen(true)}>Local test fixtures</Button>}
    <Link href="/admin/modules/products?view=whcc">Manage print products and pricing</Link>
    <Modal open={open} onClose={() => setOpen(false)} title={connection ? "Replace WHCC test connection" : "Connect WHCC"} className={styles.dialog}>
      <form ref={form} action={action} className={styles.form}>
        <input type="hidden" name="revision" value={connection?.revision || 0} />
        {fixtures ? <fieldset className={styles.form}><legend>Local test fixtures</legend><p>Simulate WHCC responses without entering a key or contacting the lab.</p>
          <Button name="intent" value="mock" variant="secondary" disabled={pending}>Simulate successful connection</Button>
          <Button name="intent" value="mock-fail" variant="secondary" disabled={pending}>Simulate rejected connection</Button>
        </fieldset> : null}
      </form>
    </Modal>
  </div>;
}
