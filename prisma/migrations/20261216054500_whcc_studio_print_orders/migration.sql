
CREATE TABLE "WhccStudioSettings" (
    "siteId" TEXT NOT NULL,
    "address" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "WhccStudioSettings_pkey" PRIMARY KEY ("siteId"),
    CONSTRAINT "WhccStudioSettings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "StudioPrintOrder" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "submissionBody" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attemptedAt" TIMESTAMP(3),
    "submissionId" TEXT,
    "status" TEXT,
    "orderNumbers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "StudioPrintOrder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioPrintOrder_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioPrintOrder_siteId_mediaAssetId_attemptedAt_idx" ON "StudioPrintOrder"("siteId", "mediaAssetId", "attemptedAt");
CREATE INDEX "StudioPrintOrder_attemptedAt_expiresAt_idx" ON "StudioPrintOrder"("attemptedAt", "expiresAt");

CREATE TABLE "StudioPrintDesign" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "providerItemId" TEXT NOT NULL,
    "finishedItemId" TEXT,
    "accountId" TEXT NOT NULL,
    "returnTokenHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "StudioPrintDesign_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioPrintDesign_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioPrintDesign_expiresAt_idx" ON "StudioPrintDesign"("expiresAt");
