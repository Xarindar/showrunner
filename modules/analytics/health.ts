import "server-only";

import { normalizeAnalyticsRetentionDays } from "@/lib/analytics/config";
import { prisma } from "@/lib/prisma";
import { warning, type ModuleHealthCheck } from "@/lib/platform-health";

export const getHealth: ModuleHealthCheck = async ({ settings, now }) => {
  const cutoff = new Date(now.getTime() - (normalizeAnalyticsRetentionDays(settings.analyticsRetentionDays) + 1) * 86_400_000);
  const overdue = await prisma.analyticsEvent.findFirst({
    where: { siteId: settings.siteId, occurredAt: { lt: cutoff } },
    select: { id: true }
  });
  return overdue ? [
    warning("Analytics cleanup is overdue", "Contact support to resume automatic cleanup.", "warning", "analytics")
  ] : [];
};
