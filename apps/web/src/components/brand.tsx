import { MessageSquareText } from 'lucide-react';
import { APP_NAME, cn } from '@/lib/utils';

export function Brand({ size = 'default' }: { size?: 'default' | 'lg' }) {
  const lg = size === 'lg';
  return (
    <span
      className={cn(
        'flex items-center gap-2 font-semibold tracking-tight',
        lg && 'gap-2.5 text-xl',
      )}
    >
      <span
        className={cn(
          'flex items-center justify-center bg-primary text-primary-foreground',
          lg ? 'size-9 rounded-xl shadow-sm' : 'size-7 rounded-md',
        )}
      >
        <MessageSquareText className={lg ? 'size-5' : 'size-4'} aria-hidden />
      </span>
      {APP_NAME}
    </span>
  );
}
