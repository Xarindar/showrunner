import { requireAdmin } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { prisma } from "@/lib/prisma";
import { artworkSourceWhere, storePrintOptions } from "@/lib/prints/store";
import { printOptionsSchema } from "@/lib/prints/validation";
import { ArtworkEditor } from "@/modules/prints/artwork-editor";
import { ButtonLink } from "@/components/ui/button";
export const dynamic = "force-dynamic";
export default async function PrintsPage() {
  await requireAdmin("content:manage");
  const { siteId } = await getSiteSettings();
  const [assets, rows, catalog] = await Promise.all([
    prisma.mediaAsset.findMany({ where: artworkSourceWhere(siteId), select: { id: true, alt: true, filename: true }, orderBy: { createdAt: "desc" } }),
    prisma.printArtwork.findMany({ where: { siteId }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }, { id: "asc" }] }),
    storePrintOptions(siteId)
  ]);
  const offers = rows.map(row => ({ id: row.id, mediaAssetId: row.mediaAssetId, title: row.title, sortOrder: row.sortOrder, published: row.published, revision: row.revision, options: printOptionsSchema.parse(row.options) }));
  return <div className="stack"><header className="page-header"><h1>Prints</h1><ButtonLink href="/admin/modules/content" variant="secondary">Back to Content</ButtonLink></header><ArtworkEditor offers={offers} assets={assets} catalog={[...catalog.values()]} /></div>;
}
