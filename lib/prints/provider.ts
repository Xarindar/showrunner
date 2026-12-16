import "server-only";
import { prisma } from "@/lib/prisma";
import { decryptWhccKey, hostedPrintSandboxEnabled, WHCC_API_VERSION } from "./whcc";

export async function livePrintsEnabled(siteId: string) {
  if (process.env.NODE_ENV !== "production" || hostedPrintSandboxEnabled(siteId) || !process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://")) return false;
  return Boolean(await prisma.whccLiveConnection.count({ where: { siteId } }));
}
export async function whccRequest(siteId: string, path: string, body?: unknown, idempotencyKey?: string) {
  const live = await livePrintsEnabled(siteId);
  let key: string | undefined;
  if (live) {
    const saved = await prisma.whccLiveConnection.findUniqueOrThrow({ where: { siteId } });
    key = decryptWhccKey(saved.encryptedKey, siteId);
  }
  if (!key) {
    const connection = await prisma.whccConnection.findUnique({ where: { siteId } });
    if (!connection || connection.mocked) throw new Error("Connect a WHCC account.");
    key = decryptWhccKey(connection.encryptedKey, siteId);
  }
  return request(live, key, path, body, idempotencyKey);
}

export async function liveWhccClient(siteId: string) {
  if (!await livePrintsEnabled(siteId)) return null;
  const connection = await prisma.whccLiveConnection.findUnique({ where: { siteId } });
  if (!connection) return null;
  const key = decryptWhccKey(connection.encryptedKey, siteId);
  return { request: (path: string, body?: unknown, idempotencyKey?: string) => request(true, key, path, body, idempotencyKey) };
}

export class WhccRequestError extends Error {
  constructor(readonly status: number) {
    super("WHCC could not complete this request.");
  }
}

async function request(live: boolean, key: string, path: string, body?: unknown, idempotencyKey?: string) {
  const response = await fetch((live ? "https://apis.whcc.com" : "https://apis-stage.whcc.com") + "/api/v1/" + path, {
    method: body ? "POST" : "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + key, "WHCC-API-Version": WHCC_API_VERSION, "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new WhccRequestError(response.status);
  return response.json();
}
