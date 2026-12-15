import { AppShell } from '@/components/app/app-shell';
import { QueryProvider } from '@/components/app/query-provider';
import { SessionProvider } from '@/components/app/session-provider';
import { Skeleton } from '@/components/ui/skeleton';

function ShellSkeleton() {
  return (
    <div className="flex min-h-dvh" aria-busy="true" aria-label="Loading">
      <div className="hidden w-60 border-r bg-sidebar p-4 lg:block">
        <Skeleton className="h-7 w-36" />
        <div className="mt-6 grid gap-2">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-7 w-full" />
          ))}
        </div>
      </div>
      <div className="flex-1 p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-6 h-40 w-full" />
      </div>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <SessionProvider fallback={<ShellSkeleton />}>
        <AppShell>{children}</AppShell>
      </SessionProvider>
    </QueryProvider>
  );
}
