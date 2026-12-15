-- AlterTable
ALTER TABLE "campaign_recipients" ADD COLUMN     "last_reply_at" TIMESTAMPTZ(6),
ADD COLUMN     "last_reply_text" VARCHAR(1000);

-- CreateIndex
CREATE INDEX "campaign_recipients_last_reply_at_idx" ON "campaign_recipients"("last_reply_at");
