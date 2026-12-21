"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { clientStatusOptions } from "@/lib/clients/status";
import type { ClientStatusSettings } from "@/lib/clients/status-settings";
import type { ClientVipSettings } from "@/lib/clients/vip-settings";
import styles from "./settings.module.css";

type SettingsForm<T> = { settings: T; action: (data: FormData) => Promise<void> };

export function ClientStatuses({ settings, action }: SettingsForm<ClientStatusSettings>) {
  const [options, setOptions] = useState(() => clientStatusOptions.map(status => {
    const saved = settings.options.find(option => option.value === status.value);
    return { ...status, enabled: Boolean(saved), name: saved?.label ?? status.label };
  }));
  const [selected, setSelected] = useState<string>(settings.defaultStatus);
  return <form action={action} className="stack">
    <Field label="Default status for new clients">
      <Select required value={selected} name="clientDefaultStatus" onChange={event => setSelected(event.target.value)}>
        <option value="" disabled>Choose a status</option>
        {options.filter(option => option.enabled).map(option =>
          <option key={option.value} value={option.value}>{option.name || option.label}</option>)}
      </Select>
    </Field>
    <p className={styles.hint}>Turn on the statuses you use and edit their names. Existing clients keep their status.</p>
    <div className={styles.list}>
      {options.map(({ value, label, enabled, name }) => (
        <div className={styles.statusRow} key={value}>
          <Switch variant="inline" label={label} name="clientStatusEnabled" value={value} checked={enabled}
            onChange={() => {
              if (value === selected) setSelected("");
              setOptions(options.map(item => item.value === value ? { ...item, enabled: !enabled } : item));
            }} />
          {enabled && <Input aria-label={label + " label"} name={"clientStatusLabel_" + value} required maxLength={60} value={name}
            onChange={event => setOptions(options.map(item => item.value === value ? { ...item, name: event.target.value } : item))} />}
        </div>
      ))}
    </div>
    <div className="module-modal-actions"><Button type="submit">Save statuses</Button></div>
  </form>;
}

export function VipSettings({ settings, action }: SettingsForm<ClientVipSettings>) {
  const [enabled, setEnabled] = useState(settings.enabled);
  return <form action={action} className="stack">
    <div className={styles.list}>
      <Switch className={styles.tool} variant="inline" label="Enable VIP status" name="vipEnabled"
        checked={enabled} onChange={event => setEnabled(event.target.checked)} />
      <Switch className={styles.tool} variant="inline" label="Show VIP badges" name="vipBadgesEnabled" defaultChecked={settings.badgesEnabled} />
    </div>
    <div hidden={!enabled}>
      <div className="stack">
        <p className={styles.hint}>Clients qualify when they meet any rule you turn on.</p>
        <div className={styles.list}>
          <section className={styles.scope}>
            <Switch variant="inline" label="Amount spent" name="vipSpendEnabled" defaultChecked={settings.spend.enabled} />
            <Field label="Minimum spend (USD)">
              <Input type="number" min={enabled ? "0.01" : undefined} step={enabled ? "0.01" : "any"} required={enabled} name="vipSpendAmount" defaultValue={(settings.spend.thresholdCents / 100).toFixed(2)} />
            </Field>
            <Field label="Count spending over">
              <Select name="vipSpendWindow" defaultValue={settings.spend.window}>
                <option value="lifetime">All time</option>
                <option value="12-months">Last 12 months</option>
                <option value="24-months">Last 24 months</option>
              </Select>
            </Field>
            <Switch variant="inline" label="Count paid invoices and orders" name="vipPaidRevenueEnabled" defaultChecked={settings.paidRevenueEnabled} />
          </section>
          <section className={styles.scope}>
            <Switch variant="inline" label="Completed appointments" name="vipAppointmentCountEnabled" defaultChecked={settings.appointments.enabled} />
            <Field label="Minimum appointments"><Input type="number" min={enabled ? "1" : undefined} step={enabled ? "1" : "any"} required={enabled} name="vipAppointmentCount" defaultValue={settings.appointments.threshold} /></Field>
          </section>
          <section className={styles.scope}>
            <Switch variant="inline" label="Time as a client" name="vipLoyaltyEnabled" defaultChecked={settings.loyalty.enabled} />
            <Field label="Minimum time"><Input type="number" min={enabled ? "1" : undefined} step={enabled ? "1" : "any"} required={enabled} name="vipLoyaltyLength" defaultValue={settings.loyalty.length} /></Field>
            <Field label="Time unit">
              <Select name="vipLoyaltyUnit" defaultValue={settings.loyalty.unit}>
                <option value="months">Months</option>
                <option value="years">Years</option>
              </Select>
            </Field>
          </section>
        </div>
      </div>
    </div>
    <div className="module-modal-actions"><Button type="submit">Save VIP settings</Button></div>
  </form>;
}
