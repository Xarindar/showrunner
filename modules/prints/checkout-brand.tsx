"use client";

import { useId, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import styles from "@/app/prints/checkout/[artworkId]/checkout.module.css";

export function CheckoutBrand({ homeHref }: { homeHref?: string }) {
  const [open, setOpen] = useState(false);
  const title = useId();
  const description = useId();

  if (!homeHref) return <span className="print-wizard__brand">Jazzr</span>;

  return <>
    <button type="button" className={`print-wizard__brand ${styles.brandButton}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>Jazzr</button>
    <Dialog open={open} onClose={() => setOpen(false)} className={styles.exitDialog} aria-labelledby={title} aria-describedby={description}>
      <h2 id={title}>Leave checkout?</h2>
      <p id={description}>Your prints will stay in your cart.</p>
      <div className={styles.exitActions}>
        <a href={homeHref}>Leave checkout</a>
        <button type="button" autoFocus onClick={() => setOpen(false)}>Stay in checkout</button>
      </div>
    </Dialog>
  </>;
}
