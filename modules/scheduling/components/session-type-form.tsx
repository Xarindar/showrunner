"use client";
import type { PackageField } from "@/lib/scheduling/package-fields";
import { BackLink } from "@/components/ui/back-link";

import { useActionState, useState, type ComponentProps } from "react";
import type { Service } from "@prisma/client";
import { ArrowLeft, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Notification } from "@/components/ui/notifications";
import { AdminMobileHeaderSlot } from "@/shell/admin-mobile-header";
import { nonEmptyStringArrayFromUnknown } from "@/lib/format";
import { pricingTypeSchema, type HourlyRate } from "@/lib/scheduling/pricing";
import type { BookingDocument } from "@/lib/scheduling/booking-documents";
import type { BookingRule } from "@/lib/scheduling/booking-rules";
import type { SessionOffering } from "@/lib/scheduling/session-offering";
import { createServiceAction, updateSessionTypeAction } from "../actions";
import { ServiceTagsField } from "./service-tags-field";
import { SessionPackagesEditor } from "./session-packages-editor";
import { SessionDraftGuard, revealInvalidSessionField } from "./session-draft-guard";
import { ServiceMediaFields } from "./service-media-fields";
import { ServicePresetField } from "./service-preset-field";
import { ServiceBookingRulesTable } from "./service-booking-rules-table";
import styles from "../service-editor.module.css";

type InitialSession = Pick<Service, "bookingDocumentSelection" | "id" | "updatedAt" | "name" | "description" | "category" | "tags" | "isActive" | "location" | "durationMinutes" | "priceCents" | "pricingType" | "hourlyRateId" | "bufferBeforeMinutes" | "bufferAfterMinutes" | "minimumNoticeHours" | "maxAdvanceDays" | "slotIntervalMinutes" | "bookingRules" | "intakePrompt" | "policyText" | "requirePolicy" | "requestOnly" | "waitlistEnabled">;

export function SessionTypeForm({ packageFields, canUpload, rates, tags, bookingDocuments = [], categoryOptions = [], availableRules, intakeOptions, policyOptions, initialService, initialOffering, initialMedia }: {
  packageFields?: PackageField[];
  bookingDocuments?: BookingDocument[]; canUpload: boolean; rates: HourlyRate[]; tags: string[]; categoryOptions?: string[];
  availableRules?: BookingRule[]; intakeOptions?: string[]; policyOptions?: string[];
  initialService?: InitialSession; initialOffering?: SessionOffering | null; initialMedia?: Omit<ComponentProps<typeof ServiceMediaFields>, "canUpload">;
}) {
  const [state, action, pending] = useActionState(initialService ? updateSessionTypeAction : createServiceAction, { error: "" });
  const formId = initialService ? "service-core-form" : "new-session-type-form";
  const detailsId = initialService ? "session-details-title" : "new-session-details-title";
  const [title, setTitle] = useState(initialService?.name ?? "New session");
  return <div className={`${styles.page} stack product-studio-page product-editor-page service-editor-page has-mobile-shell-header`}>
    <AdminMobileHeaderSlot backHref="/admin/modules/services" title={title} />
    <header className="page-header service-studio-header"><div className={styles.heading}>
      <BackLink href="/admin/modules/services" size="sm" variant="ghost"><ArrowLeft size={15} />Services</BackLink>
      <h1>{title}</h1>
      {initialService && <span className={initialService.isActive ? "ui-badge ui-badge-success" : "ui-badge"}>{initialService.isActive ? "active" : "draft"}</span>}
    </div></header>
    <form id={formId} action={action} className="product-studio-save-grid" onReset={event => event.preventDefault()} onInvalidCapture={revealInvalidSessionField} aria-busy={pending}>
      {initialService && <>
        <input name="id" type="hidden" value={initialService.id} />
        <input name="updatedAt" type="hidden" value={initialService.updatedAt.toISOString()} />
        <input name="location" type="hidden" value={initialService.location || ""} />
      </>}
      <main className={`product-studio-main ${styles.detailsMain}`}>
        <section className="studio-panel ui-section-card" aria-labelledby={detailsId}>
          <div className="ui-section-header"><h2 id={detailsId}>Session details</h2></div>
          <div className="ui-section-body">
            <Field label="Session name"><Input name="name" autoComplete="off" defaultValue={initialService?.name ?? ""}
              onBlur={event => setTitle(event.currentTarget.value.trim() || "New session")} required placeholder="Family session" /></Field>
            <Field label="Description"><Textarea id="service-description" name="description" defaultValue={initialService?.description ?? ""} rows={3} /></Field>
            <ServicePresetField defaultValue={initialService?.category ?? ""} emptyLabel="Uncategorized" id="service-category" label="Category" name="category" newLabel="New category" newPlaceholder="Category name" options={categoryOptions} />
            <ServiceMediaFields canUpload={canUpload} {...initialMedia} />
            <Switch label="Active" name="isActive" variant="inline" defaultChecked={initialService?.isActive ?? false} />
            <ServiceTagsField tags={tags} initialTags={nonEmptyStringArrayFromUnknown(initialService?.tags)} />
          </div>
        </section>
        <SessionPackagesEditor canUpload={canUpload} packageFields={packageFields} initialRates={rates} isNew={!initialService} initialOffering={initialOffering} durationMinutes={initialService?.durationMinutes} priceCents={initialService?.priceCents} initialPricingType={pricingTypeSchema.parse(initialService?.pricingType ?? "FLAT_RATE")} initialHourlyRateId={initialService?.hourlyRateId ?? ""} initialScheduling={initialService} />
        <ServiceBookingRulesTable documents={bookingDocuments} initialSelection={initialService?.bookingDocumentSelection} idPrefix={initialService ? "service" : "new-session"} availableRules={availableRules} intakeOptions={intakeOptions} policyOptions={policyOptions}
          defaultRules={initialService?.bookingRules} defaultIntakePrompt={initialService?.intakePrompt} defaultPolicyText={initialService?.policyText} defaultRequirePolicy={initialService?.requirePolicy} defaultRequestOnly={initialService?.requestOnly} defaultWaitlistEnabled={initialService?.waitlistEnabled} />
      </main>
      {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
      <footer className={styles.saveFooter}>
        <SessionDraftGuard formId={formId} />
        <Button disabled={pending} type="submit"><Save size={16} />{pending ? "Saving…" : "Save session"}</Button>
      </footer>
    </form>
  </div>;
}
