CREATE TABLE "PrintEditorSession" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "artworkId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "providerItemId" TEXT NOT NULL,
    "providerProductId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "returnUrl" TEXT NOT NULL,
    "returnTokenHash" TEXT,
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PrintEditorSession_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PrintEditorSession_siteId_expiresAt_idx" ON "PrintEditorSession"("siteId", "expiresAt");
ALTER TABLE "PrintCheckout" ADD COLUMN "editorFingerprint" TEXT;
