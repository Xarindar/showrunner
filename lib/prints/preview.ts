import "server-only";
import { prisma } from "@/lib/prisma";
import { previewKeys } from "./render-cache";
import type { assignedOffer } from "./configure";
import { whccRequest } from "./provider";
import { labImageUrl } from "./source";
import { localPrintFixturesEnabled } from "./whcc";
import { resolvePrintOffer } from "./checkout";

type Preview = { imageUrl: string; moulding?: string };
const renders = new Map<string, { expires: number; result: Promise<Preview> }>();

async function render(siteId: string, artworkId: string, assetId: string, ref: string, selections: Record<string, string>): Promise<Preview> {
  // Local fixture photos can point to their already-published JPEG equivalents.
  const fixture = localPrintFixturesEnabled() && process.env.WHCC_LOCAL_PREVIEW_IMAGES
    ? JSON.parse(process.env.WHCC_LOCAL_PREVIEW_IMAGES)[assetId] : undefined;
  const imageUrl = typeof fixture === "string" && fixture.startsWith("https://") ? fixture : labImageUrl(siteId, artworkId, true);
  const built = await whccRequest(siteId, "commerce/configured-products", {
    configuredProducts: [{ productId: ref, selections, images: [{ url: imageUrl }] }],
  });
  const id = built.items?.[0]?.configuredProductId;
  if (typeof id !== "string" || !id) throw new Error("WHCC could not start this preview.");
  let status = built.items[0].status;
  for (const delay of [0, 4000, 5000, 7000, 10000, 15000, 20000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (delay && status === "processing") {
      const progress = await whccRequest(siteId, "commerce/configured-products?ids=" + encodeURIComponent(id));
      status = progress.items?.find((row: { configuredProductId: string }) => row.configuredProductId === id)?.status;
    }
    if (status === "failed" || status === "not-found") break;
    if (status === "ready") {
      // Poll returns only status. Calculate returns rendered views and never places an order.
      const basket = await whccRequest(siteId, "commerce/submissions/calculate", { items: [{ configuredProductId: id, quantity: 1 }], shipping: {} });
      const item = basket.items?.find((row: { configuredProductId: string }) => row.configuredProductId === id);
      const url = item?.previews?.[0]?.scale_1024 || item?.previewUrl;
      if (typeof url === "string" && url.startsWith("https://")) {
        const moulding = item.selectionsSummary?.find((field: { id: string }) => field.id === "moulding")?.description;
        return { imageUrl: url, ...(typeof moulding === "string" ? { moulding } : {}) };
      }
    }
  }
  throw new Error("WHCC could not finish this preview.");
}

export async function productPreview(siteId: string, artworkId: string, optionId: string) {
  const item = await resolvePrintOffer(siteId, artworkId, optionId);
  if (!item) return null;
  return renderOffer(item.art, item.offer.ref, item.offer.selections);
}

export async function renderOffer(art: NonNullable<Awaited<ReturnType<typeof assignedOffer>>>["art"], ref: string, selections: Record<string, string>) {
  const { key, familyKey, moulding } = await previewKeys(art, ref, selections);
  const now = Date.now();
  for (const [key, row] of renders) if (row.expires <= now) renders.delete(key);
  const cached = renders.get(key);
  if (cached) return cached.result;
  const result = (async () => {
    const saved = await prisma.printProductPreview.findUnique({ where: { key } });
    if (saved) return { imageUrl: saved.imageUrl, moulding: saved.label || undefined };
    const preview = await render(art.siteId, art.id, art.mediaAssetId, ref, selections);
    const data = { imageUrl: preview.imageUrl, label: preview.moulding || null };
    await prisma.printProductPreview.upsert({ where: { key }, create: { key, familyKey, moulding, artworkId: art.id, ...data }, update: data });
    return preview;
  })();
  if (renders.size >= 256) renders.delete(renders.keys().next().value!);
  renders.set(key, { expires: now + 15 * 60_000, result });
  try { return await result; }
  catch (error) { if (renders.get(key)?.result === result) renders.delete(key); throw error; }
}
