import {
  TEMPLATE_CATEGORY_LABELS,
  TEMPLATE_STATUS_LABELS,
  type TemplateCategory,
  type TemplateStatus,
} from '@wa/shared';
import { cn } from '@/lib/utils';

const styles: Record<TemplateStatus, string> = {
  approved: 'bg-accent text-accent-foreground',
  pending: 'bg-sky-100 text-sky-900',
  rejected: 'bg-red-100 text-red-800',
  paused: 'bg-amber-100 text-amber-900',
  disabled: 'bg-muted text-muted-foreground',
  deleted: 'bg-muted text-muted-foreground line-through',
};
const pill =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap';

export function TemplateStatusBadge({ status }: { status: TemplateStatus }) {
  return <span className={cn(pill, styles[status])}>{TEMPLATE_STATUS_LABELS[status]}</span>;
}

export function CategoryBadge({ category }: { category: TemplateCategory }) {
  return (
    <span className={cn(pill, 'border text-foreground')}>{TEMPLATE_CATEGORY_LABELS[category]}</span>
  );
}

/** Languages offered when creating a template (Meta language codes). */
export const LANGUAGES: Record<string, string> = {
  en: 'English',
  en_US: 'English (US)',
  en_GB: 'English (UK)',
  hi: 'Hindi',
  bn: 'Bengali',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  pa: 'Punjabi',
  ta: 'Tamil',
  te: 'Telugu',
  ur: 'Urdu',
};
export const languageLabel = (code: string) => LANGUAGES[code] ?? code;
