'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type AuthSessionDto } from '@wa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

/** Only allow same-site relative redirects after login. */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await apiFetch<AuthSessionDto>('/auth/login', { method: 'POST', body: values });
      router.replace(safeNext(params.get('next')));
      router.refresh();
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <FormField id="email" label="Email" error={errors.email?.message}>
        {(a11y) => <Input type="email" autoComplete="email" {...a11y} {...register('email')} />}
      </FormField>
      <FormField id="password" label="Password" error={errors.password?.message}>
        {(a11y) => (
          <Input
            type="password"
            autoComplete="current-password"
            {...a11y}
            {...register('password')}
          />
        )}
      </FormField>
      <div className="-mt-1 text-right">
        <Link href="/forgot-password" className="text-sm text-primary hover:underline">
          Forgot password?
        </Link>
      </div>
      <Button type="submit" loading={isSubmitting} className="w-full">
        Log in
      </Button>
    </form>
  );
}
