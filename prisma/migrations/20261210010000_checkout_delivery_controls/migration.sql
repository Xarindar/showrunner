ALTER TABLE "OrderItem" ADD COLUMN "photoSelectionAllowance" INTEGER;
-- Current product settings cannot establish how many photos an older sale included.
ALTER TABLE "Payment" ADD COLUMN "providerVerifiedLive" BOOLEAN,
  ADD COLUMN "confirmedRefundAt" TIMESTAMP(3), ADD COLUMN "disputedAt" TIMESTAMP(3);
UPDATE "Payment" SET "providerVerifiedLive" = ("rawSummary"->>'livemode')::boolean
  WHERE provider = 'STRIPE' AND "providerVerifiedAt" IS NOT NULL
  AND jsonb_typeof("rawSummary"->'livemode') = 'boolean';
ALTER TABLE "BillingPayment" ADD COLUMN "disputedAt" TIMESTAMP(3);
CREATE INDEX "PrintCheckout_orderId_expiresAt_idx" ON "PrintCheckout"("orderId", "expiresAt");
ALTER TABLE "Order" ADD COLUMN "couponReservedAt" TIMESTAMP(3);
