INSERT INTO "WhatsAppConsent" (
  "id",
  "organizationId",
  "contactId",
  "action",
  "source",
  "categories",
  "evidence",
  "occurredAt"
)
SELECT
  gen_random_uuid(),
  "organizationId",
  "id",
  'REVOKED'::"WhatsAppConsentAction",
  'LEGACY_OPT_OUT_BACKFILL',
  ARRAY[
    'SERVICE'::"WhatsAppConsentCategory",
    'UTILITY'::"WhatsAppConsentCategory",
    'MARKETING'::"WhatsAppConsentCategory"
  ],
  COALESCE("optOutReason", 'legacy-opt-out'),
  "optedOutAt"
FROM "Contact"
WHERE "optedOutAt" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "WhatsAppConsent"
    WHERE "WhatsAppConsent"."contactId" = "Contact"."id"
      AND "WhatsAppConsent"."action" = 'REVOKED'
  );
