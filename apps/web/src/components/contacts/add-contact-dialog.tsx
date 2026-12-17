'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContactDto, ContactGroupDto } from '@wa/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { AttributesEditor, fromAttributeRows } from './attributes-editor';
import { ConsentFields } from './consent-fields';
import { createContactFormSchema, type CreateContactForm } from './contact-schemas';

const defaults: CreateContactForm = {
  phone: '',
  firstName: '',
  lastName: '',
  email: '',
  attributes: [],
  consent: { status: 'unknown', categories: [] },
  groupIds: [],
};

/** `prefill` starts the form with a phone and name, e.g. from an inbox conversation. */
export function AddContactDialog({
  prefill,
  triggerLabel = 'Add contact',
}: {
  prefill?: { phone: string; firstName?: string };
  triggerLabel?: string;
} = {}) {
  const [open, setOpen] = useState(false);
  const initial: CreateContactForm = prefill
    ? { ...defaults, phone: prefill.phone, firstName: prefill.firstName ?? '' }
    : defaults;
  const qc = useQueryClient();
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
    enabled: open,
  });
  const form = useForm({ resolver: zodResolver(createContactFormSchema), defaultValues: initial });
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = form;

  const create = useMutation({
    mutationFn: (body: unknown) => apiFetch<ContactDto>('/contacts', { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['groups'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
    },
  });

  const onSubmit = handleSubmit(async (v) => {
    try {
      await create.mutateAsync({
        phone: v.phone,
        firstName: v.firstName,
        lastName: v.lastName,
        email: v.email,
        attributes: fromAttributeRows(v.attributes),
        consent: v.consent,
        groupIds: v.groupIds,
      });
      toast.success('Contact added');
      reset(initial);
      setOpen(false);
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset(initial);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus /> {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add contact</DialogTitle>
          <DialogDescription>
            Numbers without a country code are treated as Indian (+91).
          </DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form onSubmit={onSubmit} noValidate className="grid gap-4">
            <FormField
              id="phone"
              label="Mobile number"
              error={errors.phone?.message}
              hint="e.g. 98765 43210 or +971 50 123 4567"
            >
              {(a) => <Input type="tel" autoFocus {...a} {...register('phone')} />}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="firstName" label="First name" error={errors.firstName?.message}>
                {(a) => <Input {...a} {...register('firstName')} />}
              </FormField>
              <FormField id="lastName" label="Last name" error={errors.lastName?.message}>
                {(a) => <Input {...a} {...register('lastName')} />}
              </FormField>
            </div>
            <FormField id="email" label="Email (optional)" error={errors.email?.message}>
              {(a) => <Input type="email" {...a} {...register('email')} />}
            </FormField>
            {groups.data && groups.data.length > 0 && (
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">Groups</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {groups.data.map((g) => (
                    <label key={g.id} className="flex items-center gap-2 text-sm">
                      <Checkbox value={g.id} {...register('groupIds')} /> {g.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <AttributesEditor />
            <ConsentFields />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={create.isPending}>
                Add contact
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
