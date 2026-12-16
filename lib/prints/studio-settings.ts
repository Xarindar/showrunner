
import "server-only";
import { prisma } from "@/lib/prisma";
import { studioPrintAddress } from "./studio-print-details";

export async function getStudioPrintAddress(siteId: string) {
  const saved = await prisma.whccStudioSettings.findUnique({ where: { siteId } });
  return { address: studioPrintAddress.safeParse(saved?.address).data ?? null, revision: saved?.revision ?? 0 };
}
