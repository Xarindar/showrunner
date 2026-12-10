UPDATE "AuditLog" SET metadata = metadata - 'code', "targetLabel" = "targetId"
WHERE "targetType" = 'gift_card' AND action IN ('gift_card.issued', 'gift_card.redeemed');

UPDATE "AuditLogFailure" SET payload = '{}', error = 'Gift card audit record could not be written.'
WHERE "targetType" = 'gift_card' AND action IN ('gift_card.issued', 'gift_card.redeemed');
