import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assignedOffer, configureProduct } from "./configure";
import { configuredPrintPrice, wallPrintPreset } from "./pricing";
import { livePrintsEnabled, liveWhccClient, whccRequest } from "./provider";
import { requestWhccEditorLink } from "./hosted-editor";
import { labImageUrl, localPrintImageUrl } from "./source";
import { hostedPrintSandboxEnabled, localPrintFixturesEnabled } from "./whcc";
import { galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { assignedGalleryPrint, galleryAccessParam, galleryPrintImagePath, galleryPrintOffer, gallerySourceSchema } from "./gallery-shop";
import { MAX_PRINT_QUANTITY, printFinishLabel } from "@/clients/print-preview/catalog";

const uuid = z.string().uuid();
const trim = z.string().trim().min(1).max(250);
const quickAddSchema = z.object({ label: trim, priceCents: z.number().int().positive() });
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

export async function openPrintEditor(siteId: string, artworkId: string, offerId: string, origin: string, returnPath: string, selections?: Record<string, string>, galleryGrant?: string, quickQuantity?: number, wall?: { size: string; unitCents: number }, defer = false) {
  const quick = quickQuantity !== undefined;
  const galleryPreview = ["/prints?gallery-print", "/jazz/prints?gallery-print"].includes(returnPath);
  if (!galleryPreview && !["/prints", "/jazz/prints"].includes(returnPath)) return null;
  if (quick && (selections || (galleryPreview && !galleryGrant))) return null;
  if (wall && (!quick || galleryPreview)) return null;
  const environment = await printEditorEnvironment(siteId);
  const callbackOrigin = editorCallbackOrigin();
  if (!environment || !callbackOrigin || !uuid.safeParse(offerId).success) return null;
  if (galleryGrant && (!galleryPreview || environment !== "live")) return null;
  if (galleryPreview && !galleryGrant && (environment !== "test" || !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))) return null;
  const gallery = galleryGrant ? await assignedGalleryPrint(siteId, galleryGrant, artworkId, offerId) : null;
  const item = galleryGrant ? gallery : await assignedOffer(siteId, artworkId, offerId);
  if (!item?.offer.dynamic) return null;
  const galleryLab = gallery ? await liveWhccClient(siteId) : null;
  if (gallery && !galleryLab) return null;
  const request = galleryLab?.request ?? ((path: string, body?: unknown) => whccRequest(siteId, path, body));
  const preset = wall && wallPrintPreset(item.offer.ref, wall.size);
  if (wall && !preset) return null;
  const options = await configureProduct(siteId, item.offer, item.markupBps, preset?.selections ?? selections ?? item.offer.selections);
  if (!options.ready) return null;
  if (quick && (!options.priceCents || options.priceCents !== (wall?.unitCents ?? configuredPrintPrice(item.offer, item.offer.costCents, item.markupBps).priceCents))) return null;
  const quickAdd = quick && defer && options.priceCents
    ? { label: preset ? preset.label : [item.offer.size, item.offer.name].join(" "), priceCents: options.priceCents }
    : undefined;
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
  if (!quickAdd) {
    await waitForConfiguredPrint(request, configured);
  }

  const token = randomBytes(32).toString("hex");
  await prisma.printEditorSession.deleteMany({ where: { siteId, expiresAt: { lte: new Date() } } });
  const returnUrl = new URL(returnPath, origin);
  if (gallery) returnUrl.searchParams.set(galleryAccessParam, gallery.source.accessId);
  const session = await prisma.printEditorSession.create({ data: {
    siteId, artworkId, offerId, environment, providerItemId: configured.configuredProductId, providerProductId: configured.productId,
    ...(gallery ? { gallerySource: { ...gallery.source, title: gallery.art.title } } : {}),
    returnUrl: returnUrl.href, returnTokenHash: quick ? null : hash(token),
    quickAdd, completedAt: quick && !quickAdd ? new Date() : null, expiresAt: new Date(Date.now() + 24 * hour),
  } });
  if (quickAdd) return session.id;
  if (quick) {
    const [review] = await printEditorCartReview(siteId, [{ design: session.id, quantity: quickQuantity }]);
    if (!review.print || !options.priceCents || review.print.priceCents > options.priceCents) return null;
    return session.id;
  }
  return printEditLink(session, callbackOrigin, token, false);
}

async function waitForConfiguredPrint(
  request: (path: string) => Promise<{ items?: { configuredProductId: string; status: string }[] }>,
  configured: { configuredProductId: string; status: string },
) {
  // The editor snapshots the artwork when the link is created.
  let status: string | undefined = configured.status;
  // Live wall art can take over a minute to process. Leave time for the final price check.
  const deadline = Date.now() + 95_000;
  for (let delay = 2500; status === "processing" && Date.now() < deadline; delay = Math.min(5000, delay + 1000)) {
    await new Promise(resolve => setTimeout(resolve, delay));
    const progress = await request("commerce/configured-products?ids=" + encodeURIComponent(configured.configuredProductId));
    status = progress.items?.find(row => row.configuredProductId === configured.configuredProductId)?.status;
  }
  if (status !== "ready") throw new Error("The photo could not be prepared for editing.");
}

async function printEditLink(session: { id: string; siteId: string; providerItemId: string; environment: string }, callbackOrigin: string, token: string, reopen: boolean) {
  const callback = new URL("/api/prints/editor-return", callbackOrigin);
  callback.searchParams.set("session", session.id);
  callback.searchParams.set("token", token);
  if (reopen) callback.searchParams.set("cart", "1");
  return requestWhccEditorLink((path, body) => whccRequest(session.siteId, path, body),
    session.providerItemId, session.environment, {
      complete: { text: reopen ? "Save to cart" : "Add to cart", url: callback.href + "&item=%EDITOR_ID%" },
      cancel: { text: reopen ? "Back to cart" : "Back to Jazzr", url: callback.href + "&cancel=1" },
    }, { hidePricing: true, disableUploads: true, productSwitcher: false, sizeSelector: true,
      quantitySelector: false, multiProduct: false, addToProject: false, wallArrangement: false });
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
  return new Set(orders.flatMap(({ offerId }) => offerId.split(".")[1].split(",").map(line => line.split("~")[0])));
}

export async function reopenPrintEditor(siteId: string, design: string, origin: string) {
  const callbackOrigin = editorCallbackOrigin();
  if (!callbackOrigin) return null;
  const item = await loadPrintEditor(siteId, design);
  if (!item || (!item.session.completedAt && item.session.quickAdd && !item.session.returnTokenHash) || new URL(item.session.returnUrl).origin !== origin) return null;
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
  const gallery = gallerySourceSchema.safeParse(session.gallerySource).data;
  if (gallery && url.searchParams.has("gallery-print")) url.searchParams.set(galleryAccessParam, gallery.accessId);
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
  return { ...item, session, clientPhoto, previewSource: gallery, accessId: gallery?.accessId, purchaseId: selection?.purchaseId, downloads: selection?.downloads };
}

export function finishedPrintEditor(siteId: string, design: string, artworkId?: string) {
  return loadPrintEditor(siteId, design, artworkId, true);
}

export const printQuantity = z.number().int().min(1).max(MAX_PRINT_QUANTITY);
type PrintCartLine = { design: string; quantity: number };

export function parsePrintCart(value: string): PrintCartLine[] | null {
  // Cart references travel in the review and checkout URLs.
  if (new URLSearchParams({ cart: value }).toString().length > 7500) return null;
  const seen = new Set<string>();
  const lines: PrintCartLine[] = [];
  for (const reference of value.split(",")) {
    const [design, copies, extra] = reference.split("~");
    if (!uuid.safeParse(design).success || extra !== undefined || seen.has(design.toLowerCase()) ||
        (copies !== undefined && (!/^[1-9][0-9]*$/.test(copies) || !printQuantity.safeParse(Number(copies)).success))) return null;
    seen.add(design.toLowerCase());
    lines.push({ design, quantity: copies === undefined ? 1 : Number(copies) });
  }
  return lines;
}

// Shipping may begin during Quick Add processing. Pricing and payment still require finishedPrintCart.
export async function shippingPrintCart(siteId: string, lines: PrintCartLine[], firstArtwork: string) {
  return loadCart(siteId, lines, firstArtwork, true);
}

export async function finishedPrintCart(siteId: string, lines: PrintCartLine[], firstArtwork?: string) {
  return loadCart(siteId, lines, firstArtwork, false);
}

async function loadCart(siteId: string, lines: PrintCartLine[], firstArtwork: string | undefined, allowQuick: boolean) {
  const items = await Promise.all(lines.map(async ({ design, quantity }, index) => {
    const item = await loadPrintEditor(siteId, design, index === 0 ? firstArtwork : undefined, !allowQuick);
    if (item && !item.session.completedAt && (!allowQuick || item.session.returnTokenHash || !quickAddSchema.safeParse(item.session.quickAdd).success)) return null;
    return item && { ...item, quantity };
  }));
  if (!items.every(item => item !== null)) return null;
  return items.every(item => item.accessId === items[0]?.accessId) ? items : null;
}

const editItem = z.object({
  configuredProductId: trim, productId: trim, quantity: printQuantity, isValidForOrder: z.literal(true),
  unitPrice: z.object({ code: z.literal("USD"), value: z.string().regex(/^\d+(?:\.\d{1,2})?$/) }),
  previewUrl: z.string().url().nullish(),
  primaryDisplayName: z.string().trim().max(250).optional(),
  selectionsSummary: z.array(z.object({ id: trim, name: trim, description: z.string().max(500) })),
});

export function readEditedItem(item: unknown, expectedId: string, expectedProduct?: string, expectedQuantity = 1) {
  const parsed = editItem.parse(item);
  if (parsed.configuredProductId !== expectedId || parsed.quantity !== expectedQuantity || (expectedProduct && parsed.productId !== expectedProduct)) {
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
  return (await printEditorCartReview(siteId, [{ design, quantity: 1 }]))[0].print;
}

export async function printEditorCartReview(siteId: string, lines: PrintCartLine[]) {
  const designs = lines.map(({ design }) => design);
  const [selections, ordered] = await Promise.all([
    Promise.all(designs.map(id => loadPrintEditor(siteId, id))),
    orderedPrints(prisma, siteId, designs),
  ]);
  const pending = selections.map(item => item && !item.session.completedAt && !item.session.returnTokenHash
    ? quickAddSchema.safeParse(item.session.quickAdd).data : undefined);
  const pendingIds = selections.flatMap((item, index) => item && pending[index] ? [item.session.providerItemId] : []);
  const status = new Map<string, string>();
  if (pendingIds.length) {
    const progress = await whccRequest(siteId, "commerce/configured-products?ids=" + encodeURIComponent(pendingIds.join(",")));
    for (const row of progress.items ?? []) status.set(row.configuredProductId, row.status);
  }
  const items = selections.flatMap((item, index) => item && (item.session.completedAt || status.get(item.session.providerItemId) === "ready")
    ? [{ configuredProductId: item.session.providerItemId, quantity: lines[index].quantity }] : []);
  const basket = items.length ? await whccRequest(siteId, "commerce/submissions/calculate", { items, shipping: {} }) : null;
  return Promise.all(selections.map(async (item, index) => {
    const design = designs[index];
    const row = { design, ordered: ordered.has(design), editable: false, editing: null as { title: string } | null };
    if (!item) return { ...row, print: null };
    const { session } = item;
    const result = basket?.items?.find((entry: { configuredProductId: string }) => entry.configuredProductId === session.providerItemId);
    if (session.completedAt) {
      return { ...row, editable: !row.ordered, print: reviewEditorItem(item, result, lines[index].quantity) };
    }
    const quick = pending[index];
    const title = item.clientPhoto ? quick?.label || "Photo print" : item.art.title;
    if (!quick) return { ...row, editable: !row.ordered, print: null, editing: { title } };

    const progress = status.get(session.providerItemId);
    if (progress === "ready") {
      if (result?.isValidForOrder === false) return { ...row, print: null };
      if (result?.previewUrl) {
        const print = reviewEditorItem(item, result, lines[index].quantity);
        if (!print || print.priceCents > quick.priceCents) return { ...row, print: null };
        const saved = await prisma.printEditorSession.updateMany({
          where: { id: design, siteId, completedAt: null, returnTokenHash: null, expiresAt: { gt: new Date() } },
          data: { completedAt: new Date() },
        });
        if (saved.count) return { ...row, editable: !row.ordered, print };
        // Another cart read or edit may have changed the session. Refresh it on the next poll.
      }
    } else if (progress && progress !== "processing") {
      return { ...row, print: null };
    }

    const previewUrl = item.previewSource
      ? new URL(await galleryPrintImagePath(item.previewSource, true), process.env.NEXT_PUBLIC_APP_URL).href
      : localPrintImageUrl(item.art.mediaAssetId) || labImageUrl(siteId, session.artworkId, true);
    return { ...row, pending: true, print: {
      artworkId: session.artworkId, slug: "whcc-print-" + item.offer.id, title, clientPhoto: item.clientPhoto,
      product: quick.label, priceCents: quick.priceCents, upgradeCents: 0, previewUrl, selections: [],
    } };
  }));
}

function reviewEditorItem(item: NonNullable<Awaited<ReturnType<typeof finishedPrintEditor>>>, result: unknown, quantity: number) {
  const { session, offer } = item;
  const row = readEditedItem(result, session.providerItemId, session.providerProductId, quantity);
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
