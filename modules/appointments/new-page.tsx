import { getPackageFields } from "@/lib/scheduling/package-fields-store";
import { requireAdmin, getAccessibleClientWhere, resolveDataScopeMode, getOwnerStaffIds } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { SessionForm } from "./session-form";
import { loadUnitRates } from "@/lib/scheduling/unit-rates";
import { currentUnitRates, priceSessionOffering, readSessionOffering } from "@/lib/scheduling/session-offering";
import { servicePriceCents, pricingTypeSchema } from "@/lib/scheduling/pricing";
import { notFound } from "next/navigation";

export default async function NewSessionPage({ searchParams }: { searchParams: Promise<{ clientId?: string }> }) {
  const user = await requireAdmin("appointments:manage");
  const settings = await getSiteSettings();
  const staffIds = await resolveDataScopeMode(user, settings.siteId, "appointments") === "ALL" ? undefined : await getOwnerStaffIds(user, settings.siteId);
  const [services, clients, staff, rates, packageFields] = await Promise.all([
    prisma.service.findMany({ where: { siteId: settings.siteId, isActive: true, isOneOff: false }, orderBy: { name: "asc" }, select: { id: true, updatedAt: true, name: true, durationMinutes: true, priceCents: true, pricingType: true, hourlyRate: { select: { id: true, name: true, amountCents: true } }, sessionOffering: true, staffAssignments: { select: { staffId: true } } } }),
    prisma.client.findMany({ where: await getAccessibleClientWhere(user, settings.siteId), orderBy: { name: "asc" }, select: { id: true, name: true, email: true, phone: true } }),
    prisma.staffMember.findMany({ where: { siteId: settings.siteId, isActive: true, ...(staffIds ? { id: { in: staffIds } } : {}) }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.hourlyRate.findMany({ where: { siteId: settings.siteId }, select: { id: true, name: true, amountCents: true } }),
    getPackageFields(settings.siteId)
  ]);
  const offerings = services.map(service => readSessionOffering(service.sessionOffering));
  const unitRates = await loadUnitRates(prisma, settings.siteId, offerings);
  const { clientId } = await searchParams;
  if (clientId && !clients.some(client => client.id === clientId)) notFound();
  return <SessionForm packageFields={packageFields} initialClientId={clientId} rates={rates} services={services.map((service, index) => {
    const stored = offerings[index];
    const offering = stored && currentUnitRates(stored, service.updatedAt, unitRates).offering;
    const pricingType = pricingTypeSchema.parse(service.pricingType);
    return { ...service, pricingType, priceCents: servicePriceCents(service), sessionOffering: offering ? priceSessionOffering(offering, rates, { pricingType, hourlyRateId: service.hourlyRate?.id ?? "" }) : null };
  })} clients={clients} staff={staff} timezone={settings.timezone} />;
}
