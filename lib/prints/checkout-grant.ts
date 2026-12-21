import "server-only";
import { cookies } from "next/headers";
import { jwtVerify, SignJWT } from "jose";

const audience = "showrunner-print-checkout";
const lifetimeSeconds = 3600;
const printQuoteIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function signingKey() {
  const key = process.env.WHCC_CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!key || key.length < 32) throw new Error("Print checkout is unavailable.");
  return new TextEncoder().encode(key);
}

function cookieName(quoteId: string) {
  return `__Secure-sr-print-checkout-${quoteId}`;
}

export async function issuePrintCheckoutGrant(siteId: string, quoteId: string) {
  if (!printQuoteIdPattern.test(quoteId)) throw new Error("Invalid print quote.");
  const token = await new SignJWT({ siteId, quoteId })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(audience)
    .setExpirationTime(Math.floor(Date.now() / 1000) + lifetimeSeconds)
    .sign(signingKey());
  (await cookies()).set(cookieName(quoteId), token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/prints/checkout",
    maxAge: lifetimeSeconds,
  });
}

export async function hasPrintCheckoutGrant(siteId: string, quoteId: string) {
  if (typeof quoteId !== "string" || !printQuoteIdPattern.test(quoteId)) return false;
  const token = (await cookies()).get(cookieName(quoteId))?.value;
  if (!token || token.length > 1024) return false;
  try {
    const { payload } = await jwtVerify(token, signingKey(), { algorithms: ["HS256"], audience, requiredClaims: ["exp"] });
    return payload.siteId === siteId && payload.quoteId === quoteId;
  } catch {
    return false;
  }
}
