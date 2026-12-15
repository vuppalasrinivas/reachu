-- CreateEnum
CREATE TYPE "charge_status" AS ENUM ('pending', 'charged', 'free', 'not_charged', 'simulated');

-- AlterTable
ALTER TABLE "whatsapp_accounts" ADD COLUMN     "billing_sync_error" TEXT,
ADD COLUMN     "billing_synced_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "rate_cards" (
    "id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "market" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "marketing_rate" DECIMAL(12,6) NOT NULL,
    "utility_rate" DECIMAL(12,6) NOT NULL,
    "authentication_rate" DECIMAL(12,6) NOT NULL,
    "source" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_charges" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "whatsapp_account_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "message_id" UUID,
    "campaign_recipient_id" UUID,
    "category" "template_category" NOT NULL,
    "market" CHAR(2),
    "rate_card_id" UUID,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "rate" DECIMAL(12,6),
    "status" "charge_status" NOT NULL DEFAULT 'pending',
    "estimated_cost" DECIMAL(14,6) NOT NULL DEFAULT 0,
    "actual_cost" DECIMAL(14,6),
    "reconciled_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "charged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "message_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_actuals" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "whatsapp_account_id" UUID NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "category" TEXT NOT NULL,
    "market" VARCHAR(2) NOT NULL,
    "pricing_type" TEXT NOT NULL,
    "volume" INTEGER NOT NULL,
    "cost" DECIMAL(14,6) NOT NULL,
    "currency" CHAR(3),
    "fetched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_actuals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rate_cards_version_key" ON "rate_cards"("version");

-- CreateIndex
CREATE UNIQUE INDEX "rate_cards_market_currency_effective_from_key" ON "rate_cards"("market", "currency", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "message_charges_message_id_key" ON "message_charges"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "message_charges_campaign_recipient_id_key" ON "message_charges"("campaign_recipient_id");

-- CreateIndex
CREATE INDEX "message_charges_campaign_id_status_idx" ON "message_charges"("campaign_id", "status");

-- CreateIndex
CREATE INDEX "message_charges_business_id_charged_at_idx" ON "message_charges"("business_id", "charged_at");

-- CreateIndex
CREATE INDEX "message_charges_whatsapp_account_id_charged_at_idx" ON "message_charges"("whatsapp_account_id", "charged_at");

-- CreateIndex
CREATE INDEX "billing_actuals_business_id_period_start_idx" ON "billing_actuals"("business_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "billing_actuals_whatsapp_account_id_period_start_category_ma_key" ON "billing_actuals"("whatsapp_account_id", "period_start", "category", "market", "pricing_type");

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_whatsapp_account_id_fkey" FOREIGN KEY ("whatsapp_account_id") REFERENCES "whatsapp_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_campaign_recipient_id_fkey" FOREIGN KEY ("campaign_recipient_id") REFERENCES "campaign_recipients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_charges" ADD CONSTRAINT "message_charges_rate_card_id_fkey" FOREIGN KEY ("rate_card_id") REFERENCES "rate_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_actuals" ADD CONSTRAINT "billing_actuals_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_actuals" ADD CONSTRAINT "billing_actuals_whatsapp_account_id_fkey" FOREIGN KEY ("whatsapp_account_id") REFERENCES "whatsapp_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Meta's India rate card in INR, effective 1 October 2026 (Meta "Pricing on the WhatsApp Business
-- Platform", updated for Oct 1, 2026: marketing ₹0.8631, utility and authentication ₹0.1150 per
-- delivered message; list rates before volume tiers). Add a new row when Meta changes prices.
INSERT INTO "rate_cards" ("id", "version", "market", "currency", "effective_from", "marketing_rate", "utility_rate", "authentication_rate", "source")
VALUES (gen_random_uuid(), 'meta-IN-INR-2026-10-01', 'IN', 'INR', '2026-10-01T00:00:00Z', 0.8631, 0.1150, 0.1150,
        'https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing');

-- Backfill a charge for every campaign message sent before this migration. The market is read
-- from the number's +91 prefix (the send path uses the full phone-number parser).
INSERT INTO "message_charges" ("id", "business_id", "whatsapp_account_id", "campaign_id", "message_id",
  "campaign_recipient_id", "category", "market", "rate_card_id", "currency", "rate", "status",
  "estimated_cost", "sent_at", "charged_at", "updated_at")
SELECT gen_random_uuid(), m.business_id, m.whatsapp_account_id, r.campaign_id, m.id, r.id, x.category,
  x.market, rc.id, 'INR', x.rate,
  x.status::"charge_status",
  CASE WHEN x.status = 'charged' THEN COALESCE(x.rate, 0) ELSE 0 END,
  m.submitted_at,
  CASE WHEN x.status IN ('charged', 'simulated') THEN COALESCE(m.delivered_at, m.read_at) END,
  CURRENT_TIMESTAMP
FROM "messages" m
JOIN "campaign_recipients" r ON r.id = m.campaign_recipient_id
JOIN "campaigns" c ON c.id = r.campaign_id
JOIN "message_templates" t ON t.id = c.template_id
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN m.pricing_category IN ('marketing', 'utility', 'authentication')
      THEN m.pricing_category::"template_category" ELSE t.category END AS category,
    CASE WHEN r.phone_e164 LIKE '+91%' THEN 'IN' END AS market,
    CASE
      WHEN m.is_simulated THEN 'simulated'
      WHEN m.status IN ('delivered', 'read') THEN 'charged'
      WHEN m.status = 'failed' THEN 'not_charged'
      ELSE 'pending'
    END AS status,
    NULL::numeric AS rate
) x0
LEFT JOIN LATERAL (
  SELECT * FROM "rate_cards" rc
  WHERE rc.market = x0.market AND rc.currency = 'INR' AND rc.effective_from <= m.submitted_at
  ORDER BY rc.effective_from DESC LIMIT 1
) rc ON true
CROSS JOIN LATERAL (
  SELECT x0.category, x0.market, x0.status,
    CASE x0.category
      WHEN 'marketing' THEN rc.marketing_rate
      WHEN 'utility' THEN rc.utility_rate
      ELSE rc.authentication_rate
    END AS rate
) x;
