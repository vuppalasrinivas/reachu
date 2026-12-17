'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_CATEGORY_LABELS,
  registerSchema,
  type AuthSessionDto,
} from '@wa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

export function RegisterForm() {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: '',
      email: '',
      password: '',
      businessName: '',
      businessCategory: '' as never,
      phone: '',
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const session = await apiFetch<AuthSessionDto>('/auth/register', {
        method: 'POST',
        body: values,
      });
      toast.success(`Welcome, ${session.user.fullName.split(' ')[0]}! Your business is set up.`);
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <FormField id="fullName" label="Your name" error={errors.fullName?.message}>
        {(a11y) => <Input autoComplete="name" {...a11y} {...register('fullName')} />}
      </FormField>
      <FormField id="businessName" label="Business name" error={errors.businessName?.message}>
        {(a11y) => <Input autoComplete="organization" {...a11y} {...register('businessName')} />}
      </FormField>
      <FormField
        id="businessCategory"
        label="Business type"
        error={errors.businessCategory?.message}
      >
        {(a11y) => (
          <NativeSelect {...a11y} {...register('businessCategory')}>
            <option value="" disabled>
              Select…
            </option>
            {BUSINESS_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {BUSINESS_CATEGORY_LABELS[c]}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <FormField id="email" label="Email" error={errors.email?.message}>
        {(a11y) => <Input type="email" autoComplete="email" {...a11y} {...register('email')} />}
      </FormField>
      <FormField
        id="phone"
        label="Mobile number (optional)"
        error={errors.phone?.message}
        hint="e.g. +91 98765 43210"
      >
        {(a11y) => <Input type="tel" autoComplete="tel" {...a11y} {...register('phone')} />}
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
      <Button type="submit" loading={isSubmitting} className="w-full">
        Create account
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        By creating an account, you agree to our{' '}
        <Link href="/terms" target="_blank" className="underline hover:text-foreground">
          Terms of Service
        </Link>{' '}
        and{' '}
        <Link href="/privacy" target="_blank" className="underline hover:text-foreground">
          Privacy Policy
        </Link>
        .
      </p>
    </form>
  );
}
