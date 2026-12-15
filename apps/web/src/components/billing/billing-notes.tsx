import type { ActualsSourceDto } from '@wa/shared';
import { Info } from 'lucide-react';
import { formatDateTime } from '@/lib/format';

/** Shown wherever money appears: these are estimates, and only Meta's invoice is a bill. */
export function EstimateNotice({ children }: { children?: React.ReactNode }) {
  return (
    <p className="mb-6 flex max-w-3xl gap-2 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <strong>Estimates, not an invoice.</strong> Costs are calculated from Meta’s published rates
        for each message delivered. Your invoice from Meta is the only bill and may differ.
        {children}
      </span>
    </p>
  );
}

/** Whether Meta's own figures are available for a number, and how fresh they are. */
export function ActualsStatus({ source }: { source: ActualsSourceDto }) {
  if (!source.supported || (source.error && !source.syncedAt)) {
    return <span className="text-muted-foreground">{source.error ?? 'Not available.'}</span>;
  }
  if (!source.syncedAt) {
    return <span className="text-muted-foreground">Not fetched from Meta yet.</span>;
  }
  return (
    <span className="text-muted-foreground">
      Fetched from Meta {formatDateTime(source.syncedAt)}.{source.error && ` ${source.error}`}
    </span>
  );
}

/** "Meta-reported" amounts: Meta's pricing analytics, approximate and not an invoice. */
export const META_REPORTED_HINT =
  'From Meta’s pricing analytics for your number. Meta says these figures are approximate.';
