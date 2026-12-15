-- Templates created in the app and sent to Meta for review.
ALTER TABLE "message_templates" ADD COLUMN "submitted_at" TIMESTAMPTZ(6);
