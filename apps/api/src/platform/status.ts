import {
  awsBillingPeriod,
  type BucketUsageDto,
  type FreeTierUsageDto,
  type PlatformStatusDto,
  type StatusSection,
} from '@wa/shared';

/**
 * Turns the file written by infrastructure/aws-ec2/collect-status.py (raw AWS CLI output per
 * part) into the page's shape. Anything missing or malformed becomes that part's error, never
 * an exception: the page must open even when the collector is half-configured.
 */
type Raw = Record<string, unknown>;
type RawSection = { ok?: boolean; raw?: unknown; error?: unknown } | undefined;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const isoOrNull = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function read<T>(section: RawSection, parse: (raw: Raw) => T): StatusSection<T> {
  if (!section || typeof section !== 'object') return { ok: false, error: 'Not collected' };
  if (!section.ok) return { ok: false, error: str(section.error) ?? 'Failed' };
  try {
    return { ok: true, data: parse((section.raw ?? {}) as Raw) };
  } catch (err) {
    return { ok: false, error: `Unexpected data: ${(err as Error).message}` };
  }
}

/** The newest CloudWatch datapoint's statistic. */
function latest(stats: unknown, stat: string): { value: number; at: string } | null {
  const points = ((stats as Raw)?.Datapoints as Raw[] | undefined) ?? [];
  let best: { value: number; at: string } | null = null;
  for (const p of points) {
    const at = isoOrNull(p.Timestamp);
    const value = num(p[stat]);
    if (at && value !== null && (!best || at > best.at)) best = { value, at };
  }
  return best;
}

export function toPlatformStatus(file: unknown, now: Date): PlatformStatusDto {
  const f = (file && typeof file === 'object' ? file : {}) as Record<string, RawSection>;
  return {
    collectedAt: isoOrNull(f.collectedAt),
    plan: read(f.plan, (r) => {
      const credits = r.accountPlanRemainingCredits as Raw | undefined;
      const amount = num(credits?.amount);
      return {
        type: str(r.accountPlanType) ?? 'UNKNOWN',
        status: str(r.accountPlanStatus) ?? 'UNKNOWN',
        remainingCredits:
          amount === null ? null : { amount, currency: str(credits?.unit) ?? 'USD' },
        expiresAt: isoOrNull(r.accountPlanExpirationDate),
      };
    }),
    charges: read(f.charges, (r) => {
      const point = latest(r, 'Maximum');
      return point ? { amount: point.value, currency: 'USD', asOf: point.at } : null;
    }),
    freeTier: read(f.freeTier, (r) =>
      ((r.freeTierUsages as Raw[] | undefined) ?? []).map((u): FreeTierUsageDto => ({
        service: str(u.service) ?? '',
        description: str(u.description) ?? str(u.usageType) ?? '',
        used: num(u.actualUsageAmount) ?? 0,
        forecast: num(u.forecastedUsageAmount) ?? 0,
        limit: num(u.limit) ?? 0,
        unit: str(u.unit) ?? '',
      })),
    ),
    s3: read(f.s3, (r) =>
      (Array.isArray(r) ? (r as Raw[]) : []).map((b): BucketUsageDto => {
        const size = latest(b.size, 'Average');
        const objects = latest(b.objects, 'Average');
        return {
          bucket: str(b.bucket) ?? '',
          sizeBytes: size?.value ?? null,
          objects: objects ? Math.round(objects.value) : null,
          asOf: size?.at ?? objects?.at ?? null,
        };
      }),
    ),
    disk: read(f.disk, (r) => {
      const [total, used, free] = [num(r.total), num(r.used), num(r.free)];
      if (total === null || used === null || free === null) throw new Error('disk sizes');
      return { totalBytes: total, usedBytes: used, freeBytes: free };
    }),
    memory: read(f.memory, (r) => {
      const [total, available] = [num(r.total), num(r.available)];
      if (total === null || available === null) throw new Error('memory sizes');
      return { totalBytes: total, availableBytes: available };
    }),
    billingPeriod: awsBillingPeriod(now),
  };
}
