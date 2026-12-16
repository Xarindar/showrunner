
"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Notification } from "@/components/ui/notifications";
import type { StudioPrintAddress } from "@/lib/prints/studio-print-details";
import { saveStudioPrintAddress } from "./studio-address-actions";
import { StudioAddressFields, type StudioShippingCountry } from "./studio-address-fields";

export function StudioAddressForm({ address, revision, countries }: {
  address: StudioPrintAddress | null;
  revision: number;
  countries: StudioShippingCountry[];
}) {
  const [state, dispatch, pending] = useActionState(saveStudioPrintAddress, {});
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.set("revision", String(Math.max(revision, state.revision ?? 0)));
    startTransition(() => dispatch(data));
  }
  return <form className="stack" onSubmit={save}>
    <StudioAddressFields value={address} countries={countries} section="studio" />
    <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save studio address"}</Button></div>
    {state.error && <Notification eventKey={state} tone="danger">{state.error}</Notification>}
    {state.message && <Notification eventKey={state}>{state.message}</Notification>}
  </form>;
}
