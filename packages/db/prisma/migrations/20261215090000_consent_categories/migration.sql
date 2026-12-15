-- CreateEnum
CREATE TYPE "consent_category" AS ENUM ('marketing', 'utility');

-- Consent records say which message categories they cover. Records made before categories
-- existed used the general wording "agreed to receive WhatsApp messages from you", so they
-- cover both.
ALTER TABLE "contact_consents" ADD COLUMN "categories" "consent_category"[];
UPDATE "contact_consents" SET "categories" = ARRAY['marketing', 'utility']::"consent_category"[];
ALTER TABLE "contact_consents" ALTER COLUMN "categories" SET NOT NULL;
ALTER TABLE "contact_consents" ADD CONSTRAINT "contact_consents_categories_not_empty"
  CHECK (cardinality("categories") > 0);

-- Contacts carry one consent status per category, starting from the single status they had.
ALTER TABLE "contacts"
  ADD COLUMN "marketing_consent" "consent_status" NOT NULL DEFAULT 'unknown',
  ADD COLUMN "marketing_consent_at" TIMESTAMPTZ(6),
  ADD COLUMN "utility_consent" "consent_status" NOT NULL DEFAULT 'unknown',
  ADD COLUMN "utility_consent_at" TIMESTAMPTZ(6);
UPDATE "contacts" SET
  "marketing_consent" = "consent_status",
  "marketing_consent_at" = "consent_updated_at",
  "utility_consent" = "consent_status",
  "utility_consent_at" = "consent_updated_at";

DROP INDEX "contacts_business_id_consent_status_idx";
ALTER TABLE "contacts" DROP COLUMN "consent_status", DROP COLUMN "consent_updated_at";

-- CreateIndex
CREATE INDEX "contacts_business_id_marketing_consent_idx" ON "contacts"("business_id", "marketing_consent");
CREATE INDEX "contacts_business_id_utility_consent_idx" ON "contacts"("business_id", "utility_consent");
