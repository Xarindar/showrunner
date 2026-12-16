
import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { StudioPrintDesign } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAdminUser } from "@/lib/auth";
import { getSiteSettings } from "@/lib/site";
import { readAccountProducts, readProductDetail, readProductOptions } from "./catalog";
import { requestWhccEditorLink } from "./hosted-editor";
import { studioLabImageUrl } from "./source";
import { studioPrintAccess } from "./studio-access";
import { StudioPrintError, type StudioPrintScope, type StudioWhccClient } from "./studio-quote";

const hour = 60 * 60_000;
const providerId = z.string().regex(/^[\w-]{1,250}$/);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const printKinds = new Set(["print", "wall-art"]);
const standardProducts = new Set(["photo-print", "fine-art-print", "framed-print", "gallery-wrap", "metal-print",
  "wood-print", "bamboo-panel", "standout", "float-frame", "float-wrap", "portrait-canvas", "acrylic-print"]);

function isStudioProduct(product: Awaited<ReturnType<typeof readAccountProducts>>[number]) {
  return product.completion === "api" && !product.requirements?.requiresDesign &&
    (product.kind ? printKinds.has(product.kind) : standardProducts.has(product.ref));
}

export async function studioPrintProducts(client: StudioWhccClient) {
  const products = (await readAccountProducts(client.request)).filter(isStudioProduct);
  return products.map(({ ref, name }) => ({ ref, name }))
    .sort((left, right) => Number(right.ref === "photo-print") - Number(left.ref === "photo-print") || left.name.localeCompare(right.name));
}

async function initialSelections(client: StudioWhccClient, ref: string, quantity: number) {
  const selections: Record<string, string> = {};
  for (let step = 0; step < 12; step++) {
    const state = await readProductOptions(client.request, ref, selections, quantity);
    if (ref === "gallery-wrap" && !selections.gallery_wrap_edge &&
      state.required.gallery_wrap_edge?.allowedValues?.includes("black_edge")) {
      selections.gallery_wrap_edge = "black_edge";
      continue;
    }
    const needsImage = state.status.options?.some(option => option.action === "add_image" && option.result === "ready_to_create");
    if (!Object.keys(state.invalid).length && !["blocked", "editor_required"].includes(state.status.state) && (state.canCreate || needsImage)) {
      const resolved = Object.fromEntries(Object.entries({ ...state.required, ...state.optional }).flatMap(([key, choice]) =>
        choice.value && !["orientation", "quantity", "dimensions"].includes(key) ? [[key, choice.value]] : []));
      return { ...resolved, ...selections };
    }
    const unresolved = Object.entries(state.required).find(([key, choice]) =>
      !choice.value && !selections[key] && !["orientation", "quantity", "dimensions"].includes(key) && choice.allowedValues?.length);
    if (!unresolved) break;
    const [key, choice] = unresolved;
    const value = choice.allowedValues?.find(value => value !== "custom" && choice.workflowChanges?.[value] !== "editor_required");
    if (!value) break;
    selections[key] = value;
  }
  throw new StudioPrintError("WHCC could not start this print in its editor. Choose another print type.");
}

async function prepareItem(client: StudioWhccClient, scope: StudioPrintScope, product: Awaited<ReturnType<typeof readProductDetail>>) {
  const quantity = product.quantity?.default ?? product.quantity?.min ?? 1;
  const selections = await initialSelections(client, product.ref, quantity);
  const image = studioLabImageUrl(scope.siteId, scope.mediaAssetId);
  const built = await client.request("commerce/configured-products", {
    configuredProducts: [{ productId: product.ref, selections: { ...selections, quantity }, images: [{ url: image }] }],
  });
  const id = providerId.parse(built.items?.[0]?.configuredProductId);
  let status = built.items[0].status;
  for (const delay of [2500, 3000, 4000, 5000, 7500]) {
    if (status !== "processing") break;
    await new Promise(resolve => setTimeout(resolve, delay));
    const response = await client.request("commerce/configured-products?ids=" + encodeURIComponent(id));
    status = response.items?.find((item: { configuredProductId: string }) => item.configuredProductId === id)?.status;
  }
  if (status !== "ready") throw new StudioPrintError("WHCC could not prepare the photo for editing. Try again.");
  return id;
}

function linkForDesign(client: StudioWhccClient, design: Pick<StudioPrintDesign, "id" | "providerItemId">, token: string) {
  const callback = new URL("/api/prints/studio-editor-return", process.env.NEXT_PUBLIC_APP_URL);
  if (callback.protocol !== "https:" || callback.username || callback.password) throw new Error("WHCC needs a public HTTPS callback.");
  callback.searchParams.set("design", design.id);
  callback.searchParams.set("token", token);
  return requestWhccEditorLink(client.request, design.providerItemId, "live", {
    complete: { text: "Continue to shipping", url: callback.href + "&item=%EDITOR_ID%" },
    cancel: { text: "Back to Showrunner", url: callback.href + "&cancel=1" },
  }, {
    hidePricing: false, disableUploads: true, productSwitcher: true, sizeSelector: true, quantitySelector: true,
    multiProduct: false, addToProject: false, wallArrangement: false,
  });
}

export async function createStudioPrintDesign(client: StudioWhccClient, scope: StudioPrintScope, ref: string) {
  const product = await readProductDetail(client.request, ref);
  if (!isStudioProduct(product)) throw new StudioPrintError("Choose an available print type from WHCC.");
  const providerItemId = await prepareItem(client, scope, product);
  const { accountId } = z.object({ accountId: z.string().min(1) }).parse(await client.request("commerce/submissions/calculate", {
    items: [{ configuredProductId: providerItemId }], shipping: {},
  }));
  const token = randomBytes(32).toString("hex");
  const design = await prisma.studioPrintDesign.create({ data: {
    ...scope, id: randomUUID(), providerItemId, accountId, productName: product.name,
    returnTokenHash: hash(token), expiresAt: new Date(Date.now() + 24 * hour),
  } });
  return linkForDesign(client, design, token);
}

export async function reopenStudioPrintDesign(client: StudioWhccClient, scope: StudioPrintScope, id: string) {
  const design = await prisma.studioPrintDesign.findFirst({ where: { ...scope, id, expiresAt: { gt: new Date() } } });
  if (!design) throw new StudioPrintError("This WHCC design has expired. Start another order from Media.");
  const token = randomBytes(32).toString("hex");
  return prisma.$transaction(async tx => {
    const updated = await tx.studioPrintDesign.updateMany({
      where: { id, revision: design.revision },
      data: { returnTokenHash: hash(token), finishedItemId: null, revision: { increment: 1 } },
    });
    if (!updated.count) throw new StudioPrintError("This print changed. Reload to continue.");
    await tx.studioPrintOrder.deleteMany({ where: { id, attemptedAt: null } });
    if (await tx.studioPrintOrder.count({ where: { id } })) throw new StudioPrintError("This order has already been submitted to WHCC.");
    return linkForDesign(client, design, token);
  }, { timeout: 20_000 });
}

export async function acceptStudioPrintEditorReturn(params: URLSearchParams) {
  const id = z.uuid().safeParse(params.get("design"));
  const token = params.get("token") || "";
  const canceled = params.get("cancel") === "1";
  const item = providerId.safeParse(params.get("item"));
  if (!id.success || !/^[a-f0-9]{64}$/.test(token) || (!canceled && !item.success)) return null;
  const [user, { siteId }] = await Promise.all([getAdminUser(), getSiteSettings()]);
  if (!user) return "/admin/login";
  const where = { id: id.data, siteId, requestedById: user.id, returnTokenHash: hash(token), expiresAt: { gt: new Date() } };
  const design = await prisma.studioPrintDesign.findFirst({ where });
  if (!design || !await studioPrintAccess(user, siteId, design.mediaAssetId)) return null;
  const consumed = await prisma.studioPrintDesign.updateMany({
    where, data: { returnTokenHash: null, finishedItemId: canceled ? null : item.data, revision: { increment: 1 } },
  });
  return consumed.count ? studioPrintReviewPath(id.data) : null;
}

export function studioPrintReviewPath(id: string) {
  return "/admin/modules/media/prints/" + encodeURIComponent(id);
}
