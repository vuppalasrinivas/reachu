-- CreateEnum
CREATE TYPE "wa_account_status" AS ENUM ('connected', 'token_expired', 'error', 'disconnected');

-- CreateEnum
CREATE TYPE "template_category" AS ENUM ('marketing', 'utility', 'authentication');

-- CreateEnum
CREATE TYPE "template_status" AS ENUM ('approved', 'pending', 'rejected', 'paused', 'disabled', 'deleted');

-- CreateTable
CREATE TABLE "whatsapp_accounts" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "waba_id" TEXT NOT NULL,
    "phone_number_id" TEXT NOT NULL,
    "display_phone_number" TEXT NOT NULL,
    "verified_name" TEXT,
    "access_token_encrypted" TEXT,
    "token_expires_at" TIMESTAMPTZ(6),
    "status" "wa_account_status" NOT NULL DEFAULT 'connected',
    "quality_rating" TEXT,
    "messaging_limit_tier" TEXT,
    "is_simulated" BOOLEAN NOT NULL DEFAULT false,
    "last_error" TEXT,
    "connected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnected_at" TIMESTAMPTZ(6),
    "last_verified_at" TIMESTAMPTZ(6),
    "templates_synced_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_templates" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "whatsapp_account_id" UUID NOT NULL,
    "provider_template_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" "template_category" NOT NULL,
    "status" "template_status" NOT NULL,
    "provider_status" TEXT NOT NULL,
    "components" JSONB NOT NULL,
    "parameter_format" TEXT NOT NULL DEFAULT 'positional',
    "variables" TEXT[],
    "header_format" TEXT,
    "rejected_reason" TEXT,
    "last_synced_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_accounts_phone_number_id_key" ON "whatsapp_accounts"("phone_number_id");

-- CreateIndex
CREATE INDEX "whatsapp_accounts_business_id_idx" ON "whatsapp_accounts"("business_id");

-- CreateIndex
CREATE INDEX "message_templates_business_id_status_idx" ON "message_templates"("business_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "message_templates_whatsapp_account_id_name_language_key" ON "message_templates"("whatsapp_account_id", "name", "language");

-- AddForeignKey
ALTER TABLE "whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_whatsapp_account_id_fkey" FOREIGN KEY ("whatsapp_account_id") REFERENCES "whatsapp_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
