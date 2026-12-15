'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema } from '@wa/shared';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

export function ChangePasswordForm() {
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  return (
    <Card>
      <form
        noValidate
        onSubmit={handleSubmit(async (v) => {
          try {
            await apiFetch('/users/me/password', { method: 'POST', body: v });
            reset();
            toast.success('Password changed. Other devices have been signed out.');
          } catch (err) {
            handleFormError(err, setError);
          }
        })}
      >
        <CardHeader>
          <CardTitle>Change password</CardTitle>
          <CardDescription>
            You&apos;ll stay signed in here; other devices will be signed out.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="currentPassword"
            label="Current password"
            error={errors.currentPassword?.message}
          >
            {(a) => (
              <Input
                type="password"
                autoComplete="current-password"
                {...a}
                {...register('currentPassword')}
              />
            )}
          </FormField>
          <FormField
            id="newPassword"
            label="New password"
            error={errors.newPassword?.message}
            hint="At least 8 characters, with a letter and a number"
          >
            {(a) => (
              <Input
                type="password"
                autoComplete="new-password"
                {...a}
                {...register('newPassword')}
              />
            )}
          </FormField>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" loading={isSubmitting}>
            Change password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
