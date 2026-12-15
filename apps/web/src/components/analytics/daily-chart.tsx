'use client';

import type { AnalyticsOverviewDto } from '@wa/shared';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/format';

type Day = AnalyticsOverviewDto['daily'][number];

/**
 * Where each day's messages ended up. Categorical slots 1–3 in fixed order (validated: CVD and
 * normal-vision separation pass; orange and aqua are under 3:1 on white, so the legend and the
 * table view carry identity and values too). "Awaiting report" is neutral gray: not a result yet.
 */
export const SERIES = [
  { key: 'read', label: 'Read', color: '#257de0' },
  { key: 'deliveredOnly', label: 'Delivered, not read', color: '#f47230' },
  { key: 'undelivered', label: 'Not delivered', color: '#00b894' },
  { key: 'awaiting', label: 'Awaiting report', color: '#c2c2c2' },
] as const;
type SeriesKey = (typeof SERIES)[number]['key'];

export function splitDay(d: Day): Record<SeriesKey, number> {
  return {
    read: d.read,
    deliveredOnly: d.delivered - d.read,
    undelivered: d.undelivered,
    awaiting: Math.max(0, d.submitted - d.delivered - d.undelivered),
  };
}

/** Round the axis top up to 1, 2 or 5 × a power of ten. */
function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

const dayFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
export const formatDay = (date: string) => dayFmt.format(new Date(`${date}T00:00:00Z`));

const PLOT_H = 192;

export function DailyChart({ daily }: { daily: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(Math.max(...daily.map((d) => d.submitted), 0));
  const ticks = [0, top / 2, top];
  const labelled = new Set([0, Math.floor((daily.length - 1) / 2), daily.length - 1]);
  const a = active !== null ? daily[active] : undefined;

  return (
    <figure className="m-0">
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[2px]" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>

      <div className="relative flex gap-2" onPointerLeave={() => setActive(null)}>
        {/* Y axis ticks */}
        <div
          className="relative w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground"
          style={{ height: PLOT_H }}
          aria-hidden
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: PLOT_H - (t / top) * PLOT_H }}
            >
              {formatNumber(t)}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* Gridlines: hairline, recessive */}
          {ticks.map((t) => (
            <div
              key={t}
              aria-hidden
              className="absolute inset-x-0 h-px"
              style={{
                top: PLOT_H - (t / top) * PLOT_H,
                background: t === 0 ? '#c2c2c2' : '#e7e7e7',
              }}
            />
          ))}
          <div className="relative flex items-end" style={{ height: PLOT_H }}>
            {daily.map((d, i) => {
              const parts = splitDay(d);
              const visible = SERIES.filter((s) => parts[s.key] > 0);
              return (
                <button
                  key={d.date}
                  type="button"
                  className="group flex h-full min-w-0 flex-1 items-end justify-center px-px outline-none focus-visible:bg-muted"
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${formatDay(d.date)}: ${formatNumber(d.submitted)} sent, ${formatNumber(d.delivered)} delivered, ${formatNumber(d.read)} read, ${formatNumber(d.undelivered)} not delivered`}
                >
                  <div
                    className={cn(
                      'flex w-full max-w-6 flex-col-reverse gap-[2px] transition-opacity',
                      active !== null && active !== i && 'opacity-60',
                    )}
                  >
                    {visible.map((s, j) => (
                      <div
                        key={s.key}
                        style={{
                          height: Math.max(1, (parts[s.key] / top) * PLOT_H - 2),
                          background: s.color,
                        }}
                        className={cn(j === visible.length - 1 && 'rounded-t-[4px]')}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="relative mt-1 h-4 text-[11px] text-muted-foreground" aria-hidden>
            {daily.map((d, i) =>
              labelled.has(i) ? (
                <span
                  key={d.date}
                  className={cn(
                    'absolute whitespace-nowrap',
                    i === 0 ? 'left-0' : i === daily.length - 1 ? 'right-0' : '-translate-x-1/2',
                  )}
                  style={
                    i > 0 && i < daily.length - 1
                      ? { left: `${((i + 0.5) / daily.length) * 100}%` }
                      : undefined
                  }
                >
                  {formatDay(d.date)}
                </span>
              ) : null,
            )}
          </div>

          {a && active !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10 w-48 rounded-md border bg-background p-2 text-xs shadow-md"
              style={
                active < daily.length / 2
                  ? { left: `calc(${((active + 1) / daily.length) * 100}% + 4px)` }
                  : { right: `calc(${((daily.length - active) / daily.length) * 100}% + 4px)` }
              }
            >
              <p className="mb-1 font-medium">{formatDay(a.date)}</p>
              <p className="mb-1 flex justify-between">
                <span className="text-muted-foreground">Sent</span>
                <strong className="tabular-nums">{formatNumber(a.submitted)}</strong>
              </p>
              {SERIES.map((s) => (
                <p key={s.key} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="h-0.5 w-3" style={{ background: s.color }} aria-hidden />
                    {s.label}
                  </span>
                  <strong className="tabular-nums">{formatNumber(splitDay(a)[s.key])}</strong>
                </p>
              ))}
            </div>
          )}
        </div>
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
        <table className="mt-2 w-full text-left text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Day</th>
              <th className="py-1 text-right font-medium">Sent</th>
              <th className="py-1 text-right font-medium">Delivered</th>
              <th className="py-1 text-right font-medium">Read</th>
              <th className="py-1 text-right font-medium">Not delivered</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((d) => (
              <tr key={d.date} className="border-t">
                <td className="py-1">{formatDay(d.date)}</td>
                <td className="py-1 text-right">{formatNumber(d.submitted)}</td>
                <td className="py-1 text-right">{formatNumber(d.delivered)}</td>
                <td className="py-1 text-right">{formatNumber(d.read)}</td>
                <td className="py-1 text-right">{formatNumber(d.undelivered)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
