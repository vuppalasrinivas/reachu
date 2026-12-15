'use client';

import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_CATEGORY_LABELS,
  type BillingOverviewDto,
  type TemplateCategory,
} from '@wa/shared';
import { useState } from 'react';
import { formatMoney, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

type Month = BillingOverviewDto['monthly'][number];

/**
 * Estimated spend per month, stacked by category. Categorical slots 1–3 in fixed order, the same
 * validated palette as the delivery chart (orange and aqua are under 3:1 on white, so the legend,
 * tooltip and table view carry identity and values too).
 */
export const CATEGORY_COLORS: Record<TemplateCategory, string> = {
  marketing: '#257de0',
  utility: '#f47230',
  authentication: '#00b894',
};

const monthFmt = new Intl.DateTimeFormat('en-IN', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export const formatMonth = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));
const shortFmt = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });

/** Round the axis top up to 1, 2 or 5 × a power of ten. */
function niceMax(v: number): number {
  if (v <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

const PLOT_H = 192;

export function MonthlySpendChart({ monthly, currency }: { monthly: Month[]; currency: string }) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(Math.max(...monthly.map((m) => m.estimated), 0));
  const ticks = [0, top / 2, top];
  const a = active !== null ? monthly[active] : undefined;
  const money = (n: number) => formatMoney(n, currency);

  return (
    <figure className="m-0">
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {TEMPLATE_CATEGORIES.map((c) => (
          <li key={c} className="flex items-center gap-1.5">
            <span
              className="size-2.5 rounded-[2px]"
              style={{ background: CATEGORY_COLORS[c] }}
              aria-hidden
            />
            {TEMPLATE_CATEGORY_LABELS[c]}
          </li>
        ))}
      </ul>

      <div className="relative flex gap-2" onPointerLeave={() => setActive(null)}>
        <div
          className="relative w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground"
          style={{ height: PLOT_H }}
          aria-hidden
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: PLOT_H - (t / top) * PLOT_H }}
            >
              {money(t).replace(/\.00$/, '')}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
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
            {monthly.map((m, i) => {
              const visible = TEMPLATE_CATEGORIES.filter((c) => m.byCategory[c] > 0);
              return (
                <button
                  key={m.month}
                  type="button"
                  className="flex h-full min-w-0 flex-1 items-end justify-center px-1 outline-none focus-visible:bg-muted"
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${formatMonth(m.month)}: estimated ${money(m.estimated)} for ${formatNumber(m.chargedMessages)} messages${m.metaReported !== null ? `, Meta reported ${money(m.metaReported)}` : ''}`}
                >
                  <div
                    className={cn(
                      'flex w-full max-w-12 flex-col-reverse gap-[2px] transition-opacity',
                      active !== null && active !== i && 'opacity-60',
                    )}
                  >
                    {visible.map((c, j) => (
                      <div
                        key={c}
                        style={{
                          height: Math.max(1, (m.byCategory[c] / top) * PLOT_H - 2),
                          background: CATEGORY_COLORS[c],
                        }}
                        className={cn(j === visible.length - 1 && 'rounded-t-[4px]')}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-1 flex text-[11px] text-muted-foreground" aria-hidden>
            {monthly.map((m) => (
              <span key={m.month} className="min-w-0 flex-1 truncate text-center">
                <span className="hidden sm:inline">{formatMonth(m.month)}</span>
                <span className="sm:hidden">
                  {shortFmt.format(new Date(`${m.month}-01T00:00:00Z`))}
                </span>
              </span>
            ))}
          </div>

          {a && active !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10 w-52 rounded-md border bg-background p-2 text-xs shadow-md"
              style={
                active < monthly.length / 2
                  ? { left: `calc(${((active + 1) / monthly.length) * 100}% + 4px)` }
                  : { right: `calc(${((monthly.length - active) / monthly.length) * 100}% + 4px)` }
              }
            >
              <p className="mb-1 font-medium">{formatMonth(a.month)}</p>
              {TEMPLATE_CATEGORIES.map((c) => (
                <p key={c} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span
                      className="h-0.5 w-3"
                      style={{ background: CATEGORY_COLORS[c] }}
                      aria-hidden
                    />
                    {TEMPLATE_CATEGORY_LABELS[c]}
                  </span>
                  <strong className="tabular-nums">{money(a.byCategory[c])}</strong>
                </p>
              ))}
              <p className="mt-1 flex justify-between border-t pt-1">
                <span className="text-muted-foreground">Estimated total</span>
                <strong className="tabular-nums">{money(a.estimated)}</strong>
              </p>
              <p className="flex justify-between">
                <span className="text-muted-foreground">Meta-reported</span>
                <strong className="tabular-nums">
                  {a.metaReported === null ? '—' : money(a.metaReported)}
                </strong>
              </p>
            </div>
          )}
        </div>
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
        <table className="mt-2 w-full text-left text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Month</th>
              {TEMPLATE_CATEGORIES.map((c) => (
                <th key={c} className="py-1 text-right font-medium">
                  {TEMPLATE_CATEGORY_LABELS[c]}
                </th>
              ))}
              <th className="py-1 text-right font-medium">Messages</th>
              <th className="py-1 text-right font-medium">Estimated</th>
              <th className="py-1 text-right font-medium">Meta-reported</th>
            </tr>
          </thead>
          <tbody>
            {monthly.map((m) => (
              <tr key={m.month} className="border-t">
                <td className="py-1">{formatMonth(m.month)}</td>
                {TEMPLATE_CATEGORIES.map((c) => (
                  <td key={c} className="py-1 text-right">
                    {money(m.byCategory[c])}
                  </td>
                ))}
                <td className="py-1 text-right">{formatNumber(m.chargedMessages)}</td>
                <td className="py-1 text-right">{money(m.estimated)}</td>
                <td className="py-1 text-right">
                  {m.metaReported === null ? '—' : money(m.metaReported)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
