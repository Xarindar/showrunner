import "server-only";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { galleryPrintLabAsset, galleryShoppingSelection } from "@/lib/portfolio/purchases";
import { publishedOption, studioOffers } from "./pricing";

const id = z.string().regex(/^[\w-]{1,128}$/);
const scopeSchema = z.object({ siteId: id, galleryId: id, accessId: id });
export const gallerySourceSchema = scopeSchema.extend({ itemId: id, assetId: id });
type Scope = z.infer<typeof scopeSchema>;
export type GalleryPrintSource = z.infer<typeof gallerySourceSchema>;
const galleryAudience = "gallery-print-shop";
export const galleryPrintHeader = "X-Showrunner-Gallery";
export const galleryPrintReturnCookie = "__Secure-jazzr-print-gallery";

export const galleryAccessParam = "gallery-access";

export function galleryPrintShopUrl(grant: string, accessId: string, entry?: URLSearchParams) {
  const shop = new URL("https://jazzrphotography.com/prints?gallery-print");
  shop.searchParams.set(galleryAccessParam, accessId);
  if (entry?.has("cart")) {
    shop.searchParams.set("cart", "");
    if (entry.has("downloads-only")) shop.searchParams.set("downloads-only", "");
  }
  for (const field of ["photo", "design"]) {
    const value = id.safeParse(entry?.get(field));
    if (value.success) shop.searchParams.set(field, value.data);
  }
  shop.hash = new URLSearchParams({ gallery: grant, back: accessId }).toString();
  return shop;
}

export function galleryPrintReturnPath(accessId: string) {
  return `/api/prints/gallery-return/${encodeURIComponent(accessId)}`;
}

function secret() {
  const key = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!key || key.length < 32) throw new Error("Gallery printing is unavailable.");
  return new TextEncoder().encode(key);
}

function sign(scope: Scope | GalleryPrintSource, audience: string, expires: string) {
  return new SignJWT(scope).setProtectedHeader({ alg: "HS256" }).setAudience(audience).setExpirationTime(expires).sign(secret());
}

async function verify(token: string, audience: string) {
  if (!token || token.length > 2048) return null;
  try { return (await jwtVerify(token, secret(), { algorithms: ["HS256"], audience })).payload; }
  catch { return null; }
}

export function galleryPrintGrant(scope: Scope) {
  return sign(scope, galleryAudience, "12h");
}

export async function galleryPrintScope(siteId: string, grant: string) {
  const scope = scopeSchema.safeParse(await verify(grant, galleryAudience)).data;
  return scope?.siteId === siteId ? scope : null;
}

async function shoppingSelection(siteId: string, grant: string) {
  const scope = await galleryPrintScope(siteId, grant);
  if (!scope) return null;
  const bundle = await galleryShoppingSelection(siteId, scope.galleryId, scope.accessId);
  return bundle ? { scope, assets: bundle.assets, downloads: bundle.downloads } : null;
}

function imagePath(source: GalleryPrintSource) {
  return `/api/prints/gallery-source/${encodeURIComponent(source.galleryId)}/${encodeURIComponent(source.itemId)}`;
}

export async function galleryPrintImagePath(source: GalleryPrintSource, preview: boolean) {
  const audience = preview ? "gallery-print-preview" : "gallery-print-original";
  const token = await sign(source, audience, preview ? "24h" : "10d");
  return `${imagePath(source)}?${new URLSearchParams({ token, ...(preview ? { preview: "1" } : {}) })}`;
}

export async function readGalleryPrintImage(scope: { galleryId: string; itemId: string }, token: string, preview: boolean) {
  const source = gallerySourceSchema.safeParse(await verify(token, preview ? "gallery-print-preview" : "gallery-print-original")).data;
  if (!source || source.galleryId !== scope.galleryId || source.itemId !== scope.itemId) return null;
  const released = await galleryPrintLabAsset(source);
  if (released || !preview) return released;
  const selection = await galleryShoppingSelection(source.siteId, source.galleryId, source.accessId);
  const asset = selection?.assets.find(row => row.itemId === source.itemId && row.asset.id === source.assetId)?.asset;
  return asset ? { ...asset, proofOnly: true } : null;
}

async function dynamicOffers(siteId: string) {
  const prices = await prisma.printPricing.findUnique({ where: { siteId } });
  const markupBps = prices?.markupBps ?? null;
  return { markupBps, offers: studioOffers.parse(prices?.offers ?? []).flatMap(offer => {
    const option = offer.dynamic && publishedOption(offer, markupBps);
    return option ? [{ offer, option }] : [];
  }) };
}

export async function galleryPrintCollection(siteId: string, grant: string) {
  const selection = await shoppingSelection(siteId, grant);
  if (!selection) return null;
  const { offers } = await dynamicOffers(siteId);
  const options = offers.map(item => item.option);
  const artworks = options.length ? await Promise.all(selection.assets.map(async ({ itemId, asset }, index) => ({
    id: itemId, title: `Photo ${index + 1}`,
    imageUrl: await galleryPrintImagePath({ ...selection.scope, itemId, assetId: asset.id }, true), options,
  }))) : [];
  return { artworks, downloads: selection.downloads, checkoutEnabled: false, currency: "USD" };
}

export async function assignedGalleryPrint(siteId: string, grant: string, artworkId: string, offerId: string) {
  const selection = await shoppingSelection(siteId, grant);
  const index = selection?.assets.findIndex(row => row.itemId === artworkId) ?? -1;
  if (!selection || index < 0) return null;
  const source = { ...selection.scope, itemId: artworkId, assetId: selection.assets[index].asset.id };
  const item = await galleryPrintOffer(source, offerId, `Photo ${index + 1}`);
  return item ? { ...item, source } : null;
}

export async function galleryPrintOffer(source: GalleryPrintSource, offerId: string, title: string) {
  const { offers, markupBps } = await dynamicOffers(source.siteId);
  const offer = offers.find(item => item.offer.id === offerId)?.offer;
  return offer ? { art: { id: source.itemId, siteId: source.siteId, title, mediaAssetId: source.assetId }, offer, markupBps } : null;
}
