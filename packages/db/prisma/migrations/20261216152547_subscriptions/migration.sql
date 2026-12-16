-- CreateEnum
CREATE TYPE "paid_plan" AS ENUM ('growth', 'business');

-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('initialized', 'bank_approval_pending', 'active', 'on_hold', 'paused', 'customer_paused', 'cancelled', 'customer_cancelled', 'completed', 'expired', 'link_expired', 'card_expired');

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "plan" "paid_plan" NOT NULL,
    "status" "subscription_status" NOT NULL,
    "gateway_subscription_id" TEXT NOT NULL,
    "current_period_end" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_business_id_key" ON "subscriptions"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_gateway_subscription_id_key" ON "subscriptions"("gateway_subscription_id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

