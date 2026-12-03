import "server-only";
import { prisma } from "@/lib/prisma";
import { assignedOffer, configureProduct } from "./configure";
import { cachedMouldings } from "./render-cache";
import { renderOffer } from "./preview";
import { printOptionsSchema } from "./validation";

export async function prepareFramePreviews(siteId: string, artworkId: string) {
  const art = await prisma.printArtwork.findFirst({ where: { id: artworkId, siteId, published: true }, select: { options: true } });
  if (!art) return;
  const offers = printOptionsSchema.parse(art.options).filter(o => o.dynamic);
  for (const option of offers.filter(o => o.product !== "whcc-framed-print")) {
    const item = await assignedOffer(siteId, artworkId, option.id);
    if (!item) continue;
    try {
      const config = await configureProduct(siteId, item.offer, item.markupBps, {});
      if (config.ready) await renderOffer(item.art, item.offer.ref, config.effective);
      if (item.offer.ref === "gallery-wrap") {
        const edge = config.fields.find(field => field.key === "gallery_wrap_edge");
        for (const value of edge?.values || []) {
          if (value.id === edge?.value) continue;
          const variant = await configureProduct(siteId, item.offer, item.markupBps, { gallery_wrap_edge: value.id });
          if (variant.ready) await renderOffer(item.art, item.offer.ref, variant.effective);
        }
      }
    } catch { console.warn("A default product preview will be prepared on demand."); }
  }
  const offer = offers.find(o => o.product === "whcc-framed-print");
  const item = offer && await assignedOffer(siteId, artworkId, offer.id);
  if (!item) return;
  const configure = (choices: Record<string, string>) => configureProduct(siteId, item.offer, item.markupBps, choices);
  const initial = await configure({});
  const frames = initial.fields.find(field => field.key === "moulding")?.values || [];
  const prepared = await cachedMouldings(item.art, item.offer.ref, initial.effective, frames.map(frame => frame.id));
  let pending = frames.filter(frame => !prepared[frame.id]);
  for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
    const failed: typeof frames = [];
    for (let i = 0; i < pending.length; i += 4) {
      const batch = pending.slice(i, i + 4);
      const results = await Promise.allSettled(batch.map(async frame => {
        const config = await configure({ moulding: frame.id });
        if (config.ready) await renderOffer(item.art, item.offer.ref, config.effective);
      }));
      results.forEach((result, index) => { if (result.status === "rejected") failed.push(batch[index]); });
    }
    pending = failed;
  }
  if (pending.length) throw new Error(`Could not prepare ${pending.length} frame previews.`);
}
