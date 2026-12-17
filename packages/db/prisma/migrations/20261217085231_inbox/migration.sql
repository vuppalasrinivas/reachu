-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "whatsapp_account_id" UUID NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "profile_name" TEXT,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL,
    "last_message_preview" TEXT NOT NULL,
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "last_read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_messages" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "provider_message_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "conversations_business_id_last_message_at_idx" ON "conversations"("business_id", "last_message_at" DESC);

-- CreateIndex
CREATE INDEX "conversations_business_id_phone_e164_idx" ON "conversations"("business_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_whatsapp_account_id_phone_e164_key" ON "conversations"("whatsapp_account_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_messages_provider_message_id_key" ON "inbound_messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "inbound_messages_conversation_id_sent_at_idx" ON "inbound_messages"("conversation_id", "sent_at");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_whatsapp_account_id_fkey" FOREIGN KEY ("whatsapp_account_id") REFERENCES "whatsapp_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: customer messages still in webhook_events (the last 30 days) start the inbox.
-- Previews match @wa/shared inboxPreview: the text's first 200 characters, or "[kind]".
-- Ids are UUIDv7 like every other row (the API refuses other versions): the current time in
-- milliseconds over the first 48 bits of a random UUID, with the version nibble set to 7.
CREATE FUNCTION pg_temp.inbox_uuid7() RETURNS uuid LANGUAGE sql VOLATILE AS $$ SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid $$;

CREATE TEMP TABLE inbox_backfill AS
SELECT w.business_id,
       w.whatsapp_account_id,
       '+' || (w.payload->>'from') AS phone_e164,
       w.payload->>'messageId' AS provider_message_id,
       coalesce(w.payload->>'kind', 'unknown') AS kind,
       w.payload->>'text' AS text,
       nullif(left(trim(w.payload->>'profileName'), 100), '') AS profile_name,
       to_timestamp((w.payload->>'timestamp')::bigint) AS sent_at
FROM webhook_events w
WHERE w.event_type = 'message'
  AND w.payload->>'messageId' IS NOT NULL
  AND w.payload->>'from' ~ '^[0-9]+$';

INSERT INTO "conversations" ("id", "business_id", "whatsapp_account_id", "phone_e164", "profile_name",
                             "last_message_at", "last_message_preview", "unread_count", "updated_at")
SELECT pg_temp.inbox_uuid7(), business_id, whatsapp_account_id, phone_e164,
       (array_agg(profile_name ORDER BY sent_at DESC) FILTER (WHERE profile_name IS NOT NULL))[1],
       max(sent_at),
       (array_agg(coalesce(left(text, 200), '[' || kind || ']') ORDER BY sent_at DESC))[1],
       count(*), now()
FROM inbox_backfill
GROUP BY business_id, whatsapp_account_id, phone_e164
ON CONFLICT ("whatsapp_account_id", "phone_e164") DO NOTHING;

INSERT INTO "inbound_messages" ("id", "business_id", "conversation_id", "provider_message_id", "kind", "text", "sent_at")
SELECT DISTINCT ON (b.provider_message_id)
       pg_temp.inbox_uuid7(), b.business_id, c.id, b.provider_message_id, b.kind, b.text, b.sent_at
FROM inbox_backfill b
JOIN "conversations" c ON c.whatsapp_account_id = b.whatsapp_account_id AND c.phone_e164 = b.phone_e164
ORDER BY b.provider_message_id
ON CONFLICT ("provider_message_id") DO NOTHING;

DROP TABLE inbox_backfill;
DROP FUNCTION pg_temp.inbox_uuid7();
