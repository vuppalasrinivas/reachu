-- DropIndex
DROP INDEX "messages_business_id_created_at_idx";

-- AlterTable
ALTER TABLE "campaign_recipients" ADD COLUMN     "replied_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "delivered_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "opted_out_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "read_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replied_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "undelivered_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "delivered_at" TIMESTAMPTZ(6),
ADD COLUMN     "failed_at" TIMESTAMPTZ(6),
ADD COLUMN     "pricing_category" TEXT,
ADD COLUMN     "read_at" TIMESTAMPTZ(6),
ADD COLUMN     "sent_at" TIMESTAMPTZ(6),
ADD COLUMN     "status_rank" SMALLINT NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "whatsapp_account_id" UUID NOT NULL,
    "provider" "wa_provider" NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "error" TEXT,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_dedupe_key_key" ON "webhook_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "webhook_events_processed_at_received_at_idx" ON "webhook_events"("processed_at", "received_at");

-- CreateIndex
CREATE INDEX "messages_business_id_submitted_at_idx" ON "messages"("business_id", "submitted_at");

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_whatsapp_account_id_fkey" FOREIGN KEY ("whatsapp_account_id") REFERENCES "whatsapp_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
