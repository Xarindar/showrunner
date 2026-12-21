import type { Prisma } from "@prisma/client";
import { currentUnitRates, type SessionOffering } from "./session-offering";

export async function loadUnitRates(db: Pick<Prisma.TransactionClient, "serviceLibraryItem">, siteId: string, offerings: (SessionOffering | null)[]) {
  const ids = offerings.flatMap(offering => offering?.addOns.flatMap(item =>
    item.pricingType === "PER_UNIT" && item.libraryItemId ? [item.libraryItemId] : []) ?? []);
  if (!ids.length) return [];
  return db.serviceLibraryItem.findMany({
    where: { siteId, id: { in: [...new Set(ids)] } },
    select: { id: true, pricingType: true, priceCents: true, updatedAt: true }
  });
}

export async function bookingUnitRates(db: Pick<Prisma.TransactionClient, "serviceLibraryItem">, siteId: string, offering: SessionOffering, updatedAt: Date) {
  return currentUnitRates(offering, updatedAt, await loadUnitRates(db, siteId, [offering]));
}
