import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BackLink } from "@/components/ui/back-link";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { publicPrintCollection } from "@/lib/prints/store";
import { getSiteSettings } from "@/lib/site";
import { GalleryCoverForm } from "@/modules/prints/gallery-cover-form";

export default async function PrintGalleryCoverPage({ params }: { params: Promise<{ categoryId: string }> }) {
  await requireAdmin("content:manage");
  const { siteId } = await getSiteSettings();
  const { categoryId } = await params;
  const category = await prisma.printCategory.findUnique({ where: { siteId_id: { siteId, id: categoryId } } });
  if (!category) notFound();
  const { artworks } = await publicPrintCollection(siteId);
  const photos = artworks.filter(photo => photo.category?.id === categoryId && photo.options.length);
  return <div className="stack">
    <header className="page-header">
      <BackLink href="/admin/modules/content/prints" size="sm" variant="ghost"><ArrowLeft size={15} /> Prints</BackLink>
      <h1>{category.name}</h1>
    </header>
    <GalleryCoverForm categoryId={categoryId} savedIds={category.coverPhotoIds} photos={photos.map(({ id, title, previewUrl, width, height }) => ({
      id, title, url: previewUrl, width, height,
    }))} />
  </div>;
}
