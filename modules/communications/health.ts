import "server-only";

import { EmailCheckStatus, EmailOutboxStatus, EmailSendingDomainStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { warning, type ModuleHealthCheck } from "@/lib/platform-health";

export const getHealth: ModuleHealthCheck = async ({ settings, now }) => {
  const warnings = [];
  const staleEmailCutoff = new Date(now.getTime() - 15 * 60 * 1000);

  const [failedEmailCount, staleQueuedEmailCount, verifiedSenderCount, failingSendingDomainCount, emailConnection] = await Promise.all([
    prisma.emailOutbox.count({ where: { siteId: settings.siteId, status: EmailOutboxStatus.FAILED } }),
    prisma.emailOutbox.count({ where: { siteId: settings.siteId, status: EmailOutboxStatus.QUEUED, nextAttemptAt: { lt: staleEmailCutoff } } }),
    prisma.emailSenderIdentity.count({ where: { siteId: settings.siteId, isVerified: true } }),
    prisma.emailSendingDomain.count({
      where: {
        siteId: settings.siteId,
        OR: [
          { status: EmailSendingDomainStatus.FAILED },
          { spfStatus: EmailCheckStatus.FAIL },
          { dkimStatus: EmailCheckStatus.FAIL },
          { dmarcStatus: EmailCheckStatus.FAIL }
        ]
      }
    }),
    prisma.emailProviderConnection.findUnique({ where: { siteId: settings.siteId }, select: { connectionError: true } })
  ]);

  if (!process.env.SMTP_HOST && !emailConnection) {
    warnings.push(
      warning(
        "Connect an email address",
        "Open Settings → Email to connect your own email provider before relying on customer email delivery.",
        process.env.NODE_ENV === "production" ? "critical" : "warning",
        "communications",
        "/admin/modules/settings/email"
      )
    );
  }

  if (emailConnection?.connectionError) {
    warnings.push(warning("Email provider needs attention", "Reconnect your email account or send a test message from Email settings.", "critical", "communications", "/admin/modules/settings/email"));
  }

  if (failedEmailCount > 0) {
    warnings.push(
      warning(
        "Email failed to send",
        `${failedEmailCount} message${failedEmailCount === 1 ? " needs" : "s need"} review.`,
        "critical",
        "communications",
        "/admin/modules/communications"
      )
    );
  }

  if (staleQueuedEmailCount > 0) {
    warnings.push(
      warning(
        "Email delivery is delayed",
        `${staleQueuedEmailCount} queued email${staleQueuedEmailCount === 1 ? "" : "s"} waiting to send.`,
        "warning",
        "communications",
        "/admin/modules/communications"
      )
    );
  }

  if (failingSendingDomainCount > 0) {
    warnings.push(
      warning(
        "Email domain needs verification",
        `${failingSendingDomainCount} sender domain${failingSendingDomainCount === 1 ? "" : "s"} need attention. Review the verification steps in Communications.`,
        "warning",
        "communications",
        "/admin/modules/communications"
      )
    );
  }

  if (verifiedSenderCount === 0) {
    warnings.push(
      warning(
        "Marketing sender needs verification",
        "Verify a sender before sending marketing emails.",
        "info",
        "communications",
        "/admin/modules/communications"
      )
    );
  }

  return warnings;
};
