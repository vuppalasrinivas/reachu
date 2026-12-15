'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { updateProfileSchema, type UserDto } from '@wa/shared';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useSession } from '@/components/app/session-provider';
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

export function ProfileForm() {
  const { session, setSession } = useSession();
  const toForm = (u: UserDto) => ({ fullName: u.fullName, phone: u.phone ?? '' });
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm({ resolver: zodResolver(updateProfileSchema), defaultValues: toForm(session.user) });

  return (
    <Card>
      <form
        noValidate
        onSubmit={handleSubmit(async (v) => {
          try {
            const user = await apiFetch<UserDto>('/users/me', { method: 'PATCH', body: v });
            setSession({ ...session, user });
            reset(toForm(user));
            toast.success('Profile saved');
          } catch (err) {
            handleFormError(err, setError);
          }
        })}
      >
        <CardHeader>
          <CardTitle>Your profile</CardTitle>
          <CardDescription>Signed in as {session.user.email}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField id="fullName" label="Full name" error={errors.fullName?.message}>
            {(a) => <Input autoComplete="name" {...a} {...register('fullName')} />}
          </FormField>
          <FormField id="profilePhone" label="Mobile number" error={errors.phone?.message}>
            {(a) => <Input type="tel" autoComplete="tel" {...a} {...register('phone')} />}
          </FormField>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={!isDirty} loading={isSubmitting}>
            Save profile
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
