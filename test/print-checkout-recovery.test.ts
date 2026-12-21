import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load<T>(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText;
  const exports = {};
  runInNewContext(source, {
    exports, TextEncoder, ...globals,
    require: (id: string) => dependencies[id] ?? (
      ["jose", "zod", "node:crypto"].includes(id) ? require(id) : {}
    ),
  });
  return exports as T;
}

const quoteId = "4b06fafd-edb1-441a-89bb-f66366bd5c78";
const otherQuoteId = "cba2bf78-162c-450b-9975-047e5e9f8571";
const siteId = "photo-site";

function setupGrant() {
  const jar = new Map<string, { value: string; options: unknown }>();
  let issuedAt = Date.now();
  const grant = load<typeof import("../lib/prints/checkout-grant")>("lib/prints/checkout-grant.ts", {
    "next/headers": {
      cookies: async () => ({
        get: (name: string) => jar.get(name),
        set: (name: string, value: string, options: unknown) => jar.set(name, { value, options }),
      }),
    },
  }, { Date: { now: () => issuedAt }, process: { env: { AUTH_SECRET: "print-checkout-dedicated-test-fixture" } } });
  return { jar, grant, issueTime: (ms: number) => { issuedAt = ms; } };
}

test("checkout recovery requires the scoped, unexpired browser grant", async () => {
  const { jar, grant, issueTime } = setupGrant();
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, quoteId), false);
  await grant.issuePrintCheckoutGrant(siteId, quoteId);

  const name = `__Secure-sr-print-checkout-${quoteId}`;
  const cookie = jar.get(name)!;
  assert.deepEqual({ ...cookie.options as object }, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/prints/checkout", maxAge: 3600,
  });
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, quoteId), true);
  assert.equal(await grant.hasPrintCheckoutGrant("different-site", quoteId), false);
  jar.set(`__Secure-sr-print-checkout-${otherQuoteId}`, cookie);
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, otherQuoteId), false);

  issueTime(Date.now() - 3_601_000);
  await grant.issuePrintCheckoutGrant(siteId, quoteId);
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, quoteId), false);
});

test("authorized resume reads only the saved quote totals and payment state", async () => {
  const { grant } = setupGrant();
  const storedQuote = {
    orderId: "order", itemName: "Print", editorLines: null, subtotalCents: 1000, shippingCents: 500, taxCents: 100,
    customerName: "Customer marker", email: "private@example.test",
    submissionBody: { shipping: { address: "private address marker", phone: "private phone marker" } },
  };
  let paymentStatus = "PENDING";
  let lookups = 0;
  const checkout = load<typeof import("../lib/prints/checkout")>("lib/prints/checkout.ts", {
    "./checkout-grant": grant,
    "@/lib/prisma": { prisma: {
      printCheckout: { findFirst: async ({ select }: { select: Record<string, boolean> }) => {
        lookups += 1;
        return Object.fromEntries(Object.entries(storedQuote).filter(([key]) => select[key]));
      } },
      payment: { findFirst: async () => ({ status: paymentStatus }) },
    } },
    "@/lib/payments/registry": { resolvePaymentProviderForSite: async () => "PAYPAL" },
    "@/lib/payments/credentials": { getPayPalCredentialsForSite: async () => ({ clientId: "public-app", environment: "live" }) },
  });

  const resume = () => checkout.resumePrintCard(siteId, "photo", quoteId);
  assert.equal(await resume(), null);
  assert.equal(lookups, 0);
  await grant.issuePrintCheckoutGrant(siteId, quoteId);
  const pending = await resume();
  assert.ok(pending);
  assert.equal(pending.paid, false);
  assert.equal(pending.quote.subtotal, 1000);
  assert.doesNotMatch(JSON.stringify(pending), /marker|private@example|shipping.*address|customerName/);
  paymentStatus = "PAID";
  assert.equal((await resume())?.paid, true);
});

test("card start and status checks require the quote grant", async () => {
  const { grant } = setupGrant();
  const attempts: string[] = [];
  const actions = load<typeof import("../modules/prints/checkout-actions")>("modules/prints/checkout-actions.ts", {
    "@/lib/prints/checkout-grant": grant,
    "@/lib/site": { getSiteSettings: async () => ({ siteId }) },
    "@/lib/public-rate-limit": { publicRateLimitForSite: async () => "" },
    "@/lib/prints/checkout": {
      startPrintCardOrder: async (id: string) => { attempts.push(id); return { orderId: "order", retry: false }; },
      confirmPrintCardOrder: async (id: string) => { attempts.push(id); return "PAID"; },
    },
  });
  assert.equal(await actions.cardPayment(quoteId, "start"), null);
  assert.equal(await actions.cardPayment(quoteId, "confirm"), null);
  assert.deepEqual(attempts, []);
  await grant.issuePrintCheckoutGrant(siteId, quoteId);
  assert.equal(await actions.cardPayment(quoteId, "confirm"), "PAID");
  assert.deepEqual(attempts, [quoteId]);
});

test("requiring a fresh shipping quote cannot reissue access to an existing payment", async () => {
  const { grant } = setupGrant();
  const quote = { id: quoteId, environment: "live", orderId: "reserved-order" as string | null, subtotalCents: 1000 };
  const actions = load<typeof import("../modules/prints/checkout-actions")>("modules/prints/checkout-actions.ts", {
    "@/lib/prints/checkout-grant": grant,
    "@/lib/site": { getSiteSettings: async () => ({ siteId }) },
    "@/lib/public-rate-limit": { publicRateLimitForSite: async () => "" },
    "@/lib/prints/checkout": {
      shippingForm: { safeParse: () => ({ success: true, data: {} }) },
      quoteArtwork: async () => quote,
      printCardClientId: async () => "public-app",
    },
  });
  const request = () => actions.preparePrint("photo", "option", {}, new FormData());
  assert.equal((await request()).quote, undefined);
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, quoteId), false);

  quote.orderId = null;
  assert.equal((await request()).quote?.id, quoteId);
  assert.equal(await grant.hasPrintCheckoutGrant(siteId, quoteId), true);

  quote.orderId = "reserved-order";
  assert.equal((await request()).quote?.id, quoteId);
});
