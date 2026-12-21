import { NextRequest, NextResponse } from "next/server";
import { isSensitiveCapabilityPath, safeAttributionUrl } from "@/lib/events/capability-path";

const visitorCookie = "sr_visitor";
const sessionCookie = "sr_session";
const landingCookie = "sr_landing_page";
const consentCookie = "sr_tracking_consent";
const cookieMaxAge = 60 * 60 * 24 * 400;
const sessionMaxAge = 60 * 30;

function shouldSkip(pathname: string) {
  if (pathname.startsWith("/_next") || pathname.startsWith("/api/internal")) return true;
  if (pathname === "/favicon.ico" || pathname === "/robots.txt" || pathname === "/sitemap.xml") return true;
  return /\.[a-z0-9]{2,8}$/i.test(pathname);
}

function cleanValue(value: string | null) {
  return (value || "").trim().slice(0, 160);
}

function cookieOptions(request: NextRequest, maxAge: number) {
  return {
    httpOnly: true,
    maxAge,
    path: "/",
    sameSite: "lax" as const,
    secure: request.nextUrl.protocol === "https:"
  };
}

function setAttributionCookie(response: NextResponse, request: NextRequest, name: string, value: string, first = false) {
  if (!value) return;
  if (first && request.cookies.get(name)?.value) return;
  response.cookies.set(name, value, cookieOptions(request, cookieMaxAge));
}

export function proxy(request: NextRequest) {
  const savedLanding = request.cookies.get(landingCookie)?.value;
  const safeLanding = safeAttributionUrl(savedLanding);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete("x-showrunner-landing");
  if (!safeAttributionUrl(requestHeaders.get("referer") || "")) requestHeaders.delete("referer");

  if (isSensitiveCapabilityPath(request.nextUrl.pathname)) {
    // Next uses the request policy to add the same nonce to its hydration scripts.
    let checkoutPolicy: string | undefined;
    if (request.nextUrl.pathname.startsWith("/prints/checkout/")) {
      const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
      const payPal = "https://*.paypal.com https://*.paypalobjects.com";
      const payPalApis = `${payPal} https://*.braintreegateway.com https://*.braintree-api.com`;
      const dev = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
      checkoutPolicy = [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' ${payPal}${dev}`,
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline' https://*.paypal.com",
        "img-src 'self' data: blob: https:",
        `connect-src 'self' ${payPalApis}`,
        `frame-src 'self' ${payPal}`,
        "font-src 'self' data: https://*.paypalobjects.com",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'"
      ].join("; ");
      requestHeaders.set("x-nonce", nonce);
      requestHeaders.set("Content-Security-Policy", checkoutPolicy);
    }
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    if (checkoutPolicy) {
      response.headers.set("Content-Security-Policy", checkoutPolicy);
      response.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
      response.headers.set("X-Frame-Options", "DENY");
      response.headers.set("X-Robots-Tag", "noindex, nofollow");
    }
    if (savedLanding && !safeLanding) response.cookies.delete(landingCookie);
    response.headers.set("Cache-Control", "no-store, max-age=0");
    response.headers.set("Pragma", "no-cache");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }

  if (shouldSkip(request.nextUrl.pathname)) return NextResponse.next();

  const consent = request.cookies.get(consentCookie)?.value || "unset";
  requestHeaders.set("x-showrunner-consent", consent);

  if (consent === "denied") {
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    if (savedLanding && !safeLanding) response.cookies.delete(landingCookie);
    return response;
  }

  const visitorId = request.cookies.get(visitorCookie)?.value || crypto.randomUUID();
  const sessionId = request.cookies.get(sessionCookie)?.value || crypto.randomUUID();
  const landingPage = safeLanding || safeAttributionUrl(`${request.nextUrl.pathname}${request.nextUrl.search}`);
  const utmSource = cleanValue(request.nextUrl.searchParams.get("utm_source"));
  const utmMedium = cleanValue(request.nextUrl.searchParams.get("utm_medium"));
  const utmCampaign = cleanValue(request.nextUrl.searchParams.get("utm_campaign"));
  const source = utmSource || request.cookies.get("sr_last_source")?.value || "";
  const medium = utmMedium || request.cookies.get("sr_last_medium")?.value || "";
  const campaign = utmCampaign || request.cookies.get("sr_last_campaign")?.value || "";

  requestHeaders.set("x-showrunner-visitor", visitorId);
  requestHeaders.set("x-showrunner-session", sessionId);
  requestHeaders.set("x-showrunner-landing", landingPage);
  if (source) requestHeaders.set("x-showrunner-source", source);
  if (medium) requestHeaders.set("x-showrunner-medium", medium);
  if (campaign) requestHeaders.set("x-showrunner-campaign", campaign);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.cookies.set(visitorCookie, visitorId, cookieOptions(request, cookieMaxAge));
  response.cookies.set(sessionCookie, sessionId, cookieOptions(request, sessionMaxAge));
  if (!safeLanding && landingPage) setAttributionCookie(response, request, landingCookie, landingPage);
  else if (savedLanding && !safeLanding) response.cookies.delete(landingCookie);
  setAttributionCookie(response, request, "sr_last_source", utmSource);
  setAttributionCookie(response, request, "sr_last_medium", utmMedium);
  setAttributionCookie(response, request, "sr_last_campaign", utmCampaign);
  setAttributionCookie(response, request, "sr_first_source", utmSource, true);
  setAttributionCookie(response, request, "sr_first_medium", utmMedium, true);
  setAttributionCookie(response, request, "sr_first_campaign", utmCampaign, true);

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
