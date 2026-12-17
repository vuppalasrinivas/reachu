/**
 * The platform owner's view of the server and AWS account (/platform): credits, charges, free
 * tier usage, backups and disk. Collected hourly on the server; only emails listed in
 * PLATFORM_ADMIN_EMAILS can see it.
 */

/** A part of the status that may have failed on its own (e.g. a missing IAM permission). */
export type StatusSection<T> = { ok: true; data: T } | { ok: false; error: string };

export interface MoneyAmount {
  amount: number;
  currency: string;
}

export interface FreeTierUsageDto {
  service: string;
  description: string;
  used: number;
  forecast: number;
  limit: number;
  unit: string;
}

export interface BucketUsageDto {
  bucket: string;
  /** Null until S3 publishes its first daily figure (a day after the bucket's first object). */
  sizeBytes: number | null;
  objects: number | null;
  asOf: string | null;
}

export interface PlatformStatusDto {
  /** Null when the server has not written a status yet. */
  collectedAt: string | null;
  plan: StatusSection<{
    type: string;
    status: string;
    remainingCredits: MoneyAmount | null;
    expiresAt: string | null;
  }>;
  /** Month-to-date estimate; null when AWS has not published one (billing alerts off). */
  charges: StatusSection<(MoneyAmount & { asOf: string }) | null>;
  freeTier: StatusSection<FreeTierUsageDto[]>;
  s3: StatusSection<BucketUsageDto[]>;
  disk: StatusSection<{ totalBytes: number; usedBytes: number; freeBytes: number }>;
  memory: StatusSection<{ totalBytes: number; availableBytes: number }>;
  /** The calendar month AWS bills (UTC), and roughly when its invoice is issued. */
  billingPeriod: { start: string; end: string; nextInvoiceAround: string };
}

/** AWS bills calendar months in UTC and issues the invoice in the first days of the next. */
export function awsBillingPeriod(now: Date): PlatformStatusDto['billingPeriod'] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1)).toISOString(),
    end: new Date(Date.UTC(y, m + 1, 0)).toISOString(),
    nextInvoiceAround: new Date(Date.UTC(y, m + 1, 3)).toISOString(),
  };
}
