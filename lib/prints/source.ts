import { createHmac, timingSafeEqual } from "node:crypto";
import { localPrintFixturesEnabled } from "./whcc";

export function localPrintImageUrl(assetId: string): string | undefined {
  if (!localPrintFixturesEnabled() || !process.env.WHCC_LOCAL_PREVIEW_IMAGES) return undefined;
  const image = JSON.parse(process.env.WHCC_LOCAL_PREVIEW_IMAGES)[assetId];
  return typeof image === "string" && image.startsWith("https://") ? image : undefined;
}

function signature(siteId: string, artworkId: string, until: string, preview: boolean) {
  const secret = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Print delivery signing is unavailable.");
  return createHmac("sha256", secret).update(JSON.stringify([preview ? "whcc-preview" : "whcc-print-source", siteId, artworkId, until])).digest("hex");
}
export function labImageUrl(siteId: string, artworkId: string, preview = false, lifetime = 15 * 60000) {
  const url = new URL("/api/prints/source/" + encodeURIComponent(artworkId), process.env.NEXT_PUBLIC_APP_URL);
  if (url.protocol !== "https:") throw new Error("WHCC needs a public HTTPS image URL.");
  const until = String(Date.now() + lifetime);
  url.search = new URLSearchParams({ ...(preview ? { preview: "1" } : {}), until, signature: signature(siteId, artworkId, until, preview) }).toString();
  return url.href;
}
export function validLabImage(siteId: string, artworkId: string, params: URLSearchParams) {
  const until = params.get("until") || "", supplied = params.get("signature") || "";
  return /^\d{13}$/.test(until) && Number(until) > Date.now() && /^[a-f0-9]{64}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(siteId, artworkId, until, params.get("preview") === "1")));
}
