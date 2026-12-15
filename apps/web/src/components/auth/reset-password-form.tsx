'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { passwordSchema } from '@wa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

const formSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], error: 'Passwords do not match' });

export function ResetPasswordForm({ token }: { token: string | null }) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(formSchema), defaultValues: { password: '', confirm: '' } });

  if (!token) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        This reset link is incomplete.{' '}
        <Link href="/forgot-password" className="text-primary hover:underline">
          Request a new one
        </Link>
        .
      </p>
    );
  }

  const onSubmit = handleSubmit(async ({ password }) => {
    try {
      await apiFetch('/auth/reset-password', { method: 'POST', body: { token, password } });
      toast.success('Password updated. Please log in with your new password.');
      router.replace('/login');
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <FormField
        id="password"
        label="New password"
        error={errors.password?.message}
        hint="At least 8 characters, with a letter and a number"
      >
        {(a11y) => (
          <Input type="password" autoComplete="new-password" {...a11y} {...register('password')} />
        )}
      </FormField>
      <FormField id="confirm" label="Confirm new password" error={errors.confirm?.message}>
        {(a11y) => (
          <Input type="password" autoComplete="new-password" {...a11y} {...register('confirm')} />
        )}
      </FormField>
      <Button type="submit" loading={isSubmitting} className="w-full">
        Set new password
      </Button>
    </form>
  );
}
