-- AlterTable
ALTER TABLE "whatsapp_accounts" ADD COLUMN     "own_app_id" TEXT,
ADD COLUMN     "own_app_secret_encrypted" TEXT,
ADD COLUMN     "webhook_verify_token" TEXT;
