
"use client";

import { useState } from "react";
import { Field, Input, Select } from "@/components/ui/field";
import { printShippingRegions } from "@/lib/prints/shipping-address";
import type { StudioPrintAddress } from "@/lib/prints/studio-print-details";
import styles from "./studio-print.module.css";

export type StudioShippingCountry = { code: string; label: string };

export function StudioAddressFields({ value, countries, section = "shipping" }: {
  value?: Partial<StudioPrintAddress> | null;
  countries: StudioShippingCountry[];
  section?: string;
}) {
  const [country, setCountry] = useState(value?.country || "US");
  const regions = printShippingRegions[country];
  const auto = (field: string) => `section-${section} shipping ${field}`;
  return <div className={styles.fields}>
    <Field label="Recipient"><Input name="name" autoComplete={auto("name")} defaultValue={value?.name} maxLength={100} required /></Field>
    <Field label="Country"><Select name="country" autoComplete={auto("country")} value={country}
      onChange={event => setCountry(event.currentTarget.value)} required>
      {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
    </Select></Field>
    <div className={styles.wide}><Field label="Street address"><Input name="addr1" autoComplete={auto("address-line1")} defaultValue={value?.addr1} maxLength={100} required /></Field></div>
    <div className={styles.wide}><Field label="Apartment, suite or unit (optional)"><Input name="addr2" autoComplete={auto("address-line2")} defaultValue={value?.addr2} maxLength={100} /></Field></div>
    <Field label="City"><Input name="city" autoComplete={auto("address-level2")} defaultValue={value?.city} maxLength={100} required /></Field>
    <Field label={country === "US" ? "State" : country === "CA" ? "Province or territory" : "Region (optional)"}>
      {regions ? <Select key={country} name="state" autoComplete={auto("address-level1")} defaultValue={value?.country === country ? value?.state : ""} required>
        <option value="">Choose a region</option>
        {regions.map(region => <option key={region} value={region}>{region}</option>)}
      </Select> : <Input key={country} name="state" autoComplete={auto("address-level1")} defaultValue={value?.country === country ? value.state : ""} maxLength={100} />}
    </Field>
    <Field label={country === "US" ? "ZIP code" : regions ? "Postal code" : "Postal code (optional)"}>
      <Input name="zip" autoComplete={auto("postal-code")} defaultValue={value?.zip} maxLength={100} required={Boolean(regions)}
        pattern={country === "US" ? "[0-9]{5}(?:-[0-9]{4})?" : country === "CA" ? "[A-Za-z][0-9][A-Za-z] ?[0-9][A-Za-z][0-9]" : undefined} />
    </Field>
    <Field label="Phone (optional)"><Input type="tel" name="phone" autoComplete={auto("tel")} defaultValue={value?.phone} maxLength={40} /></Field>
    <Field label="Email (optional)"><Input type="email" name="email" autoComplete={auto("email")} defaultValue={value?.email} maxLength={254} /></Field>
  </div>;
}

export function StudioAddress({ address, countries }: { address: StudioPrintAddress; countries: StudioShippingCountry[] }) {
  return <address className={styles.address}>
    <span>{address.name}</span>
    <span>{address.addr1}</span>
    {address.addr2 && <span>{address.addr2}</span>}
    <span>{[address.city, [address.state, address.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span>
    <span>{countries.find(({ code }) => code === address.country)?.label || address.country}</span>
    {address.email && <span>{address.email}</span>}
    {address.phone && <span>{address.phone}</span>}
  </address>;
}
