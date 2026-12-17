-- AlterTable
ALTER TABLE "message_charges" ALTER COLUMN "campaign_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "conversation_id" UUID,
ADD COLUMN     "sent_by_user_id" UUID;

-- CreateIndex
CREATE INDEX "messages_conversation_id_submitted_at_idx" ON "messages"("conversation_id", "submitted_at");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sent_by_user_id_fkey" FOREIGN KEY ("sent_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
