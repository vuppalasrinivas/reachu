'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError, apiFetch } from '@/lib/api';

type State = { kind: 'verifying' } | { kind: 'done' } | { kind: 'failed'; message: string };

/** Confirms the emailed link as soon as the page opens. */
export function VerifyEmail({ token }: { token: string | null }) {
  const [state, setState] = useState<State>(
    token
      ? { kind: 'verifying' }
      : { kind: 'failed', message: 'This verification link is incomplete.' },
  );
  const sent = useRef(false);

  useEffect(() => {
    // The link is single-use: never post it twice (React strict mode runs effects twice in dev).
    if (!token || sent.current) return;
    sent.current = true;
    apiFetch('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setState({ kind: 'done' }))
      .catch((err: unknown) =>
        setState({
          kind: 'failed',
          message:
            err instanceof ApiError ? err.message : 'Something went wrong. Please try again.',
        }),
      );
  }, [token]);

  if (state.kind === 'verifying') {
    return (
      <p role="status" className="text-center text-sm text-muted-foreground">
        Verifying your email…
      </p>
    );
  }
  if (state.kind === 'done') {
    return (
      <div className="grid gap-4 text-center">
        <p role="status" className="text-sm">
          Your email is verified. You can now send campaigns.
        </p>
        <Button asChild className="w-full">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </div>
    );
  }
  return (
    <p role="alert" className="text-center text-sm text-muted-foreground">
      {state.message} Sign in and use <span className="font-medium">Resend email</span> on the
      banner to get a new link.{' '}
      <Link href="/dashboard" className="text-primary hover:underline">
        Go to the app
      </Link>
    </p>
  );
}
