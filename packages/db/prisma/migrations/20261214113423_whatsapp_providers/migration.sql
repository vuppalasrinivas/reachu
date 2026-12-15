-- CreateEnum
CREATE TYPE "wa_provider" AS ENUM ('meta', 'mock', 'wati');

-- AlterTable
ALTER TABLE "whatsapp_accounts" ADD COLUMN     "api_base_url" TEXT,
ADD COLUMN     "provider" "wa_provider" NOT NULL DEFAULT 'meta';

-- Accounts created before providers were recorded: simulated ones came from the mock provider.
UPDATE "whatsapp_accounts" SET "provider" = 'mock' WHERE "is_simulated" = true;
