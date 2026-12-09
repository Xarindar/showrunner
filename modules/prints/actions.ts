"use server";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { after } from "next/server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAccessibleMediaWhere, hasAdminPermission, requireAdmin } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { artworkFormatSelectionsSchema, printOptionsSchema, savedArtworkOptionsSchema } from "@/lib/prints/validation";
import { artworkSourceWhere, printPhotoDrivers, printPhotoTypes } from "@/lib/prints/artwork-source";
import { artworkOffer, publishedOption, studioOffers } from "@/lib/prints/pricing";
import { encryptWhccKey, localPrintFixturesEnabled, validateWhccTestKey } from "@/lib/prints/whcc";
import { uploadLibraryAsset } from "@/modules/media/actions";

export type PrintActionState = { error?: string; message?: string; revision?: number; id?: string; markupDraft?: boolean; category?: { id: string; name: string } };

export async function uploadPrintPhoto(form: FormData) {
  await requireAdmin("media:manage");
  const { mediaDriver } = await getSiteSettings();
  const file = form.get("file");
  if (!(file instanceof File) || !printPhotoTypes.some(type => type === file.type)) {
    return { error: "Choose a JPG, PNG, or WebP photo." };
  }
  if (!printPhotoDrivers.some(driver => driver === mediaDriver)) return { error: "Print photo uploads are unavailable with the current media storage." };
  const upload = new FormData();
  upload.set("file", file);
  upload.set("alt", String(form.get("alt") || ""));
  upload.set("folder", String(form.get("folder") || ""));
  return uploadLibraryAsset(upload);
}

export async function createPrintCategory(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  await requireAdmin("content:manage");
  return persistPrintCategory(form);
}

export async function createProductPrintCategory(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  await requireAdmin("products:manage");
  return persistPrintCategory(form);
}

async function persistPrintCategory(form: FormData): Promise<PrintActionState> {
  const { siteId } = await getSiteSettings();
  const name = String(form.get("name") || "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 80) return { error: "Enter a category name of 80 characters or fewer." };
  let category;
  try {
    category = await prisma.printCategory.create({ data: { siteId, name, nameKey: name.normalize("NFKC").toLowerCase() }, select: { id: true, name: true } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A print category with that name already exists." };
    }
    return { error: "Could not create the print category. Try again." };
  }
  revalidatePath("/admin/modules/content/prints");
  revalidatePath("/admin/modules/products");
  return { message: "Print category created.", category };
}

export async function saveArtwork(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  const actor = await requireAdmin("content:manage");
  return persistArtwork(actor, form);
}

export async function saveProductArtwork(_state: PrintActionState, form: FormData): Promise<PrintActionState> {
  const actor = await requireAdmin("products:manage");
  form.delete("sortOrder");
  return persistArtwork(actor, form);
}

async function persistArtwork(actor: Awaited<ReturnType<typeof requireAdmin>>, form: FormData): Promise<PrintActionState> {
  const { siteId } = await getSiteSettings();
  const id = String(form.get("artworkId") || "");
  const revision = Number(form.get("revision"));
  const failure = (error: string): PrintActionState => ({ error, id, revision: Number.isSafeInteger(revision) ? revision : 0 });
  const markupDraft = form.get("intent") === "markup-draft";
  if (markupDraft && !hasAdminPermission(actor, "settings:update")) return failure("You need permission to edit print settings.");
  const mediaAssetId = String(form.get("mediaAssetId") || "");
  if (!mediaAssetId) return failure("Choose a photo before saving.");
  const categoryId = String(form.get("categoryId") || "") || null;
  if (categoryId && !await prisma.printCategory.findUnique({ where: { siteId_id: { siteId, id: categoryId } } })) {
    return failure("Choose a category from this print shop.");
  }
  const title = String(form.get("title") || "").trim();
  if (!title || title.length > 160) return failure("Enter an artwork title of 160 characters or fewer.");
  const sortOrder = form.has("sortOrder") ? Number(form.get("sortOrder")) : undefined;
  if (sortOrder !== undefined && (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99999)) return failure("Choose a position from 0 to 99999.");
  let selections: z.infer<typeof artworkFormatSelectionsSchema>;
  try {
    selections = artworkFormatSelectionsSchema.parse(JSON.parse(String(form.get("selections") ?? "")));
  } catch { return failure("Choose at least one print format."); }
  if (!markupDraft && selections.some(({ mode, fixedPrice }) => mode === "fixed" && (!fixedPrice
    || !/^\d{1,5}(\.\d{1,2})?$/.test(fixedPrice) || Number(fixedPrice) <= 0 || Number(fixedPrice) > 10000))) {
    return failure("Enter a fixed price between $0.01 and $10,000 for each format using Fixed price.");
  }
  const [pricing, previous] = await Promise.all([
    prisma.printPricing.findUnique({ where: { siteId } }),
    id ? prisma.printArtwork.findFirst({ where: { id, siteId }, select: { options: true, published: true } }) : null
  ]);
  const catalog = new Map(studioOffers.parse(pricing?.offers ?? []).map(offer => [offer.id, offer]));
  const prior = previous ? savedArtworkOptionsSchema.parse(previous.options) : [];
  const source = { ...artworkSourceWhere(siteId), id: mediaAssetId };
  const accessibleSource = id ? source : await getAccessibleMediaWhere(actor, siteId, source);
  const published = form.get("published") === "on";
  if (markupDraft) {
    if (selections.some(({ id }) => !catalog.has(id) && !prior.some(option => option.id === id))) {
      return failure("A selected print format is unavailable. Reload before saving.");
    }
    const draft = { title, categoryId, published, selections, ...(sortOrder === undefined ? {} : { sortOrder }) };
    try {
      const saved = await prisma.$transaction(async tx => {
        if (!await tx.mediaAsset.findFirst({ where: accessibleSource, select: { id: true } })) throw new Error("Unavailable artwork");
        if (!id) return tx.printArtwork.create({
          data: { siteId, mediaAssetId, title, categoryId, sortOrder, draft, published: false, options: [] },
          select: { id: true, revision: true },
        });
        const updated = await tx.printArtwork.updateMany({ where: { id, siteId, mediaAssetId, revision }, data: { draft, revision: { increment: 1 } } });
        if (!updated.count) throw new Error("Stale artwork");
        return { id, revision: revision + 1 };
      });
      await recordAuditLog({ actor, siteId, action: "prints.artwork_draft_saved", targetType: "print_artwork", targetId: saved.id });
      revalidatePath("/admin/modules/content/prints");
      revalidatePath("/admin/modules/products");
      return { ...saved, markupDraft: true, message: "Print photo draft saved." };
    } catch { return failure("The draft could not be saved. Reload to check availability or changes in another window."); }
  }
  if (pricing?.markupBps == null && selections.some(({ mode }) => mode === "markup")) {
    return failure("Set the default markup in WHCC Settings before saving this price.");
  }
  const selected = selections.map(({ id: optionId, mode, fixedPrice }) => {
    const saved = prior.find(row => row.id === optionId);
    const offer = catalog.get(optionId);
    const override = mode === "fixed" ? Math.round(Number(fixedPrice) * 100) : mode ? null : saved?.retailOverrideCents;
    const markupOverride = mode === "at-cost" ? 0 as const : mode ? undefined : saved?.retailMarkupBps;
    if (!offer) {
      if (saved && mode === "fixed" && !saved.product?.startsWith("whcc-")) return { ...saved, retailOverrideCents: override };
      return mode ? undefined : saved;
    }
    if (!saved && !mode) return undefined;
    const priced = publishedOption(artworkOffer(offer, override), markupOverride ?? pricing?.markupBps ?? null);
    if (!priced) return mode ? undefined : saved;
    return {
      ...priced,
      ...(override === undefined ? {} : { retailOverrideCents: override }),
      ...(markupOverride === undefined ? {} : { retailMarkupBps: markupOverride })
    };
  });
  const checked = printOptionsSchema.safeParse(selected);
  if (!checked.success) return failure("Choose a format with a lab cost, set the default markup in WHCC Settings, or enter a fixed price.");
  const options = checked.data;
  let saved;
  try {
    saved = await prisma.$transaction(async tx => {
      const data = { title, options, draft: Prisma.DbNull, ...(sortOrder === undefined ? {} : { sortOrder }), published,
        ...(form.has("categoryId") ? { categoryId } : {}) };
      if (!id || data.published) {
        const asset = await tx.mediaAsset.findFirst({ where: accessibleSource, select: { id: true } });
        if (!asset) throw new Error("Unavailable artwork");
      }
      if (id) {
        const updated = await tx.printArtwork.updateMany({ where: { id, siteId, mediaAssetId, revision }, data: { ...data, revision: { increment: 1 } } });
        if (!updated.count) throw new Error("Stale offer");
        return { id, revision: revision + 1 };
      } else return tx.printArtwork.create({ data: { siteId, mediaAssetId, ...data }, select: { id: true, revision: true } });
    });
    await recordAuditLog({ actor, siteId, action: "prints.artwork_saved", targetType: "print_artwork", targetId: saved.id });
  } catch { return failure("Artwork was not saved. Reload to check availability or changes in another window."); }
  revalidatePath("/admin/modules/content/prints");
  revalidatePath("/admin/modules/products");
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
    revalidatePath("/admin/modules/products");
    return { message: "Storefront order saved." };
  } catch { return { error: "The collection changed. Reload before moving the photograph." }; }
}
