"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { validCoverPhotoIds } from "@/lib/prints/gallery-cover";
import { publicPrintCollection } from "@/lib/prints/store";
import { getSiteSettings } from "@/lib/site";

type CoverState = { error?: string; message?: string; savedIds?: string[] };
const id = z.string().regex(/^[\w-]{1,128}$/);

export async function saveGalleryCover(previous: CoverState, form: FormData): Promise<CoverState> {
  const actor = await requireAdmin("content:manage");
  const { siteId } = await getSiteSettings();
  const categoryId = id.safeParse(form.get("categoryId"));
  const layout = z.enum(["automatic", "landscape", "portrait"]).safeParse(form.get("layout"));
  const picks = z.array(id).max(3).safeParse(form.getAll("photo"));
  const failure = (error: string): CoverState => ({ savedIds: previous.savedIds, error });
  if (!categoryId.success || !layout.success || !picks.success) return failure("Choose the photos for this cover.");

  let expected: string[];
  try {
    expected = z.array(id).max(3).parse(JSON.parse(String(form.get("savedIds"))));
  } catch {
    return failure("Reload the gallery cover before saving.");
  }

  const ids = layout.data === "automatic" ? [] : picks.data;
  try {
    if (layout.data !== "automatic") {
      const { artworks } = await publicPrintCollection(siteId);
      const available = artworks.filter(photo => photo.category?.id === categoryId.data && photo.options.length);
      if (ids.length !== (layout.data === "landscape" ? 1 : 3) || !validCoverPhotoIds(ids, available).length) {
        return failure("Choose one landscape photo or three different portrait photos from this gallery.");
      }
    }
    const saved = await prisma.printCategory.updateMany({
      where: { siteId, id: categoryId.data, coverPhotoIds: { equals: expected } },
      data: { coverPhotoIds: ids },
    });
    if (!saved.count) return failure("The gallery cover changed. Reload before saving.");
    await recordAuditLog({ actor, siteId, action: "prints.gallery_cover_saved", targetType: "print_category", targetId: categoryId.data });
  } catch {
    return failure("Could not save the gallery cover. Try again.");
  }
  revalidatePath("/admin/modules/content/prints");
  revalidatePath(`/admin/modules/content/prints/categories/${categoryId.data}`);
  return { savedIds: ids, message: "Gallery cover saved." };
}
