CREATE TABLE "PrintCheckout" (
 "id" TEXT PRIMARY KEY, "siteId" TEXT NOT NULL REFERENCES "Site"("id") ON DELETE CASCADE,
 "artworkId" TEXT NOT NULL, "offerId" TEXT NOT NULL, "orderId" TEXT UNIQUE REFERENCES "Order"("id"),
 "environment" TEXT NOT NULL, "accountId" TEXT NOT NULL, "submissionBody" JSONB NOT NULL,
 "email" TEXT NOT NULL, "customerName" TEXT NOT NULL, "itemName" TEXT NOT NULL, "subtotalCents" INTEGER NOT NULL,
 "shippingCents" INTEGER NOT NULL, "taxCents" INTEGER NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
 "submissionId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PrintCheckout_siteId_orderId_idx" ON "PrintCheckout"("siteId","orderId");
