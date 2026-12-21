import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { galleryDownloadPriceSchema, galleryPricing, saveGalleryDownloadPrice } from "@/lib/portfolio/download-pricing";
import { sessionExtraKind } from "./package-fields";
import { sessionPrice } from "./session-input";

type Studio = { siteId: string; enabledModuleIds: readonly string[] };
type PriceDb = Pick<Prisma.TransactionClient, "serviceLibraryItem" | "moduleSetting">;
const kinds = [
  ["finalPhotos", "Extra photo"], ["locations", "Extra location"], ["outfitChanges", "Extra outfit change"]
] as const;

export async function getSessionExtraPrices({ siteId, enabledModuleIds }: Studio, db: PriceDb = prisma) {
  const scheduling = enabledModuleIds.includes("scheduling");
  const [gallery, services] = await Promise.all([
    enabledModuleIds.includes("portfolio") ? galleryPricing(siteId, db) : null,
    scheduling ? db.serviceLibraryItem.findMany({
      where: { siteId, pricingType: "PER_UNIT", priceCents: { not: null } },
      select: { id: true, name: true, deliverables: true, pricingType: true, priceCents: true },
      orderBy: { name: "asc" }
    }) : []
  ]);
  const prices = [];
  if (gallery) {
    prices.push({
      key: gallery.service ? "gallery-" + gallery.service.id : "gallery",
      label: "Extra photo", price: gallery.price, serviceId: null,
      hint: gallery.service ? "Applies to bookings and gallery downloads." : "Applies to gallery downloads."
    });
  }
  for (const [kind, label] of kinds) {
    const matches = services.filter(item => item.id !== gallery?.service?.id && sessionExtraKind(item) === kind);
    for (const item of matches) {
      prices.push({
        key: "service-" + item.id, label, price: item.priceCents!, serviceId: item.id,
        hint: matches.length > 1 || (kind === "finalPhotos" && gallery) ? "Booking add-on · " + item.name : undefined
      });
    }
  }
  return prices;
}

export async function saveSessionExtraPrices(studio: Studio, form: FormData) {
  return prisma.$transaction(async tx => {
    // Rebuild the set of editable services on the server. Never accept an arbitrary library ID.
    const prices = await getSessionExtraPrices(studio, tx);
    const keys = new Set(form.getAll("rate"));
    if (!prices.length || keys.size !== prices.length) throw new Error("Extras changed");
    const changes = [];
    for (const row of prices) {
      if (!keys.has(row.key) || form.get("original-" + row.key) !== String(row.price)) throw new Error("Prices changed");
      const price = (row.serviceId ? sessionPrice : galleryDownloadPriceSchema).parse(form.get(row.key));
      if (price !== row.price) changes.push({ key: row.key, price, serviceId: row.serviceId });
    }
    for (const change of changes) {
      if (!change.serviceId) await saveGalleryDownloadPrice(studio.siteId, change.price, tx);
      else await tx.serviceLibraryItem.update({
        where: { siteId: studio.siteId, id: change.serviceId, pricingType: "PER_UNIT" },
        data: { priceCents: change.price }
      });
    }
    return changes;
  }, { isolationLevel: "Serializable" });
}
