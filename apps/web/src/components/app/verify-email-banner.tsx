'use client';

import { MailWarning } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ApiError, apiFetch } from '@/lib/api';
import { useSession } from './session-provider';

/** Shown until the signed-in user confirms their email; sending campaigns needs it. */
export function VerifyEmailBanner() {
  const { session } = useSession();
  const [sending, setSending] = useState(false);
  if (session.user.emailVerified) return null;

  const resend = async () => {
    setSending(true);
    try {
      await apiFetch('/auth/resend-verification', { method: 'POST' });
      toast.success(`Verification email sent to ${session.user.email}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not send the email. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="status"
      className="mb-6 flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <MailWarning className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        Verify your email to send campaigns. We sent a link to{' '}
        <span className="font-medium">{session.user.email}</span>.
      </p>
      <Button size="sm" variant="outline" loading={sending} onClick={() => void resend()}>
        Resend email
      </Button>
    </div>
  );
}
