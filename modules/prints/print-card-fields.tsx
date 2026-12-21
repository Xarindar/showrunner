"use client";

import { LockKeyhole } from "lucide-react";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { cardPayment } from "./checkout-actions";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";

const fields = [
  ["number", "Card number", "Card number"],
  ["expiry", "Expiration", "MM/YY"],
  ["cvv", "Security code", "CVV"],
] as const;
type Session = {
  createCardFieldsComponent(options: { type: string; placeholder: string; ariaLabel: string; style: object }): HTMLElement;
  on(event: "validitychange", callback: (event: { data: Record<string, { isValid: boolean }> }) => void): Promise<void>;
  submit(orderId: string): Promise<{ state: string; data?: { orderId?: string } }>;
  destroy(): void;
};
type SDK = { createInstance(options: object): Promise<{
  findEligibleMethods(options: object): Promise<{ isEligible(method: string): boolean }>;
  createCardFieldsOneTimePaymentSession(): Session;
}> };
export type CardState = "loading" | "unavailable" | "ready" | "busy" | "retry" | "check" | "paid";

export function PrintCardFields({ clientId, id, nonce, resuming, state, setState }: {
  clientId: string; id?: string; nonce?: string; resuming: boolean; state: CardState; setState: (state: CardState) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const session = useRef<Session | null>(null);
  const valid = useRef<boolean | null>(null);
  const [invalid, setInvalid] = useState(false);
  const submitting = useRef(false);
  useEffect(() => {
    if (!loaded) return;
    let canceled = false;
    async function mount() {
      const sdk = (window as Window & { paypal?: SDK }).paypal;
      if (!sdk) throw new Error("PayPal unavailable.");
      const instance = await sdk.createInstance({ clientId, components: ["card-fields"], pageType: "checkout" });
      const methods = await instance.findEligibleMethods({ currencyCode: "USD" });
      if (!methods.isEligible("advanced_cards")) throw new Error("Card fields unavailable.");
      if (canceled) return;
      const cards = instance.createCardFieldsOneTimePaymentSession();
      session.current = cards;
      for (const [type, ariaLabel, placeholder] of fields) {
        const field = cards.createCardFieldsComponent({ type, ariaLabel, placeholder, style: { input: { fontSize: "16px", padding: "0", color: "#17201d" } } });
        form.current!.querySelector(`[data-card="${type}"]`)!.replaceChildren(field);
      }
      void cards.on("validitychange", ({ data }) => {
        if (!data?.number || !data.expiry || !data.cvv) return;
        valid.current = fields.every(([key]) => data[key]?.isValid);
        if (valid.current) setInvalid(false);
      }).catch(() => { /* PayPal also validates fields on submit. */ });
      if (!canceled) setState(resuming ? "check" : "ready");
    }
    void mount().catch(() => { if (!canceled) setState("unavailable"); });
    return () => {
      canceled = true;
      const cards = session.current;
      session.current = null;
      cards?.destroy();
    };
  }, [clientId, loaded, resuming, setState]);

  function completePayment() {
    const cards = session.current;
    session.current = null;
    try { cards?.destroy(); } catch { /* Payment is confirmed even if the SDK cleanup fails. */ }
    setState("paid");
  }

  async function pay() {
    if (!id || submitting.current || !session.current || !["ready", "retry", "check"].includes(state)) return;
    if (state !== "check" && valid.current === false) return setInvalid(true);
    submitting.current = true;
    setState("busy");
    try {
      const url = new URL(location.href);
      if (url.searchParams.get("resume") !== id) {
        url.searchParams.set("resume", id);
        history.replaceState(history.state, "", url);
      }
      const order = await cardPayment(id, "start");
      if (!order || typeof order !== "object") throw new Error();
      if (order.retry || state === "check") {
        const status = await cardPayment(id, "confirm");
        if (status === "PAID") return completePayment();
        if (status !== "READY") throw new Error();
        if (state === "check") return setState("retry");
      }
      const result = await session.current.submit(order.orderId);
      if (result.state !== "succeeded") return setState("retry");
      if ((result.data?.orderId && result.data.orderId !== order.orderId) || await cardPayment(id, "confirm") !== "PAID") throw new Error();
      completePayment();
    } catch { setState("check"); }
    finally { submitting.current = false; }
  }

  if (state === "paid") return <div className={styles.cardFields} role="status"><h2>Payment received</h2><p>Thank you. Your print order is confirmed.</p></div>;
  return <form ref={form} id="print-card" className={styles.cardFields} onSubmit={event => { event.preventDefault(); void pay(); }}>
    <Script src="https://www.paypal.com/web-sdk/v6/core" nonce={nonce} data-csp-nonce={nonce} onReady={() => setLoaded(true)} onError={() => setState("unavailable")} />
    <h2>Payment <span><LockKeyhole size={14} aria-hidden="true" />Secure card entry</span></h2>
    {fields.map(([type, label]) => <div key={type}>{label}<div data-card={type} /></div>)}
    <p role="status">{invalid ? "Complete all three card fields." : state === "loading" ? "Loading secure card fields…" :
      state === "unavailable" ? "Card fields are unavailable. Refresh the page to try again." :
      state === "retry" ? "Payment was not completed. Check your card details and try again." :
      state === "check" ? "We couldn’t confirm payment. Check payment status before trying again." :
      state === "busy" ? "Processing payment…" : "Your bank may ask you to verify this payment."}</p>
  </form>;
}
