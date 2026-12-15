import { formatPhone } from '@wa/shared';

export { formatPhone };

const dateFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export const formatDate = (iso: string) => dateFmt.format(new Date(iso));
export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));
export const formatNumber = (n: number) => n.toLocaleString('en-IN');

export function contactName(c: { firstName: string | null; lastName: string | null }): string {
  return [c.firstName, c.lastName].filter(Boolean).join(' ');
}

/** 7846 paise → "₹78.46". */
export const formatRupees = (paise: number) =>
  (paise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

/** Share of a whole as "83%", or "—" when there is nothing to divide by. */
export const formatPercent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';

/** 2.5893 → "₹2.59". Amounts below ₹1 keep two decimals too ("₹0.12"). */
export const formatMoney = (amount: number, currency = 'INR') =>
  amount.toLocaleString('en-IN', { style: 'currency', currency });

/** A per-message rate with four decimals, as Meta publishes them: 0.8631 → "₹0.8631". */
export const formatRate = (rate: number, currency = 'INR') =>
  rate.toLocaleString('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  });

/** 1800 basis points → "18%". */
export const formatBps = (bps: number) => `${bps / 100}%`;
