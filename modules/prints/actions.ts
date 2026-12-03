"use server";
import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { printOptionsSchema } from "@/lib/prints/validation";
import { artworkSourceWhere, storePrintOptions } from "@/lib/prints/store";
import { encryptWhccKey, localPrintFixturesEnabled, validateWhccTestKey } from "@/lib/prints/whcc";

export type PrintActionState = { error?: string; message?: string; revision?: number; id?: string };

export async function saveArtwork(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  const actor = await requireAdmin("content:manage");
  const { siteId } = await getSiteSettings();
  const id = String(form.get("id") || "");
  const revision = Number(form.get("revision"));
  const failure = (error: string): PrintActionState => ({ error, id, revision: Number.isSafeInteger(revision) ? revision : 0 });
  const mediaAssetId = String(form.get("mediaAssetId") || "");
  const title = String(form.get("title") || "").trim();
  if (!title || title.length > 160) return failure("Enter an artwork title of 160 characters or fewer.");
  const sortOrder = Number(form.get("sortOrder") || 0);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99999) return failure("Choose a position from 0 to 99999.");
  let options;
  try { options = printOptionsSchema.parse(JSON.parse(String(form.get("options") || ""))); }
  catch { return failure("Choose unique sizes and finishes, each with a retail price above zero."); }
  const catalog = await storePrintOptions(siteId);
  const previous = id ? await prisma.printArtwork.findFirst({ where: { id, siteId }, select: { options: true, published: true } }) : null;
  const prior = previous ? printOptionsSchema.parse(previous.options) : [];
  const selected = options.map(o => (!o.product?.startsWith("whcc-") && prior.find(p => p.id === o.id)) || catalog.get(o.id));
  const checked = printOptionsSchema.safeParse(selected);
  if (!checked.success) return failure("Choose available options from Products.");
  options = checked.data;
  let saved;
  try {
    saved = await prisma.$transaction(async tx => {
      const data = { title, options, sortOrder, published: form.get("published") === "on" };
      if (!id || data.published) {
        const asset = await tx.mediaAsset.findFirst({ where: { ...artworkSourceWhere(siteId), id: mediaAssetId } });
        if (!asset) throw new Error("Unavailable artwork");
      }
      if (id) {
        const updated = await tx.printArtwork.updateMany({ where: { id, siteId, mediaAssetId, revision }, data: { ...data, revision: { increment: 1 } } });
        if (!updated.count) throw new Error("Stale offer");
        return { id, revision: revision + 1 };
      } else return tx.printArtwork.create({ data: { siteId, mediaAssetId, ...data }, select: { id: true, revision: true } });
    });
    await recordAuditLog({ actor, siteId, action: "prints.artwork_saved", targetType: "print_artwork", targetId: id || mediaAssetId });
  } catch { return failure("Artwork was not saved. Reload to check availability or changes in another window."); }
  revalidatePath("/admin/modules/content/prints");
  const newCatalogOffer = options.some(o => o.dynamic && (!previous?.published || !prior.some(p => p.id === o.id)));
  if (form.get("published") === "on" && newCatalogOffer) {
    const artworkId = saved.id;
    after(async () => {
      const { prepareFramePreviews } = await import("@/lib/prints/prepare-frames");
      await prepareFramePreviews(siteId, artworkId).catch(() => console.warn("Some frame previews will be rendered on demand."));
    });
  }
  return { ...saved, message: form.get("published") === "on" ? "Artwork published to Prints." : "Artwork saved as unpublished." };
}

export async function saveWhccConnection(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  const actor = await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const revision = Number(form.get("revision"));
  if (!Number.isSafeInteger(revision) || revision < 0) return { error: "Reload the WHCC connection before continuing." };
  const intent = String(form.get("intent"));
  const mocked = intent === "mock" || intent === "mock-fail";
  if (mocked && !localPrintFixturesEnabled()) return { error: "Mock connections are only available in the isolated local preview." };
  try {
    if (intent !== "disconnect") {
      const key = mocked ? randomBytes(32).toString("base64url") : String(form.get("apiKey") || "").trim();
      if (mocked) {
        await validateWhccTestKey(key, async () => new Response(JSON.stringify({ contract: "whcc.discovery", operations: [{ method: "GET", path: "/api/v1/catalog/products", writes: false }] }), { status: intent === "mock-fail" ? 401 : 200 }));
      } else await validateWhccTestKey(key);
      const encryptedKey = encryptWhccKey(key, siteId);
      if (revision === 0) await prisma.whccConnection.create({ data: { siteId, encryptedKey, mocked, verifiedAt: new Date() } });
      else {
        const updated = await prisma.whccConnection.updateMany({ where: { siteId, revision }, data: { encryptedKey, mocked, verifiedAt: new Date(), revision: { increment: 1 } } });
        if (!updated.count) return { error: "Connection changed in another window. Reload before replacing it." };
      }
    } else {
      const deleted = await prisma.whccConnection.deleteMany({ where: { siteId, revision } });
      if (!deleted.count) return { error: "Connection changed in another window. Reload before disconnecting." };
    }
    await recordAuditLog({ actor, siteId, action: intent === "disconnect" ? "whcc.disconnected" : "whcc.test_connected", targetType: "whcc_connection", targetId: siteId, metadata: { mocked } });
  } catch { return { error: "Could not verify or change WHCC test access. Check your test key and try again. Your saved connection was not changed." }; }
  revalidatePath("/admin/modules/settings/whcc");
  revalidatePath("/admin/modules/products");
  return { message: intent === "disconnect" ? "WHCC disconnected. The stored key was removed." : mocked ? "Mock WHCC test connected. No request was sent to WHCC." : "WHCC test connection verified and saved." };
}
export async function movePrintArtwork(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  await requireAdmin("content:manage");
  const { siteId } = await getSiteSettings();
  const id = String(form.get("id")), step = String(form.get("direction")) === "earlier" ? -1 : 1;
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string; revision: number }[]>`SELECT id, revision FROM "PrintArtwork" WHERE "siteId" = ${siteId} ORDER BY "sortOrder", title, id FOR UPDATE`;
      if (JSON.stringify(rows.map(row => [row.id, row.revision])) !== form.get("sequence")) throw new Error();
      const index = rows.findIndex(row => row.id === id), next = index + step;
      if (index < 0 || next < 0 || next >= rows.length) throw new Error();
      [rows[index], rows[next]] = [rows[next], rows[index]];
      for (const [sortOrder, row] of rows.entries()) await tx.printArtwork.update({ where: { id: row.id }, data: { sortOrder, revision: { increment: 1 } } });
    });
    revalidatePath("/admin/modules/content/prints");
    return { message: "Storefront order saved." };
  } catch { return { error: "The collection changed. Reload before moving the photograph." }; }
}
