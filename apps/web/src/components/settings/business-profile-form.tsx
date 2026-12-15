'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_CATEGORY_LABELS,
  businessProfileSchema,
  type BusinessDto,
  type BusinessProfileFormValues,
} from '@wa/shared';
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
import { NativeSelect } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'UTC',
];

function toFormValues(b: BusinessDto): BusinessProfileFormValues {
  return {
    name: b.name,
    category: b.category,
    phone: b.phone ?? '',
    email: b.email ?? '',
    city: b.city ?? '',
    state: b.state ?? '',
    timezone: b.timezone,
    gstin: b.gstin ?? '',
  };
}

export function BusinessProfileForm() {
  const { session, setSession } = useSession();
  const canEdit = session.role === 'owner' || session.role === 'admin';
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
  } = useForm({
    resolver: zodResolver(businessProfileSchema),
    defaultValues: toFormValues(session.business),
  });

  const onSubmit = handleSubmit(async (values) => {
    // Send only what changed.
    const changed = Object.fromEntries(
      Object.entries(values).filter(([k]) => dirtyFields[k as keyof typeof dirtyFields]),
    );
    try {
      const business = await apiFetch<BusinessDto>('/businesses/current', {
        method: 'PATCH',
        body: changed,
      });
      setSession({ ...session, business });
      reset(toFormValues(business));
      toast.success('Business profile saved');
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  const tzOptions = TIMEZONES.includes(session.business.timezone)
    ? TIMEZONES
    : [session.business.timezone, ...TIMEZONES];

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardHeader>
          <CardTitle>Business profile</CardTitle>
          <CardDescription>
            {canEdit
              ? 'Shown to your team and used for scheduling.'
              : 'Only owners and admins can change these details.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
            <FormField id="name" label="Business name" error={errors.name?.message}>
              {(a) => <Input {...a} {...register('name')} />}
            </FormField>
            <FormField id="category" label="Business type" error={errors.category?.message}>
              {(a) => (
                <NativeSelect {...a} {...register('category')}>
                  {BUSINESS_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {BUSINESS_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField id="phone" label="Business phone" error={errors.phone?.message}>
              {(a) => <Input type="tel" {...a} {...register('phone')} />}
            </FormField>
            <FormField id="email" label="Business email" error={errors.email?.message}>
              {(a) => <Input type="email" {...a} {...register('email')} />}
            </FormField>
            <FormField id="city" label="City" error={errors.city?.message}>
              {(a) => <Input {...a} {...register('city')} />}
            </FormField>
            <FormField id="state" label="State" error={errors.state?.message}>
              {(a) => <Input {...a} {...register('state')} />}
            </FormField>
            <FormField
              id="timezone"
              label="Timezone"
              error={errors.timezone?.message}
              hint="Used when scheduling campaigns"
            >
              {(a) => (
                <NativeSelect {...a} {...register('timezone')}>
                  {tzOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField id="gstin" label="GSTIN (optional)" error={errors.gstin?.message}>
              {(a) => <Input className="uppercase" {...a} {...register('gstin')} />}
            </FormField>
          </fieldset>
        </CardContent>
        {canEdit && (
          <CardFooter className="justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!isDirty || isSubmitting}
              onClick={() => reset()}
            >
              Discard
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
              Save changes
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}
