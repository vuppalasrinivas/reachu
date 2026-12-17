'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CONSENT_CATEGORIES,
  CONSENT_CATEGORY_HINTS,
  CONSENT_CATEGORY_LABELS,
  CONSENT_SOURCES,
  CONSENT_SOURCE_LABELS,
  recordConsentSchema,
  type ConsentSource,
  type ContactDetailDto,
} from '@wa/shared';
import { ArrowLeft, Ban, CheckCircle2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api';
import { contactName, formatDateTime, formatPhone } from '@/lib/format';
import { handleFormError } from '@/lib/form-errors';
import { AttributesEditor, fromAttributeRows, toAttributeRows } from './attributes-editor';
import { ConsentBadge } from './consent-badge';
import { contactDetailsFormSchema, type ContactDetailsForm } from './contact-schemas';

const SYSTEM_SOURCE_LABELS: Record<string, string> = {
  suppression_list: 'Number is on the opt-out list',
  phone_changed: 'Phone number changed: consent reset',
  whatsapp_opt_out: 'Replied STOP on WhatsApp',
  whatsapp_opt_in: 'Replied START on WhatsApp after STOP',
  import: 'Imported',
};

function sourceLabel(source: string): string {
  return CONSENT_SOURCE_LABELS[source as ConsentSource] ?? SYSTEM_SOURCE_LABELS[source] ?? source;
}

export function ContactDetail({ id }: { id: string }) {
  const contact = useQuery({
    queryKey: ['contacts', id],
    queryFn: () => apiFetch<ContactDetailDto>(`/contacts/${id}`),
  });

  if (contact.isPending) {
    return (
      <div className="grid gap-4" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (contact.isError) {
    const notFound =
      contact.error instanceof ApiError &&
      (contact.error.status === 404 || contact.error.status === 400);
    return (
      <Card className="p-8 text-center">
        <p className="font-medium">{notFound ? 'Contact not found' : contact.error.message}</p>
        <Button asChild variant="link">
          <Link href="/contacts">Back to contacts</Link>
        </Button>
      </Card>
    );
  }
  return <ContactDetailView contact={contact.data} />;
}

function ContactDetailView({ contact }: { contact: ContactDetailDto }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [consentDialog, setConsentDialog] = useState<'opted_in' | 'opted_out' | null>(null);

  const remove = async () => {
    try {
      await apiFetch(`/contacts/${contact.id}`, { method: 'DELETE' });
      toast.success('Contact deleted');
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      router.replace('/contacts');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete');
    }
  };

  return (
    <>
      <Link
        href="/contacts"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Contacts
      </Link>
      <PageHeader
        title={contactName(contact) || formatPhone(contact.phone)}
        description={contactName(contact) ? formatPhone(contact.phone) : undefined}
        actions={
          <Button variant="outline" onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        }
      />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-[1fr_22rem]">
        <DetailsForm contact={contact} />
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Consent</CardTitle>
              <div className="flex flex-wrap gap-1">
                {CONSENT_CATEGORIES.map((cat) => (
                  <ConsentBadge key={cat} category={cat} status={contact.consent[cat].status} />
                ))}
              </div>
              {contact.suppressed && (
                <CardDescription className="flex items-start gap-1.5 text-red-800">
                  <Ban className="mt-0.5 size-4 shrink-0" aria-hidden /> This number is on your
                  opt-out list and will never receive campaigns.
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="flex flex-wrap gap-2">
                {CONSENT_CATEGORIES.some((cat) => contact.consent[cat].status !== 'opted_in') && (
                  <Button size="sm" variant="outline" onClick={() => setConsentDialog('opted_in')}>
                    <CheckCircle2 /> Record opt-in
                  </Button>
                )}
                {CONSENT_CATEGORIES.some((cat) => contact.consent[cat].status !== 'opted_out') && (
                  <Button size="sm" variant="outline" onClick={() => setConsentDialog('opted_out')}>
                    <Ban /> Record opt-out
                  </Button>
                )}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-medium">History</h3>
                {contact.consents.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No consent recorded yet.</p>
                ) : (
                  <ol className="grid gap-3 border-l pl-4">
                    {contact.consents.map((c) => (
                      <li key={c.id} className="text-sm">
                        <ConsentBadge status={c.status} />
                        <p className="mt-1 text-xs text-muted-foreground">
                          {c.categories.map((cat) => CONSENT_CATEGORY_LABELS[cat]).join(', ')}
                        </p>
                        <p>{sourceLabel(c.source)}</p>
                        {c.proof && <p className="text-xs text-muted-foreground">“{c.proof}”</p>}
                        <p className="text-xs text-muted-foreground">
                          {formatDateTime(c.recordedAt)}
                          {c.recordedBy && ` · ${c.recordedBy.fullName}`}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Groups</CardTitle>
            </CardHeader>
            <CardContent>
              {contact.groups.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Not in any group. Add from the contacts list.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {contact.groups.map((g) => (
                    <Link key={g.id} href={`/contacts?groupId=${g.id}`}>
                      <Badge variant="muted" className="hover:bg-accent">
                        {g.name}
                      </Badge>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this contact?"
        description="Their details and consent history are permanently removed. If they opted out, their number stays on your opt-out list so they are never messaged again."
        onConfirm={remove}
      />
      {consentDialog && (
        <RecordConsentDialog
          contact={contact}
          status={consentDialog}
          onClose={() => setConsentDialog(null)}
        />
      )}
    </>
  );
}

function DetailsForm({ contact }: { contact: ContactDetailDto }) {
  const qc = useQueryClient();
  const toForm = (c: ContactDetailDto): ContactDetailsForm => ({
    phone: c.phone,
    firstName: c.firstName ?? '',
    lastName: c.lastName ?? '',
    email: c.email ?? '',
    attributes: toAttributeRows(c.attributes),
  });
  const form = useForm({
    resolver: zodResolver(contactDetailsFormSchema),
    defaultValues: toForm(contact),
  });
  const {
    register,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors, isDirty, isSubmitting, dirtyFields },
  } = form;
  const phoneChanged = watch('phone') !== contact.phone;

  const onSubmit = handleSubmit(async (v) => {
    const body: Record<string, unknown> = {};
    if (dirtyFields.phone) body.phone = v.phone;
    if (dirtyFields.firstName) body.firstName = v.firstName;
    if (dirtyFields.lastName) body.lastName = v.lastName;
    if (dirtyFields.email) body.email = v.email;
    if (dirtyFields.attributes) body.attributes = fromAttributeRows(v.attributes);
    try {
      await apiFetch(`/contacts/${contact.id}`, { method: 'PATCH', body });
      const fresh = await qc.fetchQuery({
        queryKey: ['contacts', contact.id],
        queryFn: () => apiFetch<ContactDetailDto>(`/contacts/${contact.id}`),
      });
      reset(toForm(fresh));
      void qc.invalidateQueries({ queryKey: ['contacts'], exact: false });
      toast.success('Contact saved');
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <Card>
      <FormProvider {...form}>
        <form onSubmit={onSubmit} noValidate>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <FormField
              id="phone"
              label="Mobile number"
              error={errors.phone?.message}
              hint={
                phoneChanged
                  ? 'Changing the number resets consent: consent was given for the old number.'
                  : undefined
              }
            >
              {(a) => <Input type="tel" {...a} {...register('phone')} />}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="firstName" label="First name" error={errors.firstName?.message}>
                {(a) => <Input {...a} {...register('firstName')} />}
              </FormField>
              <FormField id="lastName" label="Last name" error={errors.lastName?.message}>
                {(a) => <Input {...a} {...register('lastName')} />}
              </FormField>
            </div>
            <FormField id="email" label="Email" error={errors.email?.message}>
              {(a) => <Input type="email" {...a} {...register('email')} />}
            </FormField>
            <AttributesEditor />
          </CardContent>
          <CardFooter className="justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!isDirty || isSubmitting}
              onClick={() => reset()}
            >
              Discard
            </Button>
            <Button type="submit" disabled={!isDirty} loading={isSubmitting}>
              Save changes
            </Button>
          </CardFooter>
        </form>
      </FormProvider>
    </Card>
  );
}

function RecordConsentDialog({
  contact,
  status,
  onClose,
}: {
  contact: ContactDetailDto;
  status: 'opted_in' | 'opted_out';
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const optIn = status === 'opted_in';
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(recordConsentSchema),
    defaultValues: {
      status,
      // Opt-in is never implied; an opt-out starts from everything they still receive.
      categories: optIn
        ? []
        : CONSENT_CATEGORIES.filter((cat) => contact.consent[cat].status !== 'opted_out'),
      source: (optIn ? '' : 'customer_request') as ConsentSource,
      proof: '',
      confirmed: false,
    },
  });
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<ContactDetailDto>(`/contacts/${contact.id}/consents`, { method: 'POST', body }),
    onSuccess: (fresh) => {
      qc.setQueryData(['contacts', contact.id], fresh);
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        optIn
          ? 'Opt-in recorded'
          : fresh.suppressed
            ? 'Opt-out recorded. Number added to your opt-out list.'
            : 'Opt-out recorded',
      );
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{optIn ? 'Record opt-in' : 'Record opt-out'}</DialogTitle>
          <DialogDescription>
            {optIn
              ? contact.suppressed
                ? 'This number is on your opt-out list. Recording new consent removes it from the list.'
                : 'Only record this if the person agreed to receive WhatsApp messages from you.'
              : 'They stop receiving the messages you choose. Opting out of every type also adds the number to your opt-out list.'}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={handleSubmit(async (v) => {
            try {
              await save.mutateAsync(v);
            } catch (err) {
              handleFormError(err, setError);
            }
          })}
        >
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {optIn ? 'What did they agree to receive?' : 'What should they stop receiving?'}
            </legend>
            {CONSENT_CATEGORIES.map((cat) => (
              <label key={cat} className="flex items-start gap-2 text-sm">
                <Checkbox value={cat} className="mt-0.5" {...register('categories')} />
                <span>
                  {CONSENT_CATEGORY_LABELS[cat]} messages
                  <span className="block text-xs text-muted-foreground">
                    {CONSENT_CATEGORY_HINTS[cat]}
                  </span>
                </span>
              </label>
            ))}
            {errors.categories && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {errors.categories.message}
              </p>
            )}
          </fieldset>
          <FormField
            id="source"
            label={optIn ? 'How did they agree?' : 'How did they ask?'}
            error={errors.source?.message}
          >
            {(a) => (
              <NativeSelect {...a} {...register('source')}>
                <option value="" disabled>
                  Select…
                </option>
                {CONSENT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {CONSENT_SOURCE_LABELS[s]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField id="proof" label="Notes / evidence (optional)" error={errors.proof?.message}>
            {(a) => <Textarea rows={2} {...a} {...register('proof')} />}
          </FormField>
          {optIn && (
            <div className="grid gap-1">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox className="mt-0.5" {...register('confirmed')} />
                <span>
                  I confirm this person agreed to receive WhatsApp messages from my business.
                </span>
              </label>
              {errors.confirmed && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.confirmed.message}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={optIn ? 'default' : 'destructive'}
              loading={save.isPending}
            >
              {optIn ? 'Record opt-in' : 'Record opt-out'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
