UPDATE "PayPalWebhookEvent"
SET "summary" = "summary" - 'summary'
WHERE jsonb_typeof("summary") = 'object' AND "summary" ? 'summary';

UPDATE "Payment"
SET "rawSummary" = "rawSummary" - 'summary'
WHERE "provider" = 'PAYPAL' AND jsonb_typeof("rawSummary") = 'object' AND "rawSummary" ? 'summary';

UPDATE "BillingPayment"
SET "rawSummary" = "rawSummary" - 'summary'
WHERE "provider" = 'PAYPAL' AND jsonb_typeof("rawSummary") = 'object' AND "rawSummary" ? 'summary';
