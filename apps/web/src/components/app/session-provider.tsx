'use client';

import type { AuthSessionDto } from '@wa/shared';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api';

interface SessionContextValue {
  session: AuthSessionDto;
  setSession: (s: AuthSessionDto) => void;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

export function SessionProvider({
  children,
  fallback,
}: {
  children: React.ReactNode;
  fallback: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<AuthSessionDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<AuthSessionDto>('/auth/me')
      .then((s) => !cancelled && setSession(s))
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(pathname)}`);
        } else {
          router.replace('/login');
        }
      });
    return () => {
      cancelled = true;
    };
    // Load once per mount; navigation inside the shell keeps the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const logout = useCallback(async () => {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
    router.refresh();
  }, [router]);

  if (!session) return <>{fallback}</>;
  return (
    <SessionContext.Provider value={{ session, setSession, logout }}>
      {children}
    </SessionContext.Provider>
  );
}
