'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { passwordSchema, type AuthSessionDto, type InvitePreviewDto } from '@wa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

const formSchema = z
  .object({
    fullName: z.string().trim().min(2, { error: 'Enter your full name' }).max(100),
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], error: 'Passwords do not match' });

export function AcceptInvite({ token }: { token: string | null }) {
  const [invite, setInvite] = useState<InvitePreviewDto | null>(null);
  const [error, setError] = useState<string | null>(
    token ? null : 'This invitation link is incomplete. Open the link from your email again.',
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    apiFetch<InvitePreviewDto>('/team/invites/preview', { method: 'POST', body: { token } })
      .then((i) => !cancelled && setInvite(i))
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.status === 400
            ? err.message
            : 'Could not open this invitation. Try again in a moment.',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (error) {
    return (
      <p role="alert" className="text-center text-sm text-muted-foreground">
        {error} Already have a login?{' '}
        <Link href="/login" className="text-primary hover:underline">
          Log in
        </Link>
        .
      </p>
    );
  }
  if (!invite || !token) {
    return (
      <div className="grid gap-3" aria-busy="true">
        <Skeleton className="h-5" />
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    );
  }
  return <AcceptForm token={token} invite={invite} />;
}

function AcceptForm({ token, invite }: { token: string; invite: InvitePreviewDto }) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: { fullName: '', password: '', confirm: '' },
  });

  const onSubmit = handleSubmit(async ({ fullName, password }) => {
    try {
      await apiFetch<AuthSessionDto>('/team/invites/accept', {
        method: 'POST',
        body: { token, fullName, password },
      });
      toast.success(`Welcome to ${invite.businessName}`);
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {invite.inviterName ?? 'Someone'} invited <strong>{invite.email}</strong> to join{' '}
        <strong>{invite.businessName}</strong> as{' '}
        {invite.role === 'admin' ? 'an admin' : 'a member'}. Set up your login to accept.
      </p>
      <FormField id="fullName" label="Your full name" error={errors.fullName?.message}>
        {(a11y) => <Input autoComplete="name" {...a11y} {...register('fullName')} />}
      </FormField>
      <FormField
        id="password"
        label="Password"
        error={errors.password?.message}
        hint="At least 8 characters, with a letter and a number"
      >
        {(a11y) => (
          <Input type="password" autoComplete="new-password" {...a11y} {...register('password')} />
        )}
      </FormField>
      <FormField id="confirm" label="Confirm password" error={errors.confirm?.message}>
        {(a11y) => (
          <Input type="password" autoComplete="new-password" {...a11y} {...register('confirm')} />
        )}
      </FormField>
      <Button type="submit" loading={isSubmitting} className="w-full">
        Join {invite.businessName}
      </Button>
    </form>
  );
}
