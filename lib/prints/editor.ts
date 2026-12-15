import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assignedOffer, configureProduct } from "./configure";
import { configuredPrintPrice } from "./pricing";
import { livePrintsEnabled, liveWhccClient, whccRequest } from "./provider";
import { labImageUrl, localPrintImageUrl } from "./source";
import { hostedPrintSandboxEnabled, localPrintFixturesEnabled } from "./whcc";
import { galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { assignedGalleryPrint, galleryPrintImagePath, galleryPrintOffer, gallerySourceSchema } from "./gallery-shop";
import { MAX_PRINT_CART_ITEMS, printFinishLabel } from "@/clients/print-preview/catalog";

const uuid = z.string().uuid();
const trim = z.string().trim().min(1).max(250);
const hour = 60 * 60_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function editorCallbackOrigin() {
  const configured = process.env.WHCC_EDITOR_CALLBACK_ORIGIN || process.env.NEXT_PUBLIC_APP_URL;
  if (configured && URL.canParse(configured)) {
    const url = new URL(configured);
    if (url.protocol === "https:" && !url.username && !url.password) return url.origin;
  }
  return null;
}

export async function printEditorEnvironment(siteId: string) {
  if (!editorCallbackOrigin()) return null;
  if (await livePrintsEnabled(siteId)) return "live";
  if ((localPrintFixturesEnabled() || hostedPrintSandboxEnabled(siteId)) && await prisma.whccConnection.count({ where: { siteId, mocked: false } })) return "test";
  return null;
}

export async function openPrintEditor(siteId: string, artworkId: string, offerId: string, origin: string, returnPath: string, selections?: Record<string, string>, galleryGrant?: string, quick = false) {
  const galleryPreview = ["/prints?gallery-print", "/jazz/prints?gallery-print"].includes(returnPath);
  if (!galleryPreview && !["/prints", "/jazz/prints"].includes(returnPath)) return null;
  const environment = await printEditorEnvironment(siteId);
  const callbackOrigin = editorCallbackOrigin();
  if (!environment || !callbackOrigin || !uuid.safeParse(offerId).success) return null;
  if (galleryGrant && (!galleryPreview || environment !== "live")) return null;
  if (galleryPreview && !galleryGrant && (environment !== "test" || !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))) return null;
  const gallery = galleryGrant ? await assignedGalleryPrint(siteId, galleryGrant, artworkId, offerId) : null;
  const item = galleryGrant ? gallery : await assignedOffer(siteId, artworkId, offerId);
  if (!item?.offer.dynamic || (quick && (!gallery || selections))) return null;
  const galleryLab = gallery ? await liveWhccClient(siteId) : null;
  if (gallery && !galleryLab) return null;
  const request = galleryLab?.request ?? ((path: string, body?: unknown) => whccRequest(siteId, path, body));
  const options = await configureProduct(siteId, item.offer, item.markupBps, selections ?? item.offer.selections);
  if (!options.ready) return null;
  if (quick && options.priceCents !== configuredPrintPrice(item.offer, item.offer.costCents, item.markupBps).priceCents) return null;
  const sample = gallery ? undefined : localPrintImageUrl(item.art.mediaAssetId);
  const image = gallery ? {
    url: new URL(await galleryPrintImagePath(gallery.source, true), process.env.NEXT_PUBLIC_APP_URL).href,
    printUrl: new URL(await galleryPrintImagePath(gallery.source, false), process.env.NEXT_PUBLIC_APP_URL).href,
  } : {
    url: sample || labImageUrl(siteId, item.art.id, true, 24 * hour),
    printUrl: sample || labImageUrl(siteId, item.art.id, false, 10 * 24 * hour),
  };
  const built = await request("commerce/configured-products", {
    configuredProducts: [{ productId: item.offer.ref, selections: options.effective, images: [image] }],
  });
  const configured = z.object({ configuredProductId: trim, productId: trim, status: z.enum(["ready", "processing"]) }).parse(built.items?.[0]);
  // The editor snapshots the artwork when the link is created.
  let status: string | undefined = configured.status;
  for (const delay of [2500, 3000, 4000, 5000, 7500]) {
    if (status !== "processing") break;
    await new Promise(resolve => setTimeout(resolve, delay));
    const progress = await request("commerce/configured-products?ids=" + encodeURIComponent(configured.configuredProductId));
    status = progress.items?.find((row: { configuredProductId: string }) => row.configuredProductId === configured.configuredProductId)?.status;
  }
  if (status !== "ready") throw new Error("The photo could not be prepared for editing.");

  const token = randomBytes(32).toString("hex");
  await prisma.printEditorSession.deleteMany({ where: { siteId, expiresAt: { lte: new Date() } } });
  const session = await prisma.printEditorSession.create({ data: {
    siteId, artworkId, offerId, environment, providerItemId: configured.configuredProductId, providerProductId: configured.productId,
    ...(gallery ? { gallerySource: { ...gallery.source, title: gallery.art.title } } : {}),
    returnUrl: new URL(returnPath, origin).href, returnTokenHash: quick ? null : hash(token), completedAt: quick ? new Date() : null, expiresAt: new Date(Date.now() + 24 * hour),
  } });
  if (quick) {
    const review = await printEditorReview(siteId, session.id);
    if (!review || review.priceCents !== options.priceCents) return null;
    return session.id;
  }
  return printEditLink(session, callbackOrigin, token, false);
}

async function printEditLink(session: { id: string; siteId: string; providerItemId: string; environment: string }, callbackOrigin: string, token: string, reopen: boolean) {
  const callback = new URL("/api/prints/editor-return", callbackOrigin);
  callback.searchParams.set("session", session.id);
  callback.searchParams.set("token", token);
  if (reopen) callback.searchParams.set("cart", "1");
  const edit = await whccRequest(session.siteId, "commerce/configured-products/" + encodeURIComponent(session.providerItemId) + "/edit-link", {
    redirects: {
      complete: { text: reopen ? "Save to cart" : "Add to cart", url: callback.href + "&item=%EDITOR_ID%" },
      cancel: { text: reopen ? "Back to cart" : "Back to Jazzr", url: callback.href + "&cancel=1" },
    },
    settings: { hidePricing: true, disableUploads: true, productSwitcher: false, sizeSelector: true,
      quantitySelector: false, multiProduct: false, addToProject: false, wallArrangement: false },
  });
  const url = new URL(edit.actions.edit.url);
  const host = session.environment === "live" ? "https://editor.dragdrop.design" : "https://editor-stage.dragdrop.design";
  if (url.origin !== host || url.username || url.password) throw new Error("Unrecognized print editor.");
  return url.href;
}

export async function orderedPrints(db: Pick<Prisma.TransactionClient, "printCheckout">, siteId: string, designs: string[]) {
  if (!designs.length) return new Set<string>();
  const orders = await db.printCheckout.findMany({
    where: {
      siteId, orderId: { not: null },
      AND: [
        { OR: [{ offerId: { startsWith: "cart." } }, { offerId: { startsWith: "editor." } }] },
        { OR: designs.map(id => ({ offerId: { contains: id } })) },
      ],
    },
    select: { offerId: true },
  });
  return new Set(orders.flatMap(({ offerId }) => offerId.split(".")[1].split(",")));
}

export async function reopenPrintEditor(siteId: string, design: string, origin: string) {
  const callbackOrigin = editorCallbackOrigin();
  if (!callbackOrigin) return null;
  const item = await loadPrintEditor(siteId, design);
  if (!item || new URL(item.session.returnUrl).origin !== origin) return null;
  const { session } = item;
  const token = randomBytes(32).toString("hex");

  // Serialize edit handoffs and payment for this design. A failed link request rolls back the cart state.
  return prisma.$transaction(async tx => {
    const changed = await tx.printEditorSession.updateMany({
      where: { id: session.id, siteId, returnTokenHash: session.returnTokenHash, completedAt: session.completedAt, expiresAt: { gt: new Date() } },
      data: { returnTokenHash: hash(token), completedAt: null },
    });
    if (changed.count !== 1) return null;
    if ((await orderedPrints(tx, siteId, [session.id])).has(session.id)) throw new Error("Payment has already started for this print.");
    return printEditLink(session, callbackOrigin, token, true);
  }, { timeout: 20000 });
}

export async function acceptPrintEditorReturn(params: URLSearchParams) {
  const id = uuid.safeParse(params.get("session"));
  const token = params.get("token") || "";
  if (!id.success || !/^[a-f0-9]{64}$/.test(token)) return null;
  const where = { id: id.data, returnTokenHash: hash(token), expiresAt: { gt: new Date() } };
  const session = await prisma.printEditorSession.findFirst({ where });
  if (!session) return null;
  const canceled = params.get("cancel") === "1";
  const returnedItem = params.get("item") || "";
  if (!canceled && returnedItem !== session.providerItemId) {
    // The simple editor returns a design ID. Calculate resolves it to the original configured item.
    if (!/^dsp[\w-]{5,120}$/.test(returnedItem) || session.environment !== await printEditorEnvironment(session.siteId)) return null;
    const basket = await whccRequest(session.siteId, "commerce/submissions/calculate", {
      items: [{ configuredProductId: returnedItem, quantity: 1 }], shipping: {},
    });
    const match = basket.items?.[0];
    if (match?.configuredProductId !== session.providerItemId || match.productId !== session.providerProductId) return null;
  }
  const consumed = await prisma.printEditorSession.updateMany({ where, data: {
    returnTokenHash: null, completedAt: canceled ? null : new Date(),
  } });
  if (consumed.count !== 1) return null;
  const url = new URL(session.returnUrl);
  if (!canceled) {
    url.searchParams.set("design", session.id);
    if (url.searchParams.has("gallery-print")) url.searchParams.set("photo", session.artworkId);
  } else if (params.get("cart") === "1") url.searchParams.set("cart", "");
  else url.searchParams.set("photo", session.artworkId);
  return url;
}

async function loadPrintEditor(siteId: string, design: string, artworkId?: string, finished = false) {
  if (!uuid.safeParse(design).success) return null;
  const session = await prisma.printEditorSession.findFirst({ where: {
    id: design, siteId, artworkId, completedAt: finished ? { not: null } : undefined, expiresAt: { gt: new Date() },
  } });
  if (!session || session.environment !== await printEditorEnvironment(siteId)) return null;
  const gallery = session.gallerySource == null ? null : gallerySourceSchema.extend({ title: trim }).safeParse(session.gallerySource).data;
  const selection = gallery && await galleryShoppingSelection(siteId, gallery.galleryId, gallery.accessId);
  if (session.gallerySource != null && (!gallery || gallery.siteId !== siteId || gallery.itemId !== session.artworkId ||
      !selection?.assets.some(row => row.itemId === gallery.itemId && row.asset.id === gallery.assetId))) return null;
  const item = gallery ? await galleryPrintOffer(gallery, session.offerId, gallery.title) : await assignedOffer(siteId, session.artworkId, session.offerId);
  if (!item?.offer.dynamic) return null;
  const clientPhoto = Boolean(gallery) || new URL(session.returnUrl).searchParams.has("gallery-print");
  return { ...item, session, clientPhoto, accessId: gallery?.accessId, purchaseId: selection?.purchaseId, downloads: selection?.downloads };
}

export function finishedPrintEditor(siteId: string, design: string, artworkId?: string) {
  return loadPrintEditor(siteId, design, artworkId, true);
}

export function parsePrintCart(value: string) {
  if (value.length > 37 * MAX_PRINT_CART_ITEMS) return null;
  const ids = value.split(",");
  return ids.length <= MAX_PRINT_CART_ITEMS && new Set(ids).size === ids.length &&
    ids.every(id => uuid.safeParse(id).success) ? ids : null;
}

export async function finishedPrintCart(siteId: string, designs: string[], firstArtwork?: string) {
  const items = await Promise.all(designs.map((id, index) => finishedPrintEditor(siteId, id, index === 0 ? firstArtwork : undefined)));
  if (!items.every(item => item !== null)) return null;
  return items.every(item => item.accessId === items[0]?.accessId) ? items : null;
}

const editItem = z.object({
  configuredProductId: trim, productId: trim, quantity: z.literal(1), isValidForOrder: z.literal(true),
  unitPrice: z.object({ code: z.literal("USD"), value: z.string().regex(/^\d+(?:\.\d{1,2})?$/) }),
  previewUrl: z.string().url().nullish(),
  primaryDisplayName: z.string().trim().max(250).optional(),
  selectionsSummary: z.array(z.object({ id: trim, name: trim, description: z.string().max(500) })),
});

export function readEditedItem(item: unknown, expectedId: string, expectedProduct?: string) {
  const parsed = editItem.parse(item);
  if (parsed.configuredProductId !== expectedId || (expectedProduct && parsed.productId !== expectedProduct)) {
    throw new Error("The print no longer matches the design.");
  }
  return parsed;
}

export function editorFingerprint(item: ReturnType<typeof readEditedItem>) {
  if (!item.previewUrl) throw new Error("The print preview is still being prepared.");
  const selections = item.selectionsSummary.map(({ id, description }) => [id, description]).sort(([a], [b]) => a.localeCompare(b));
  return hash(JSON.stringify([item.productId, item.unitPrice.value, item.previewUrl, selections]));
}

export async function printEditorReview(siteId: string, design: string) {
  return (await printEditorCartReview(siteId, [design]))[0].print;
}

export async function printEditorCartReview(siteId: string, designs: string[]) {
  const [selections, ordered] = await Promise.all([
    Promise.all(designs.map(id => loadPrintEditor(siteId, id))),
    orderedPrints(prisma, siteId, designs),
  ]);
  const items = selections.flatMap(item => item?.session.completedAt ? [{ configuredProductId: item.session.providerItemId, quantity: 1 }] : []);
  const basket = items.length ? await whccRequest(siteId, "commerce/submissions/calculate", { items, shipping: {} }) : null;
  return selections.map((item, index) => ({
    design: designs[index],
    ordered: ordered.has(designs[index]),
    editable: Boolean(item) && !ordered.has(designs[index]),
    editing: item && !item.session.completedAt ? { title: item.clientPhoto ? "Photo print" : item.art.title } : null,
    print: item?.session.completedAt ? reviewEditorItem(item, basket?.items?.find((row: { configuredProductId: string }) => row.configuredProductId === item.session.providerItemId)) : null,
  }));
}

function reviewEditorItem(item: NonNullable<Awaited<ReturnType<typeof finishedPrintEditor>>>, result: unknown) {
  const { session, offer } = item;
  const row = readEditedItem(result, session.providerItemId, session.providerProductId);
  const { priceCents, upgradeCents } = configuredPrintPrice(offer, Math.round(Number(row.unitPrice.value) * 100), item.markupBps);
  if (priceCents === null) return null;
  return {
    artworkId: session.artworkId, slug: "whcc-print-" + offer.id,
    title: item.clientPhoto ? row.primaryDisplayName || offer.name : item.art.title,
    clientPhoto: item.clientPhoto, product: row.primaryDisplayName || offer.name, priceCents, upgradeCents,
    previewUrl: row.previewUrl?.startsWith("https://") ? row.previewUrl : null,
    selections: row.selectionsSummary.filter(field => field.id !== "size" && field.id !== "printing_material")
      .map(({ name, description }) => ({
        name, description: name.toLowerCase() === "paper" ? printFinishLabel(description.replace(/ surface$/i, "")) : description,
      })),
  };
}
