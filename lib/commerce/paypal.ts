import "server-only";
import { persistGalleryHostedCheckout } from "@/lib/portfolio/checkout-persistence";
import { assertGalleryCheckoutCreation, requireCheckoutIdentity, safeHostedCheckoutUrl, type GalleryCheckoutIdentity, type GalleryCheckoutInspection } from "@/lib/portfolio/checkout-recovery-policy";
import { payPalRefundCaptureId, revokeGalleryPurchaseForRefund } from "@/lib/portfolio/refunds";

import crypto from "node:crypto";
import {
  BillingDocumentStatus,
  OrderStatus,
  PayPalWebhookEventStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma
} from "@prisma/client";
import { recordBillingRefund, type BillingRefundObservation } from "@/lib/billing/refund-ledger";
import type { GatewayBillingRefundInput } from "@/lib/payments/types";
import { ensureBillingPublicToken } from "@/lib/billing/documents";
import { reserveBillingCheckout, markBillingPaymentFailed, persistBillingCheckout, settleBillingPayment } from "@/lib/billing/payments";
import { publicAppBaseUrl } from "@/lib/env";
import { getConnectedPayPalCredentials, getPayPalCredentialsForSite, type PayPalSiteCredentials } from "@/lib/payments/credentials";
import { paypalApiBaseUrl } from "@/lib/payments/provider-onboarding";
import type { PaymentGateway, PaymentGatewayCheckoutInput } from "@/lib/payments/types";
import { PaymentWebhookRejected, paypalTransmissionHeaders } from "@/lib/payments/webhook-auth";
import { prisma } from "@/lib/prisma";
import { getCurrentSiteId } from "@/lib/site";
import { updateOrderStatus } from "./orders";

// First-party PayPal: orders are created on the account that owns the pasted REST app credentials, so
// there is no partner auth-assertion and no payee.merchant_id. Each call resolves the site's own creds.
function parsePayPalResponse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("PayPal returned an invalid response.");
  }
}

async function getPayPalAccessToken(credentials: PayPalSiteCredentials, signal: AbortSignal) {
  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
  const response = await fetch(`${paypalApiBaseUrl(credentials.environment)}/v1/oauth2/token`, {
    body: "grant_type=client_credentials",
    headers: {
      Accept: "application/json",
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal
  });
  if (!response.ok) throw new Error("PayPal access token request failed.");
  const body = parsePayPalResponse(await response.text()) as { access_token?: string } | null;
  if (typeof body?.access_token !== "string" || !body.access_token) throw new Error("PayPal access token request failed.");
  return body.access_token;
}

async function paypalFetch<T>(
  credentials: PayPalSiteCredentials,
  path: string,
  init: RequestInit & { requestId?: string } = {}
) {
  const signal = init.signal || AbortSignal.timeout(15_000);
  const accessToken = await getPayPalAccessToken(credentials, signal);
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set("Authorization", `Bearer ${accessToken}`);
  headers.set("Content-Type", "application/json");
  if (init.requestId) headers.set("PayPal-Request-Id", init.requestId);

  const response = await fetch(`${paypalApiBaseUrl(credentials.environment)}${path}`, {
    ...init, headers, signal, redirect: "error", cache: "no-store"
  });
  if (!response.ok) throw new Error(`PayPal request failed with status ${response.status}.`);
  const text = await response.text();
  return (text ? parsePayPalResponse(text) : {}) as T;
}

async function requirePayPalCredentials(siteId: string) {
  const credentials = await getPayPalCredentialsForSite(siteId);
  if (!credentials) throw new Error("Connect PayPal before creating PayPal checkout.");
  return credentials;
}

type PayPalLink = {
  href?: string;
  rel?: string;
};

type PayPalMoney = {
  currency_code?: string;
  value?: string;
};

type PayPalOrderResponse = {
  id?: string;
  links?: PayPalLink[];
  status?: string;
};

type PayPalCapture = {
  create_time?: string;
  payee?: { merchant_id?: string };
  amount?: PayPalMoney;
  custom_id?: string;
  id?: string;
  invoice_id?: string;
  links?: PayPalLink[];
  seller_receivable_breakdown?: {
    gross_amount?: PayPalMoney;
  };
  status?: string;
  supplementary_data?: {
    related_ids?: {
      order_id?: string;
    };
  };
};

type PayPalCaptureResponse = {
  id?: string;
  purchase_units?: {
    payments?: {
      captures?: PayPalCapture[];
    };
  }[];
  status?: string;
};

type PayPalWebhookEvent = {
  create_time?: string;
  event_type?: string;
  id?: string;
  resource?: {
    payee?: { merchant_id?: string };
    amount?: PayPalMoney;
    custom_id?: string;
    id?: string;
    invoice_id?: string;
    links?: PayPalLink[];
    parent_payment?: string;
    disputed_transactions?: Array<{ seller_transaction_id?: string }>;
    seller_receivable_breakdown?: {
      gross_amount?: PayPalMoney;
    };
    status?: string;
    supplementary_data?: {
      related_ids?: {
        order_id?: string;
        capture_id?: string;
      };
    };
  };
  resource_type?: string;
};

type PayPalRefundResponse = Pick<PayPalCapture, "amount" | "id" | "status" | "custom_id" | "links"> & { create_time?: string };

const payPalEventStaleProcessingMs = 5 * 60 * 1000;

function publicOrderUrl(orderNumber: string, status: "success" | "cancel", galleryPurchase = false) {
  if (galleryPurchase || orderNumber.startsWith("PR-GALLERY-")) return `${publicAppBaseUrl()}/proofs/payment-return?checkout=${status}`;
  const params = new URLSearchParams({
    checkout: status,
    order: orderNumber
  });

  return `${publicAppBaseUrl()}/cart?${params.toString()}`;
}

function publicBillingUrl(token: string, status: "success" | "cancel") {
  const params = new URLSearchParams({
    checkout: status
  });

  return `${publicAppBaseUrl()}/billing/${encodeURIComponent(token)}?${params.toString()}`;
}

function assertPayPalCurrency(currency: string) {
  const safeCurrency = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(safeCurrency)) throw new Error("Currency is not supported by PayPal.");
  return safeCurrency;
}

function payPalAmount(amountCents: number) {
  return (amountCents / 100).toFixed(2);
}

function amountValueCents(value?: string) {
  const amount = Number(value || "0");
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

function approveUrl(order: PayPalOrderResponse) {
  return order.links?.find((link) => link.rel === "approve" || link.rel === "payer-action")?.href || "";
}

function orderRawSummary(input: {
  merchantId: string;
  order: PayPalOrderResponse;
  strategy: string;
}) {
  return {
    checkoutSession: {
      id: input.order.id || "",
      merchantId: input.merchantId,
      status: input.order.status || ""
    },
    pciScope: "Hosted/tokenized collection only. No raw card data is stored.",
    strategy: input.strategy
  } satisfies Prisma.InputJsonObject;
}

function payPalPurchaseUnit(input: {
  amountCents: number;
  currency: string;
  customId: string;
  description: string;
}) {
  if (input.amountCents <= 0) throw new Error("PayPal checkout requires a positive amount.");
  return {
    amount: {
      currency_code: assertPayPalCurrency(input.currency),
      value: payPalAmount(input.amountCents)
    },
    custom_id: input.customId,
    description: input.description.slice(0, 127)
  };
}

async function createPayPalOrder(input: {
  amountCents: number;
  cancelUrl: string;
  credentials: PayPalSiteCredentials;
  currency: string;
  customId: string;
  description: string;
  returnUrl: string;
  guestCheckout?: boolean;
}) {
  const experience = {
    cancel_url: input.cancelUrl,
    return_url: input.returnUrl,
    shipping_preference: "NO_SHIPPING",
    user_action: "PAY_NOW"
  };
  return paypalFetch<PayPalOrderResponse>(input.credentials, "/v2/checkout/orders", {
    body: JSON.stringify({
      ...(input.guestCheckout
        ? { payment_source: { paypal: { experience_context: { ...experience, landing_page: "GUEST_CHECKOUT" } } } }
        : { application_context: experience }),
      intent: "CAPTURE",
      purchase_units: [
        payPalPurchaseUnit({
          amountCents: input.amountCents,
          currency: input.currency,
          customId: input.customId,
          description: input.description
        })
      ]
    }),
    method: "POST",
    requestId: `paypal_order_${input.customId}`
  });
}

function printCardSummary(value: Prisma.JsonValue) {
  return value && typeof value === "object" && !Array.isArray(value) && typeof value.paypalPrintCardStartedAt === "string"
    ? value : null;
}

async function printCardPayment(siteId: string, orderId: string) {
  const [credentials, quote, payment] = await Promise.all([
    requirePayPalCredentials(siteId),
    prisma.printCheckout.findFirstOrThrow({ where: { siteId, orderId, environment: "live" } }),
    prisma.payment.findFirstOrThrow({ where: { orderId, provider: "PAYPAL", order: { siteId, printLabName: "WHCC" } }, include: { order: true } })
  ]);
  const summary = printCardSummary(payment.rawSummary);
  const total = quote.subtotalCents + quote.shippingCents + quote.taxCents;
  if (!summary || credentials.environment !== "live" || summary.clientId !== credentials.clientId ||
      total <= 0 || total !== payment.amountCents || total !== payment.order.totalCents ||
      payment.currency !== "USD" || payment.order.currency !== "USD" || payment.refundedCents ||
      payment.disputedAt || payment.confirmedRefundAt || !["PENDING", "PAID"].includes(payment.status) ||
      !["PENDING", "PAID", "FULFILLED"].includes(payment.order.status)) throw new Error("Invalid print payment.");
  return { credentials, payment, total };
}

export async function createPayPalPrintCardOrder(siteId: string, orderId: string) {
  const { credentials, payment, total } = await printCardPayment(siteId, orderId);
  const previousSession = payment.externalCheckoutSession;
  if (previousSession) {
    if (payment.status !== "PENDING" || payment.order.status !== "PENDING" || payment.externalPaymentId) {
      return { orderId: previousSession, retry: true };
    }
    const previous = await inspectPrintCardOrder(credentials, payment.id, total, previousSession);
    if (previous.status !== "VOIDED" || previous.captures.length || previous.authorizations.length) {
      return { orderId: previousSession, retry: true };
    }
  }
  if (payment.status !== "PENDING" || payment.order.status !== "PENDING" || payment.externalPaymentId) throw new Error("Payment already started.");
  const unit = payPalPurchaseUnit({ amountCents: total, currency: "USD", customId: payment.id, description: "Print order" });
  const created = await paypalFetch<PayPalOrderResponse>(credentials, "/v2/checkout/orders", {
    method: "POST", requestId: previousSession ? `print_retry_${previousSession}` : `print_${payment.id}`,
    body: JSON.stringify({ intent: "CAPTURE", purchase_units: [unit] })
  });
  if (!created.id || created.id === previousSession) throw new Error("Missing new PayPal order.");
  // Only expose the winning session, even if a delayed retry outlives provider idempotency.
  const saved = await prisma.payment.updateMany({
    where: { id: payment.id, status: "PENDING", externalCheckoutSession: previousSession, externalPaymentId: null,
      disputedAt: null, confirmedRefundAt: null, refundedCents: 0, order: { siteId, status: "PENDING" } },
    data: { externalCheckoutSession: created.id }
  });
  if (!saved.count) {
    const current = await printCardPayment(siteId, orderId);
    if (!current.payment.externalCheckoutSession) throw new Error("Payment changed.");
    return { orderId: current.payment.externalCheckoutSession, retry: true };
  }
  return { orderId: created.id, retry: Boolean(previousSession) };
}

type PrintCardOrder = {
  id?: string; intent?: string; status?: string;
  purchase_units?: Array<{
    custom_id?: string;
    amount?: PayPalMoney;
    payee?: { merchant_id?: string };
    payments?: { captures?: PayPalCapture[]; authorizations?: unknown[] };
  }>;
  payment_source?: { card?: { authentication_result?: {
    liability_shift?: string;
    three_d_secure?: { enrollment_status?: string };
  } } };
};

function matchesPrintAmount(amount: PayPalMoney | undefined, total: number) {
  return amount?.currency_code === "USD" && amount.value === payPalAmount(total);
}

async function inspectPrintCardOrder(credentials: PayPalSiteCredentials, paymentId: string, total: number, session: string) {
  const order = await paypalFetch<PrintCardOrder>(credentials, "/v2/checkout/orders/" + encodeURIComponent(session));
  const unit = order.purchase_units?.[0];
  // First-party REST connections store their client ID in the merchant ID column.
  if (order.id !== session || order.intent !== "CAPTURE" || order.purchase_units?.length !== 1 ||
      unit?.custom_id !== paymentId || !matchesPrintAmount(unit.amount, total) ||
      (credentials.merchantId !== credentials.clientId && unit.payee?.merchant_id !== credentials.merchantId)) {
    throw new Error("PayPal order does not match the print quote.");
  }
  return {
    status: order.status,
    captures: unit.payments?.captures ?? [],
    authorizations: unit.payments?.authorizations ?? [],
    authentication: order.payment_source?.card?.authentication_result
  };
}

export async function confirmPayPalPrintCardOrder(siteId: string, orderId: string, expectedCapture?: string) {
  const { credentials, payment, total } = await printCardPayment(siteId, orderId);
  const session = payment.externalCheckoutSession;
  if (!session) throw new Error("Missing card order.");
  const path = "/v2/checkout/orders/" + encodeURIComponent(session);
  const inspect = () => inspectPrintCardOrder(credentials, payment.id, total, session);
  let result = await inspect();
  if (!expectedCapture && result.status === "APPROVED" && !result.captures.length && !result.authorizations.length &&
      payment.status === "PENDING" && payment.order.status === "PENDING") {
    const auth = result.authentication;
    // PayPal allows no liability shift when card enrollment is unavailable or absent.
    if (auth && auth.liability_shift !== "POSSIBLE" &&
        !(auth.liability_shift === "NO" && ["N", "U"].includes(auth.three_d_secure?.enrollment_status ?? ""))) {
      throw new Error("Card authentication could not be confirmed.");
    }
    try {
      await paypalFetch(credentials, path + "/capture", { method: "POST", body: "{}", requestId: `paypal_capture_${session}` });
    } catch (error) {
      // A webhook may have captured first, or the response may have been lost.
      result = await inspect();
      if (result.status !== "COMPLETED") throw error;
    }
    if (result.status !== "COMPLETED") result = await inspect();
  }
  if (!expectedCapture && !result.captures.length && !result.authorizations.length &&
      ["CREATED", "SAVED", "PAYER_ACTION_REQUIRED"].includes(result.status || "")) return "READY";
  const capture = result.captures[0];
  if (result.status !== "COMPLETED" || result.captures.length !== 1 || capture.status !== "COMPLETED" ||
      !capture.id || !matchesPrintAmount(capture.amount, total) || (capture.custom_id && capture.custom_id !== payment.id) ||
      (capture.supplementary_data?.related_ids?.order_id && capture.supplementary_data.related_ids.order_id !== session) ||
      (expectedCapture && expectedCapture !== capture.id)) throw new Error("Print capture is unverified.");
  const updated = await prisma.payment.updateMany({
    where: { id: payment.id, externalCheckoutSession: session, amountCents: total, currency: "USD",
      status: "PENDING", externalPaymentId: null, refundedCents: 0, confirmedRefundAt: null, disputedAt: null,
      order: { siteId, totalCents: total, currency: "USD", status: "PENDING" } },
    data: { status: "PAID", externalPaymentId: capture.id, providerVerifiedLive: true, providerVerifiedAt: new Date() }
  });
  if (!updated.count) {
    const current = await printCardPayment(siteId, orderId);
    requireCheckoutIdentity(current.payment.status === "PAID" && current.payment.externalPaymentId === capture.id &&
      current.payment.externalCheckoutSession === session && current.payment.providerVerifiedLive === true);
    if (current.payment.order.status === "FULFILLED" || current.payment.order.printLabReference) return "PAID";
  }
  // Order transition and WHCC handoff both lock the order and tolerate replay.
  await updateOrderStatus({ orderId, siteId, providerConfirmed: true, status: OrderStatus.PAID });
  return "PAID";
}

export async function createPayPalCheckoutSessionForOrder(orderId: string, siteId?: string) {
  const currentSiteId = siteId || (await getCurrentSiteId());
  const credentials = await requirePayPalCredentials(currentSiteId);
  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      siteId: currentSiteId
    },
    include: {
      gallerySelectionPurchase: { select: { id: true } },
      payments: {
        where: { provider: PaymentProvider.PAYPAL },
        orderBy: { createdAt: "asc" },
        take: 1
      }
    }
  });

  if (!order) throw new Error("Order not found.");
  if (order.status !== OrderStatus.PENDING && order.status !== OrderStatus.DRAFT) {
    throw new Error("PayPal checkout sessions can only be created before payment.");
  }
  if (order.totalCents <= 0) throw new Error("PayPal checkout requires a positive order total.");

  // Ordinary commerce retains its original payment choice; a gallery renewal
  // has a new immutable payment attempt and must never reuse an older key.
  const payment =
    (order.gallerySelectionPurchase
      ? await prisma.payment.findFirst({ where: { orderId: order.id, provider: PaymentProvider.PAYPAL }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })
      : order.payments[0]) ||
    (await prisma.payment.create({
      data: {
        amountCents: order.totalCents,
        currency: order.currency,
        orderId: order.id,
        provider: PaymentProvider.PAYPAL,
        status: PaymentStatus.PENDING
      }
    }));
  if (printCardSummary(payment.rawSummary)) throw new Error("Resume card payment from the print review.");
  if (order.gallerySelectionPurchase) assertGalleryCheckoutCreation(payment);
  const paypalOrder = await createPayPalOrder({
    amountCents: order.totalCents,
    cancelUrl: publicOrderUrl(order.orderNumber, "cancel", Boolean(order.gallerySelectionPurchase)),
    credentials,
    currency: order.currency,
    customId: payment.id,
    description: `Order ${order.orderNumber}`,
    guestCheckout: order.printLabName === "WHCC",
    returnUrl: publicOrderUrl(order.orderNumber, "success", Boolean(order.gallerySelectionPurchase))
  });
  const checkoutUrl = approveUrl(paypalOrder);
  if (!paypalOrder.id || !checkoutUrl) throw new Error("PayPal did not return a hosted checkout URL.");

  const orderCheckoutData = {
    checkoutUrl,
    notes: order.notes.includes("PayPal checkout")
      ? order.notes
      : `${order.notes ? `${order.notes}\n` : ""}PayPal checkout order created.`
  } satisfies Prisma.OrderUpdateManyMutationInput;
  const paymentCheckoutData = {
    amountCents: order.totalCents,
    currency: order.currency,
    externalCheckoutSession: paypalOrder.id,
    rawSummary: orderRawSummary({
      merchantId: credentials.merchantId,
      order: paypalOrder,
      strategy: "paypal_order"
    }),
    status: PaymentStatus.PENDING
  } satisfies Prisma.PaymentUpdateManyMutationInput;
  if (order.gallerySelectionPurchase) {
    await persistGalleryHostedCheckout({ purchaseId: order.gallerySelectionPurchase.id, orderId: order.id, paymentId: payment.id,
      siteId: order.siteId, orderData: orderCheckoutData, paymentData: paymentCheckoutData });
  } else {
    await prisma.$transaction([
      prisma.order.update({ where: { id: order.id }, data: orderCheckoutData }),
      prisma.payment.update({ where: { id: payment.id }, data: paymentCheckoutData })
    ]);
  }

  return prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { payments: true }
  });
}

export async function createPayPalCheckoutSessionForBillingDocument(input: {
  amountCents: number;
  billingDocumentId: string;
  siteId?: string;
  recoveryOnly?: boolean;
}) {
  const currentSiteId = input.siteId || (await getCurrentSiteId());
  const credentials = await requirePayPalCredentials(currentSiteId);
  const result = await prisma.$transaction(async (tx) => {
    const document = await tx.billingDocument.findFirst({
      where: {
        id: input.billingDocumentId,
        siteId: currentSiteId
      },
      include: { payments: true }
    });

    if (!document) throw new Error("Billing document not found.");
    if (document.status === BillingDocumentStatus.DRAFT) throw new Error("Send the billing document before payment.");
    if (document.status === BillingDocumentStatus.PAID || document.status === BillingDocumentStatus.VOID) {
      throw new Error("Finalized billing documents cannot receive another payment.");
    }

    const payment = await reserveBillingCheckout(tx, document, input.amountCents, PaymentProvider.PAYPAL,
      `${credentials.environment}:${credentials.merchantId}:${credentials.clientId}`, input.recoveryOnly);
    const publicAccessToken = await ensureBillingPublicToken(tx, document.id);

    return {
      document: {
        bookingId: document.bookingId,
        status: document.status,
        totalCents: document.totalCents,
        currency: document.currency,
        documentNumber: document.documentNumber,
        id: document.id,
        publicAccessToken,
        siteId: document.siteId,
        guestCheckout: Boolean(document.bookingId)
      },
      payment
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  const paypalOrder = await createPayPalOrder({
    amountCents: result.payment.amountCents,
    cancelUrl: publicBillingUrl(result.document.publicAccessToken, "cancel"),
    credentials,
    currency: result.payment.currency,
    customId: result.payment.id,
    description: `Payment for ${result.document.documentNumber}`,
    guestCheckout: result.document.guestCheckout,
    returnUrl: publicBillingUrl(result.document.publicAccessToken, "success")
  });
  const checkoutUrl = approveUrl(paypalOrder);
  if (!paypalOrder.id || !checkoutUrl) throw new Error("PayPal did not return a hosted checkout URL.");

  await persistBillingCheckout(result.document, result.payment.id, {
    checkoutProvider: PaymentProvider.PAYPAL,
    checkoutUrl,
    paymentExternalReference: paypalOrder.id
  }, {
    externalCheckoutSession: paypalOrder.id,
    rawSummary: orderRawSummary({
      merchantId: credentials.merchantId,
      order: paypalOrder,
      strategy: "paypal_order_billing_document"
    })
  }, input.recoveryOnly);

  return {
    checkoutUrl,
    paymentId: result.payment.id
  };
}

export async function constructPayPalWebhookEvent(rawBody: string, headers: Headers) {
  const transmission = Object.fromEntries(Object.entries(paypalTransmissionHeaders).map(([key, header]) => [key, headers.get(header)]));
  if (Object.values(transmission).some((value) => !value)) throw new PaymentWebhookRejected("Missing PayPal transmission headers.");
  const event = JSON.parse(rawBody) as PayPalWebhookEvent;
  if (!event || !payPalIdentifier(event.id) || !payPalIdentifier(event.event_type)) {
    throw new PaymentWebhookRejected("Missing PayPal event identity.");
  }
  const connected = await getConnectedPayPalCredentials();
  const results = await Promise.allSettled(connected.map(async (credentials) => {
    const verification = await paypalFetch<{ verification_status?: string }>(credentials, "/v1/notifications/verify-webhook-signature", {
      body: JSON.stringify({ ...transmission, webhook_event: event, webhook_id: credentials.webhookId }),
      method: "POST",
      signal: AbortSignal.timeout(4000)
    });
    return verification.verification_status === "SUCCESS" ? credentials : null;
  }));
  const verified = results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
  const match = verified[0];
  if (!match && results.some((result) => result.status === "rejected")) throw new Error("PayPal verification unavailable.");
  const payee = event.resource?.payee?.merchant_id;
  let merchantMatches = !payee || payee === match?.merchantId;
  // REST app setup stores a client ID, not the merchant's PayPal account ID.
  // For card events verify the payee on the saved order with that same app.
  if (!merchantMatches && match && match.merchantId === match.clientId && event.event_type === "PAYMENT.CAPTURE.COMPLETED") {
    const session = event.resource?.supplementary_data?.related_ids?.order_id;
    const payment = session && await findPayPalPayment(match.siteId, { orderId: session });
    if (session && payment && printCardSummary(payment.rawSummary)) {
      const remote = await paypalFetch<PrintCardOrder>(match, "/v2/checkout/orders/" + encodeURIComponent(session));
      merchantMatches = remote.id === session && remote.purchase_units?.[0]?.payee?.merchant_id === payee;
    }
  }
  if (!merchantMatches && match && match.merchantId === match.clientId && event.event_type === "PAYMENT.CAPTURE.REVERSED") {
    const captureId = reversedPayPalCaptureId(event);
    if (captureId) merchantMatches = (await showPayPalCapture(match, captureId)).payee?.merchant_id === payee;
  }
  if (!match || verified.length !== 1 ||
    connected.some((entry) => entry.siteId !== match.siteId && entry.webhookId === match.webhookId && entry.environment === match.environment) ||
    !merchantMatches) {
    throw new PaymentWebhookRejected("PayPal webhook merchant could not be verified.");
  }
  return { event, environment: match.environment, siteId: match.siteId };
}

const payPalCaptureIdPattern = /^[A-Z0-9]{1,20}$/;

function reversedPayPalCaptureId(event: PayPalWebhookEvent) {
  if (!event.resource) return null;
  return payPalRefundCaptureId(event.resource) ??
    (event.resource_type === "capture" && payPalCaptureIdPattern.test(event.resource.id ?? "") ? event.resource.id! : null);
}

async function showPayPalCapture(credentials: PayPalSiteCredentials, captureId: string) {
  const capture = await paypalFetch<PayPalCapture>(credentials, "/v2/payments/captures/" + encodeURIComponent(captureId));
  if (capture.id !== captureId) throw new Error("PayPal capture identity changed.");
  return capture;
}

function payPalIdentifier(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(value) ? value : "";
}

function payPalEventSummary(event: PayPalWebhookEvent): Prisma.InputJsonObject {
  const resource = event.resource || {};
  const amount = resource.amount || resource.seller_receivable_breakdown?.gross_amount;
  return {
    createdAt: typeof event.create_time === "string" && /^[\dTZ:.+-]{10,40}$/.test(event.create_time) ? event.create_time : "",
    eventId: payPalIdentifier(event.id),
    resource: {
      amount: typeof amount?.value === "string" && /^\d{1,15}(\.\d{1,3})?$/.test(amount.value) ? amount.value : "",
      captureId: payPalIdentifier(resource.id),
      currency: typeof amount?.currency_code === "string" && /^[A-Z]{3}$/.test(amount.currency_code) ? amount.currency_code : "",
      customId: payPalIdentifier(resource.custom_id),
      orderId: payPalIdentifier(resource.supplementary_data?.related_ids?.order_id),
      status: payPalIdentifier(resource.status)
    },
    resourceType: payPalIdentifier(event.resource_type),
    type: payPalIdentifier(event.event_type)
  };
}

async function claimPayPalEvent(event: PayPalWebhookEvent, siteId: string) {
  const eventId = event.id || crypto.randomUUID();
  const historical = await prisma.payPalWebhookEvent.findFirst({
    where: { siteId: "", eventId, status: PayPalWebhookEventStatus.PROCESSED },
    select: { id: true }
  });
  if (historical) return { claimed: false, eventId };
  try {
    await prisma.payPalWebhookEvent.create({
      data: {
        siteId,
        eventId,
        status: PayPalWebhookEventStatus.PROCESSING,
        summary: payPalEventSummary(event),
        type: event.event_type || ""
      }
    });
    return { claimed: true, eventId };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error;
    }

    const reclaimed = await prisma.payPalWebhookEvent.updateMany({
      where: {
        siteId,
        eventId,
        OR: [
          { status: PayPalWebhookEventStatus.FAILED },
          {
            status: PayPalWebhookEventStatus.PROCESSING,
            updatedAt: {
              lte: new Date(Date.now() - payPalEventStaleProcessingMs)
            }
          }
        ]
      },
      data: {
        error: "",
        processedAt: null,
        status: PayPalWebhookEventStatus.PROCESSING,
        summary: payPalEventSummary(event),
        type: event.event_type || ""
      }
    });

    return { claimed: reclaimed.count === 1, eventId };
  }
}

async function markPayPalEventProcessed(siteId: string, eventId: string) {
  await prisma.payPalWebhookEvent.update({
    where: { siteId_eventId: { siteId, eventId } },
    data: {
      error: "",
      processedAt: new Date(),
      status: PayPalWebhookEventStatus.PROCESSED
    }
  });
}

async function markPayPalEventFailed(siteId: string, eventId: string) {
  await prisma.payPalWebhookEvent.update({
    where: { siteId_eventId: { siteId, eventId } },
    data: {
      error: "PayPal webhook handling failed.",
      processedAt: null,
      status: PayPalWebhookEventStatus.FAILED
    }
  });
}

async function findPayPalPayment(siteId: string, input: { captureId?: string; customId?: string; orderId?: string }) {
  const candidates: Prisma.PaymentWhereInput[] = [];
  if (input.customId) candidates.push({ id: input.customId });
  if (input.captureId) candidates.push({ externalPaymentId: input.captureId });
  if (input.orderId) candidates.push({ externalCheckoutSession: input.orderId });

  for (const candidate of candidates) {
    const payment = await prisma.payment.findFirst({
      where: {
        provider: PaymentProvider.PAYPAL,
        order: { siteId },
        ...candidate
      },
      include: { order: { include: { gallerySelectionPurchase: { select: { id: true } } } } },
      orderBy: { createdAt: "asc" }
    });
    if (payment) return payment;
  }

  return null;
}

async function findPayPalBillingPayment(siteId: string, input: { captureId?: string; customId?: string; orderId?: string }) {
  if (!input.orderId && !input.captureId) return null;
  return prisma.billingPayment.findFirst({
    where: {
      provider: PaymentProvider.PAYPAL,
      billingDocument: { siteId },
      id: input.customId || undefined,
      externalCheckoutSession: input.orderId || undefined,
      ...(input.captureId ? {
        OR: [
          { externalPaymentId: input.captureId },
          ...(input.orderId ? [{ externalPaymentId: null }] : [])
        ]
      } : {})
    },
    include: { billingDocument: true }
  });
}

async function settlePayPalCapture(event: PayPalWebhookEvent, siteId: string, capture: PayPalCapture, live = false) {
  if (capture.status !== "COMPLETED") return;
  const orderId = capture.supplementary_data?.related_ids?.order_id || "";
  const capturedAmount = amountValueCents(capture.amount?.value || capture.seller_receivable_breakdown?.gross_amount?.value);
  const currency = capture.amount?.currency_code || capture.seller_receivable_breakdown?.gross_amount?.currency_code || "";

  const orderPayment = await findPayPalPayment(siteId, {
    captureId: capture.id,
    customId: capture.custom_id,
    orderId
  });
  if (orderPayment) {
    if (orderPayment.disputedAt) return;
    if (printCardSummary(orderPayment.rawSummary)) {
      requireCheckoutIdentity(live && Boolean(capture.id && orderId) && orderId === orderPayment.externalCheckoutSession &&
        (!capture.custom_id || capture.custom_id === orderPayment.id) && capturedAmount === orderPayment.amountCents && currency === orderPayment.currency);
      await confirmPayPalPrintCardOrder(siteId, orderPayment.orderId, capture.id);
      return;
    }
    if (orderPayment.order.gallerySelectionPurchase) {
      requireCheckoutIdentity(Boolean(capture.id) && orderId === orderPayment.externalCheckoutSession &&
        (!capture.custom_id || capture.custom_id === orderPayment.id));
    }
    if (capturedAmount !== orderPayment.amountCents) throw new Error(`PayPal capture amount mismatch for order ${orderPayment.order.orderNumber}.`);
    if (currency.toUpperCase() !== orderPayment.currency.toUpperCase()) throw new Error(`PayPal capture currency mismatch for order ${orderPayment.order.orderNumber}.`);

    await prisma.payment.update({
      where: { id: orderPayment.id },
      data: {
        externalPaymentId: capture.id || orderPayment.externalPaymentId,
        hostedReceiptUrl: capture.links?.find((link) => link.rel === "up")?.href || orderPayment.hostedReceiptUrl,
        rawSummary: payPalEventSummary(event),
        providerVerifiedAt: new Date(),
        providerVerifiedLive: live,
        status: PaymentStatus.PAID
      }
    });
    await updateOrderStatus({
      orderId: orderPayment.orderId,
      providerConfirmed: true,
      siteId: orderPayment.order.siteId,
      status: OrderStatus.PAID
    });
    return;
  }

  const billingPayment = await findPayPalBillingPayment(siteId, {
    captureId: capture.id,
    customId: capture.custom_id,
    orderId
  });
  if (!billingPayment) throw new Error("PayPal payment record not found.");
  if (billingPayment.disputedAt) return;
  if (capturedAmount !== billingPayment.amountCents) {
    throw new Error(`PayPal capture amount mismatch for billing document ${billingPayment.billingDocument.documentNumber}.`);
  }
  if (currency.toUpperCase() !== billingPayment.currency.toUpperCase()) {
    throw new Error(`PayPal capture currency mismatch for billing document ${billingPayment.billingDocument.documentNumber}.`);
  }

  await settleBillingPayment({
    billingPaymentId: billingPayment.id,
    capturedAt: new Date(capture.create_time || event.create_time || ""),
    externalCheckoutSession: orderId || billingPayment.externalCheckoutSession || undefined,
    externalPaymentId: capture.id || billingPayment.externalPaymentId || undefined,
    hostedReceiptUrl: capture.links?.find((link) => link.rel === "up")?.href || billingPayment.hostedReceiptUrl || undefined,
    rawSummary: payPalEventSummary(event),
    siteId: billingPayment.billingDocument.siteId
  });
}

async function captureApprovedPayPalOrder(event: PayPalWebhookEvent, siteId: string, live: boolean) {
  const orderId = event.resource?.id || "";
  if (!orderId) return;
  const orderPayment = await findPayPalPayment(siteId, { orderId });
  if (orderPayment?.disputedAt) return;
  if (orderPayment && printCardSummary(orderPayment.rawSummary)) {
    requireCheckoutIdentity(live && orderPayment.externalCheckoutSession === orderId);
    if (await confirmPayPalPrintCardOrder(siteId, orderPayment.orderId) !== "PAID") throw new Error("Approval pending.");
    return;
  }
  const billingPayment = orderPayment ? null : await findPayPalBillingPayment(siteId, { orderId });
  if (!orderPayment && !billingPayment) throw new Error("PayPal payment record not found for approved order.");
  if (billingPayment?.disputedAt) return;
  const credentials = await requirePayPalCredentials(siteId);
  if (billingPayment?.checkoutAccountKey &&
      billingPayment.checkoutAccountKey !== `${credentials.environment}:${credentials.merchantId}:${credentials.clientId}`) {
    throw new Error("PayPal checkout merchant changed.");
  }
  if (billingPayment?.billingDocument.bookingId) {
    const now = new Date();
    const started = await prisma.billingPayment.updateMany({
      where: {
        id: billingPayment.id, status: PaymentStatus.PENDING, externalCheckoutSession: orderId, disputedAt: null,
        billingDocument: { siteId, status: BillingDocumentStatus.SENT, booking: { status: "PENDING", startsAt: { gt: now } } },
        OR: [{ checkoutOperation: false }, { billingDocument: { OR: [{ dueAt: null }, { dueAt: { gt: now } }] } }]
      },
      data: { captureStartedAt: billingPayment.captureStartedAt || now }
    });
    if (!started.count) return;
  }

  const captured = await paypalFetch<PayPalCaptureResponse>(credentials, `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
    body: JSON.stringify({}),
    method: "POST",
    requestId: `paypal_capture_${orderId}`
  });
  const capture = captured.purchase_units?.flatMap((unit) => unit.payments?.captures || [])[0];
  if (capture) {
    requireCheckoutIdentity(captured.id === orderId);
    const boundCapture = { ...capture, supplementary_data: { ...capture.supplementary_data, related_ids: { ...capture.supplementary_data?.related_ids, order_id: orderId } } };
    await settlePayPalCapture(
      {
        ...event,
        event_type: "PAYMENT.CAPTURE.COMPLETED",
        resource: boundCapture
      },
      siteId,
      boundCapture,
      live && credentials.environment === "live"
    );
  }
}

export async function closePayPalBookingCheckout(siteId: string, orderId: string, locallyUncapturable: boolean) {
  const credentials = await requirePayPalCredentials(siteId);
  const order = await paypalFetch<PayPalCaptureResponse>(credentials, `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
  if (order.id !== orderId) throw new Error("PayPal checkout identity changed.");
  const capture = order.purchase_units?.flatMap((unit) => unit.payments?.captures || []).find(({ status }) => status === "COMPLETED");
  if (capture) {
    const boundCapture = { ...capture, supplementary_data: { ...capture.supplementary_data, related_ids: { order_id: orderId } } };
    await settlePayPalCapture({ event_type: "PAYMENT.CAPTURE.COMPLETED", resource: boundCapture }, siteId, boundCapture);
    return false;
  }
  if (order.purchase_units?.some((unit) => unit.payments?.captures?.some(({ status }) => status === "PENDING"))) return false;
  return order.status === "VOIDED" || (locallyUncapturable && ["CREATED", "PAYER_ACTION_REQUIRED", "APPROVED"].includes(order.status || ""));
}

async function handlePayPalPaymentFailed(event: PayPalWebhookEvent, siteId: string) {
  const resource = event.resource || {};
  const orderId = resource.supplementary_data?.related_ids?.order_id || "";
  const billingPayment = await findPayPalBillingPayment(siteId, {
    captureId: resource.id,
    customId: resource.custom_id,
    orderId
  });
  if (billingPayment) {
    await markBillingPaymentFailed({
      billingPaymentId: billingPayment.id,
      externalCheckoutSession: orderId || billingPayment.externalCheckoutSession || undefined,
      externalPaymentId: resource.id || billingPayment.externalPaymentId || undefined,
      rawSummary: payPalEventSummary(event),
      siteId: billingPayment.billingDocument.siteId
    });
    return;
  }

  const orderPayment = await findPayPalPayment(siteId, {
    captureId: resource.id,
    customId: resource.custom_id,
    orderId
  });
  if (!orderPayment || printCardSummary(orderPayment.rawSummary)) return;
  const failureData = {
    externalPaymentId: resource.id || orderPayment.externalPaymentId,
    rawSummary: orderPayment.order.gallerySelectionPurchase && orderPayment.rawSummary && typeof orderPayment.rawSummary === "object" && !Array.isArray(orderPayment.rawSummary)
      ? { ...orderPayment.rawSummary, ...payPalEventSummary(event) } : payPalEventSummary(event),
    status: orderPayment.status === PaymentStatus.PAID || orderPayment.status === PaymentStatus.REFUNDED ? orderPayment.status : PaymentStatus.FAILED
  };
  if (orderPayment.order.gallerySelectionPurchase) {
    requireCheckoutIdentity(orderId === orderPayment.externalCheckoutSession && (!resource.custom_id || resource.custom_id === orderPayment.id));
    await prisma.payment.updateMany({ where: { id: orderPayment.id, status: { notIn: [PaymentStatus.PAID, PaymentStatus.REFUNDED] } }, data: failureData });
  } else {
    await prisma.payment.update({ where: { id: orderPayment.id }, data: failureData });
  }
  const galleryPurchase = orderPayment.order.gallerySelectionPurchase;
  if (!galleryPurchase && (orderPayment.order.status === OrderStatus.DRAFT || orderPayment.order.status === OrderStatus.PENDING)) {
    await updateOrderStatus({
      orderId: orderPayment.orderId,
      siteId: orderPayment.order.siteId,
      status: OrderStatus.CANCELED
    });
  }
}

async function handlePayPalRefund(event: PayPalWebhookEvent, siteId: string) {
  const resource = event.resource;
  if (!resource || amountValueCents(resource.amount?.value) <= 0) return;
  // The refund resource id/custom_id is not the original capture/payment id.
  const captureId = payPalRefundCaptureId(resource);
  if (!captureId) throw new Error("PayPal refund is missing its original capture identity.");
  const payment = await prisma.payment.findFirst({ where: { provider: PaymentProvider.PAYPAL, externalPaymentId: captureId, order: { siteId } }, include: { order: true } });
  if (!payment) {
    const billingPayment = await prisma.billingPayment.findFirst({ where: { provider: PaymentProvider.PAYPAL, externalPaymentId: captureId, billingDocument: { siteId } }, select: { id: true } });
    if (billingPayment) {
      await recordBillingRefund(siteId, billingPayment.id, captureId, payPalRefundObservation(resource));
      return;
    }
    throw new Error("PayPal capture payment not yet recorded for refund; retry the event.");
  }
  if (resource.status !== "COMPLETED") return;
  const amountCents = amountValueCents(resource.amount?.value);
  await revokeGalleryPurchaseForRefund({ paymentId: payment.id, orderId: payment.orderId, siteId: payment.order.siteId,
    amountCents, currency: resource.amount?.currency_code || "", paymentCurrency: payment.currency });
  if (amountCents >= payment.amountCents && ["PAID", "FULFILLED", "REFUNDED"].includes(payment.order.status)) {
    await updateOrderStatus({ orderId: payment.orderId, siteId, providerConfirmed: true, status: OrderStatus.REFUNDED });
  }
}

async function holdPayPalCapture(siteId: string, captureId: string) {
  const orderPaymentWhere = { provider: PaymentProvider.PAYPAL, order: { siteId } };
  const billingPaymentWhere = { provider: PaymentProvider.PAYPAL, billingDocument: { siteId } };
  const found = await prisma.payment.findFirst({
    where: { ...orderPaymentWhere, externalPaymentId: captureId },
    select: { id: true, orderId: true }
  });
  const billed = !found && await prisma.billingPayment.findFirst({
    where: { ...billingPaymentWhere, externalPaymentId: captureId },
    select: { id: true }
  });

  let orderPayment = found;
  let billingPayment = billed || null;
  let session: string | undefined;
  if (!orderPayment && !billingPayment) {
    // A dispute can arrive before settlement has written the capture ID. Bind it via PayPal's own lookup.
    const credentials = await requirePayPalCredentials(siteId);
    if (credentials.environment !== "live") throw new Error("PayPal connection changed.");
    const capture = await showPayPalCapture(credentials, captureId);
    session = capture.supplementary_data?.related_ids?.order_id;
    if (!session) {
      const link = capture.links?.find(entry => entry.rel === "up" && entry.href);
      if (link?.href) {
        const url = new URL(link.href);
        if (url.origin === paypalApiBaseUrl(credentials.environment)) {
          session = /^\/v2\/checkout\/orders\/([A-Z0-9]{1,20})$/.exec(url.pathname)?.[1];
        }
      }
    }
    if (!session) throw new Error("PayPal dispute is awaiting capture reconciliation.");

    const binding = {
      externalCheckoutSession: session,
      OR: [{ externalPaymentId: captureId }, { externalPaymentId: null }]
    };
    orderPayment = await prisma.payment.findFirst({
      where: { ...orderPaymentWhere, ...binding },
      select: { id: true, orderId: true }
    });
    if (!orderPayment) billingPayment = await prisma.billingPayment.findFirst({
      where: { ...billingPaymentWhere, ...binding },
      select: { id: true }
    });
  }

  const identity = session
    ? { externalCheckoutSession: session, OR: [{ externalPaymentId: captureId }, { externalPaymentId: null }] }
    : { externalPaymentId: captureId };
  const disputedAt = new Date();
  if (orderPayment) {
    const { id, orderId } = orderPayment;
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} AND "siteId" = ${siteId} FOR UPDATE`;
      const result = await tx.payment.updateMany({
        where: { ...orderPaymentWhere, ...identity, id, orderId, disputedAt: null },
        data: { disputedAt, externalPaymentId: captureId }
      });
      if (!result.count) {
        const existing = await tx.payment.findFirst({
          where: { ...orderPaymentWhere, ...identity, id, orderId, disputedAt: { not: null } }, select: { id: true }
        });
        if (!existing) throw new Error("PayPal dispute payment changed.");
      }
      await tx.giftCard.updateMany({
        where: { siteId, saleOrderItem: { orderId }, status: "ACTIVE" },
        data: { status: "DISABLED" }
      });
    });
  } else if (billingPayment) {
    const { id } = billingPayment;
    const result = await prisma.billingPayment.updateMany({
      where: { ...billingPaymentWhere, ...identity, id, disputedAt: null },
      data: { disputedAt, externalPaymentId: captureId }
    });
    if (!result.count && !await prisma.billingPayment.findFirst({
      where: { ...billingPaymentWhere, ...identity, id, disputedAt: { not: null } }, select: { id: true }
    })) throw new Error("PayPal dispute billing payment changed.");
  } else {
    throw new Error("PayPal dispute is awaiting capture reconciliation.");
  }
}

async function holdPayPalEvent(event: PayPalWebhookEvent, siteId: string) {
  if (event.event_type === "PAYMENT.CAPTURE.REVERSED") {
    const captureId = reversedPayPalCaptureId(event);
    if (!captureId) throw new Error("PayPal reversal has no capture identity.");
    await holdPayPalCapture(siteId, captureId);
    return;
  }
  const transactions = event.resource?.disputed_transactions;
  if (!Array.isArray(transactions) || !transactions.length || transactions.length > 20 ||
      transactions.some(entry => !payPalCaptureIdPattern.test(entry?.seller_transaction_id ?? ""))) {
    throw new Error("PayPal dispute has no capture identity.");
  }
  for (const captureId of new Set(transactions.map(entry => entry.seller_transaction_id!))) {
    await holdPayPalCapture(siteId, captureId);
  }
}

async function dispatchPayPalEvent(event: PayPalWebhookEvent, siteId: string, live: boolean) {
  if (event.event_type === "CUSTOMER.DISPUTE.CREATED" || event.event_type === "PAYMENT.CAPTURE.REVERSED") {
    if (live) await holdPayPalEvent(event, siteId);
    return;
  }
  if (event.event_type === "PAYMENT.CAPTURE.REFUNDED") {
    await handlePayPalRefund(event, siteId);
    return;
  }

  if (event.event_type === "CHECKOUT.ORDER.APPROVED") {
    await captureApprovedPayPalOrder(event, siteId, live);
    return;
  }

  if (event.event_type === "PAYMENT.CAPTURE.COMPLETED" && event.resource) {
    await settlePayPalCapture(event, siteId, event.resource, live);
    return;
  }

  if (
    event.event_type === "PAYMENT.CAPTURE.DENIED" ||
    event.event_type === "PAYMENT.CAPTURE.DECLINED" ||
    event.event_type === "CHECKOUT.ORDER.VOIDED"
  ) {
    await handlePayPalPaymentFailed(event, siteId);
  }
}

export async function handlePayPalWebhookEvent(event: PayPalWebhookEvent, siteId: string, live = false) {
  const claim = await claimPayPalEvent(event, siteId);
  if (!claim.claimed) return { duplicate: true };

  try {
    await dispatchPayPalEvent(event, siteId, live);
    await markPayPalEventProcessed(siteId, claim.eventId);
    return { duplicate: false };
  } catch (error) {
    await markPayPalEventFailed(siteId, claim.eventId);
    throw error;
  }
}

async function createPayPalGatewayCheckoutSession(input: PaymentGatewayCheckoutInput) {
  if (input.kind === "order") {
    const order = await createPayPalCheckoutSessionForOrder(input.orderId, input.siteId);
    return {
      checkoutUrl: String(order.checkoutUrl || ""),
      order,
      provider: PaymentProvider.PAYPAL
    };
  }

  const result = await createPayPalCheckoutSessionForBillingDocument({
    amountCents: input.amountCents,
    billingDocumentId: input.billingDocumentId,
    recoveryOnly: input.recoveryOnly,
    siteId: input.siteId
  });

  return {
    checkoutUrl: result.checkoutUrl,
    paymentId: result.paymentId,
    provider: PaymentProvider.PAYPAL
  };
}

async function refundPayPalGatewayPayment(input: { amountCents?: number; paymentId: string; siteId: string }) {
  const payment = await prisma.payment.findFirst({
    where: {
      id: input.paymentId,
      order: { siteId: input.siteId },
      provider: PaymentProvider.PAYPAL
    },
    include: { order: true }
  });
  if (payment) {
    if (!payment.externalPaymentId) throw new Error("PayPal capture id is missing for this order payment.");
    const amountCents = input.amountCents || payment.amountCents;
    const credentials = await requirePayPalCredentials(payment.order.siteId);
    const refund = await paypalFetch<PayPalRefundResponse>(credentials, `/v2/payments/captures/${encodeURIComponent(payment.externalPaymentId)}/refund`, {
      body: JSON.stringify({
        amount: {
          currency_code: assertPayPalCurrency(payment.currency),
          value: payPalAmount(amountCents)
        }
      }),
      method: "POST",
      requestId: `paypal_refund_${payment.id}_${amountCents}`
    });
    if (refund.status === "COMPLETED") await revokeGalleryPurchaseForRefund({ paymentId: payment.id, orderId: payment.orderId, siteId: payment.order.siteId,
      amountCents: amountValueCents(refund.amount?.value), currency: refund.amount?.currency_code || "", paymentCurrency: payment.currency });
    const isFullRefund = refund.status === "COMPLETED" && amountCents >= payment.amountCents;
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        rawSummary: {
          refund: { id: refund.id, status: refund.status },
          strategy: "paypal_refund"
        },
        status: isFullRefund ? PaymentStatus.REFUNDED : payment.status
      }
    });
    if (isFullRefund) {
      await updateOrderStatus({
        orderId: payment.orderId,
        providerConfirmed: true,
        siteId: payment.order.siteId,
        status: OrderStatus.REFUNDED
      });
    }
    return refund;
  }

  throw new Error("PayPal order payment not found for refund.");
}

function payPalRefundObservation(refund: PayPalRefundResponse): BillingRefundObservation {
  return {
    externalRefundId: refund.id || "", amountCents: amountValueCents(refund.amount?.value),
    currency: refund.amount?.currency_code || "", providerCreatedAt: new Date(refund.create_time || ""), requestId: refund.custom_id,
    status: refund.status === "COMPLETED" ? "SUCCEEDED" : refund.status === "FAILED" || refund.status === "CANCELLED" ? "FAILED" : "PENDING"
  };
}

async function refundPayPalBilling(input: GatewayBillingRefundInput) {
  const credentials = await requirePayPalCredentials(input.siteId);
  const refund = input.externalRefundId
    ? await paypalFetch<PayPalRefundResponse>(credentials, `/v2/payments/refunds/${encodeURIComponent(input.externalRefundId)}`)
    : await paypalFetch<PayPalRefundResponse>(credentials, `/v2/payments/captures/${encodeURIComponent(input.captureId)}/refund`, {
      body: JSON.stringify({
        amount: { currency_code: assertPayPalCurrency(input.currency), value: payPalAmount(input.amountCents) },
        custom_id: input.requestId
      }), method: "POST", requestId: input.requestId
    });
  if (payPalRefundCaptureId(refund) !== input.captureId) throw new Error("PayPal refund capture does not match.");
  return payPalRefundObservation(refund);
}

export const paypalPaymentGateway: PaymentGateway = {
  provider: PaymentProvider.PAYPAL,
  createCheckoutSession: createPayPalGatewayCheckoutSession,
  handleWebhookEvent: ({ event, siteId, environment }) => handlePayPalWebhookEvent(event as PayPalWebhookEvent, siteId, environment === "live"),
  refundBilling: refundPayPalBilling,
  refund: async (input) => refundPayPalGatewayPayment(input),
  supportedWallets: async () => [],
  verifyWebhook: ({ headers, rawBody }) => constructPayPalWebhookEvent(rawBody, headers || new Headers())
};

/** An APPROVED/COMPLETED order may still be captured; never replace it. */
export async function inspectPayPalGalleryCheckout(input: GalleryCheckoutIdentity): Promise<GalleryCheckoutInspection> {
  const credentials = await requirePayPalCredentials(input.siteId);
  const order = await paypalFetch<PayPalOrderResponse & {
    intent?: string;
    purchase_units?: Array<{ custom_id?: string; amount?: PayPalMoney; payee?: { merchant_id?: string }; payments?: { captures?: Array<{ status?: string }>; authorizations?: Array<{ status?: string }> } }>;
  }>(credentials, `/v2/checkout/orders/${encodeURIComponent(input.checkoutSessionId)}`);
  const unit = order.purchase_units?.[0];
  requireCheckoutIdentity(order.id === input.checkoutSessionId && order.intent === "CAPTURE" && order.purchase_units?.length === 1 &&
    unit?.custom_id === input.paymentId && /^\d+\.\d{2}$/.test(unit.amount?.value || "") && amountValueCents(unit.amount?.value) === input.amountCents &&
    unit.amount?.currency_code?.toUpperCase() === input.currency.toUpperCase() &&
    (!unit.payee?.merchant_id || unit.payee.merchant_id === credentials.merchantId));
  const payments = [...(unit?.payments?.captures || []), ...(unit?.payments?.authorizations || [])];
  // Even a failed capture can leave a reusable approved order. Only VOIDED is terminal.
  if (payments.some(payment => payment.status !== "VOIDED")) return { state: "WAITING" };
  if (order.status === "VOIDED") return { state: "TERMINAL", providerState: "VOIDED" };
  if (["CREATED", "SAVED", "PAYER_ACTION_REQUIRED"].includes(order.status || "")) {
    return { state: "OPEN", checkoutUrl: safeHostedCheckoutUrl(approveUrl(order)) };
  }
  return { state: "WAITING" };
}
