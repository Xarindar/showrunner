import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { livePrintsEnabled } from "./provider";

type Art = { id: string; siteId: string; mediaAssetId: string; mediaAsset: { updatedAt: Date } };
export async function previewKeys(art: Art, ref: string, selections: Record<string, string>) {
  const { moulding = "", ...rest } = selections;
  const familyKey = createHash("sha256").update(JSON.stringify([
    art.siteId, art.id, art.mediaAssetId, art.mediaAsset.updatedAt, await livePrintsEnabled(art.siteId), ref, Object.entries(rest).sort(),
  ])).digest("hex");
  const key = createHash("sha256").update(JSON.stringify([familyKey, moulding])).digest("hex");
  return { key, familyKey, moulding };
}

export async function cachedMouldings(art: Art, ref: string, effective: Record<string, string>, allowedValues: string[]) {
  const { familyKey } = await previewKeys(art, ref, effective);
  const rows = await prisma.printProductPreview.findMany({ where: { artworkId: art.id, familyKey }, select: { moulding: true, imageUrl: true, label: true } });
  const allowed = new Set(allowedValues);
  return Object.fromEntries(rows.filter(row => allowed.has(row.moulding)).map(row => [row.moulding, { imageUrl: row.imageUrl, moulding: row.label }]));
}
