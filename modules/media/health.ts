import "server-only";

import { MediaDriver } from "@prisma/client";
import { isMediaUploadDriverConfigured } from "@/lib/media";
import { warning, type ModuleHealthCheck } from "@/lib/platform-health";

export const getHealth: ModuleHealthCheck = async ({ settings }) => {
  const uploadsExpected = settings.mediaDriver !== MediaDriver.REPO;
  if (uploadsExpected && !isMediaUploadDriverConfigured(settings.mediaDriver)) {
    return [warning("Photo uploads are unavailable", "Ask support to check the storage connection.", "critical", "media", "/admin/modules/media")];
  }
  return [];
};
