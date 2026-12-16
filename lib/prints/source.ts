import { createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { localPrintFixturesEnabled } from "./whcc";

export function localPrintImageUrl(assetId: string): string | undefined {
  if (!localPrintFixturesEnabled() || !process.env.WHCC_LOCAL_PREVIEW_IMAGES) return undefined;
  const image = JSON.parse(process.env.WHCC_LOCAL_PREVIEW_IMAGES)[assetId];
  return typeof image === "string" && image.startsWith("https://") ? image : undefined;
}

function signature(siteId: string, artworkId: string, until: string, preview: boolean, studio = false) {
  const secret = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Print delivery signing is unavailable.");
  return createHmac("sha256", secret).update(JSON.stringify([studio ? "whcc-studio-source" : preview ? "whcc-preview" : "whcc-print-source", siteId, artworkId, until])).digest("hex");
}
export function labImageUrl(siteId: string, artworkId: string, preview = false, lifetime = 15 * 60000) {
  const url = new URL("/api/prints/source/" + encodeURIComponent(artworkId), process.env.NEXT_PUBLIC_APP_URL);
  if (url.protocol !== "https:") throw new Error("WHCC needs a public HTTPS image URL.");
  const until = String(Date.now() + lifetime);
  url.search = new URLSearchParams({ ...(preview ? { preview: "1" } : {}), until, signature: signature(siteId, artworkId, until, preview) }).toString();
  return url.href;
}
export function validLabImage(siteId: string, artworkId: string, params: URLSearchParams) {
  return verifyImageSignature(siteId, artworkId, params);
}

function verifyImageSignature(siteId: string, id: string, params: URLSearchParams, studio = false) {
  const until = params.get("until") || "", supplied = params.get("signature") || "";
  return /^\d{13}$/.test(until) && Number(until) > Date.now() && /^[a-f0-9]{64}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(siteId, id, until, params.get("preview") === "1", studio)));
}

export function studioLabImageUrl(siteId: string, assetId: string) {
  const url = new URL("/api/prints/studio-source/" + encodeURIComponent(assetId), process.env.NEXT_PUBLIC_APP_URL);
  if (url.protocol !== "https:") throw new Error("WHCC needs a public HTTPS image URL.");
  // WHCC can download the printable original for seven days after submission.
  const until = String(Date.now() + 10 * 24 * 60 * 60_000);
  url.search = new URLSearchParams({ until, signature: signature(siteId, assetId, until, false, true) }).toString();
  return url.href;
}

export function validStudioLabImage(siteId: string, assetId: string, params: URLSearchParams) {
  return verifyImageSignature(siteId, assetId, params, true);
}

export async function labJpegResponse(source: Response, preview = false) {
  const image = sharp(Buffer.from(await source.arrayBuffer())).rotate().flatten({ background: "#fff" });
  if (preview) image.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
  const jpeg = await image.jpeg({ quality: preview ? 86 : 96 }).toBuffer();
  if (jpeg.length > 40_000_000) return new Response(null, { status: 413 });
  return new Response(new Uint8Array(jpeg), { headers: {
    "Content-Type": "image/jpeg", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  } });
}
