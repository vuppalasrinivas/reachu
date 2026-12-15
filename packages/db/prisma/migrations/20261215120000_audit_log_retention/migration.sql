-- CreateIndex: lets the daily retention prune find old rows without scanning the table.
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");
