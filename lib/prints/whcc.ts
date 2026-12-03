import crypto from "node:crypto";

export const WHCC_TEST_URL = "https://apis-stage.whcc.com/api/v1/discovery";
export const WHCC_API_VERSION = "2026-10";

function studioKey(siteId: string) {
  const secret = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET || "";
  if (secret.length < 32 || /replace-with|change-me|local-dev/i.test(secret)) throw new Error("Configure a strong server encryption key before connecting WHCC.");
  return Buffer.from(crypto.hkdfSync("sha256", secret, siteId, "showrunner-whcc-test-v1", 32));
}
export function encryptWhccKey(value: string, siteId: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", studioKey(siteId), iv);
  cipher.setAAD(Buffer.from(siteId));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(":");
}
export function decryptWhccKey(value: string, siteId: string) {
  const [version, iv, tag, ciphertext, extra] = value.split(":");
  if (version !== "v1" || !iv || !tag || !ciphertext || extra) throw new Error("Invalid WHCC credential.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", studioKey(siteId), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(siteId));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
export async function validateWhccTestKey(key: string, fetcher: typeof fetch = fetch) {
  if (!key || key.length > 512 || /\s/.test(key)) throw new Error("Enter a valid WHCC test API key.");
  try {
    const response = await fetcher(WHCC_TEST_URL, {
      method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${key}`, "WHCC-API-Version": WHCC_API_VERSION }
    });
    if (!response.ok) throw new Error("WHCC rejected the test connection.");
    const body = await response.json();
    if (body.contract !== "whcc.discovery" || !Array.isArray(body.operations) || !body.operations.some((operation: { method: string; path: string; writes: boolean }) => operation.method === "GET" && operation.path === "/api/v1/catalog/products" && operation.writes === false)) throw new Error("Catalog access is unavailable.");
  } catch {
    // Never propagate WHCC bodies, headers, or fetch errors: they can contain credentials.
    throw new Error("Could not verify WHCC test access. Check your test key and try again. Your saved connection was not changed.");
  }
}

export function localPrintFixturesEnabled() {
  if (process.env.NODE_ENV === "production" || process.env.LOCAL_PRINT_TEST_MODE !== "1") return false;
  try {
    const url = new URL(process.env.DATABASE_URL || "");
    return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/jazz_showrunner_local";
  } catch { return false; }
}

export function hostedPrintSandboxEnabled(siteId: string) {
  return process.env.NODE_ENV === "production" && Boolean(siteId) && process.env.WHCC_TEST_PREVIEW_SITE_ID === siteId;
}
