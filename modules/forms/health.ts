import "server-only";

import { FormStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { warning, type ModuleHealthCheck } from "@/lib/platform-health";

export const getHealth: ModuleHealthCheck = async ({ settings }) => {
  const warnings = [];
  const [formCount, activeFormCount] = await Promise.all([
    prisma.form.count({ where: { siteId: settings.siteId } }),
    prisma.form.count({ where: { siteId: settings.siteId, status: FormStatus.ACTIVE } })
  ]);

  if (formCount > 0 && activeFormCount === 0) {
    warnings.push(
      warning("No active forms", "Publish a form before sharing it with clients.", "warning", "forms", "/admin/modules/forms")
    );
  }

  return warnings;
};
