import "server-only";

import { AutomationRunStatus, WebhookDeliveryStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { warning, type ModuleHealthCheck } from "@/lib/platform-health";

export const getHealth: ModuleHealthCheck = async ({ settings, now }) => {
  const warnings = [];
  const [
    queuedAutomationRunCount,
    deadLetterRunCount,
    pendingWebhookDeliveryCount,
    failedWebhookDeliveryCount
  ] = await Promise.all([
    prisma.automationRun.count({
      where: { automation: { siteId: settings.siteId }, status: AutomationRunStatus.QUEUED, nextAttemptAt: { lte: now } }
    }),
    prisma.automationRun.count({ where: { automation: { siteId: settings.siteId }, status: AutomationRunStatus.DEAD_LETTER } }),
    prisma.webhookDelivery.count({
      where: {
        status: WebhookDeliveryStatus.PENDING,
        nextAttemptAt: { lte: now },
        OR: [{ automation: { siteId: settings.siteId } }, { webhookEndpoint: { siteId: settings.siteId } }]
      }
    }),
    prisma.webhookDelivery.count({
      where: {
        status: WebhookDeliveryStatus.FAILED,
        OR: [{ automation: { siteId: settings.siteId } }, { webhookEndpoint: { siteId: settings.siteId } }]
      }
    })
  ]);

  if (failedWebhookDeliveryCount > 0) {
    warnings.push(
      warning(
        "Failed webhook deliveries",
        `${failedWebhookDeliveryCount} webhook deliver${failedWebhookDeliveryCount === 1 ? "y has" : "ies have"} failed and need review.`,
        "warning",
        "automation",
        "/admin/modules/automation"
      )
    );
  }

  if (deadLetterRunCount > 0) {
    warnings.push(
      warning(
        "Automations failed",
        `${deadLetterRunCount} automation run${deadLetterRunCount === 1 ? " has" : "s have"} stopped. Open run history to retry.`,
        "warning",
        "automation",
        "/admin/modules/automation"
      )
    );
  }

  if (queuedAutomationRunCount > 0) {
    warnings.push(
      warning(
        "Automation runs waiting",
        `${queuedAutomationRunCount} automation run${queuedAutomationRunCount === 1 ? " is" : "s are"} waiting. Review activity if it stays queued.`,
        "info",
        "automation",
        "/admin/modules/automation"
      )
    );
  }

  if (pendingWebhookDeliveryCount > 0) {
    warnings.push(
      warning(
        "Webhook deliveries waiting",
        `${pendingWebhookDeliveryCount} webhook deliver${pendingWebhookDeliveryCount === 1 ? "y is" : "ies are"} waiting. Review activity if it stays queued.`,
        "info",
        "automation",
        "/admin/modules/automation"
      )
    );
  }

  return warnings;
};
