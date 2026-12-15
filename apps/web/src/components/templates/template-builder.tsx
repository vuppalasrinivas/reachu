'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import {
  TEMPLATE_HEADER_MEDIA,
  buildTemplateComponents,
  createTemplateSchema,
  extractVariables,
  placeholderNames,
  renderTemplate,
  type CreateTemplateInput,
  type MessageTemplateDto,
  type TemplateDraft,
  type TemplateHeaderMedia,
} from '@wa/shared';
import { ArrowLeft, Info, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useWhatsAppAccounts } from '@/components/whatsapp/use-whatsapp-accounts';
import { ApiError, apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { LANGUAGES } from './template-badges';
import { TemplatePreview } from './template-preview';

type FormValues = z.input<typeof createTemplateSchema>;
type ButtonType = NonNullable<FormValues['buttons']>[number]['type'];

const DEFAULTS: FormValues = {
  accountId: '',
  name: '',
  language: 'en_US',
  category: 'marketing',
  headerFormat: 'none',
  headerText: '',
  headerExample: '',
  bodyText: '',
  bodyExamples: [],
  footerText: '',
  buttons: [],
};

const CATEGORY_HINTS = {
  marketing: 'Offers, announcements and invitations. Needs marketing consent.',
  utility: 'Updates about an order, booking or account the customer has with you.',
} as const;

const BUTTON_LABELS: Record<ButtonType, string> = {
  quick_reply: 'Quick reply',
  url: 'Website',
  phone_number: 'Call',
};

const isMedia = (f: FormValues['headerFormat']): f is TemplateHeaderMedia =>
  f === 'image' || f === 'video' || f === 'document';

/** Write a template, preview it, and send it to Meta for review. */
export function TemplateBuilder() {
  const router = useRouter();
  const qc = useQueryClient();
  const { session } = useSession();
  const { accounts } = useWhatsAppAccounts();
  const usable = (accounts.data ?? []).filter(
    (a) => a.status !== 'disconnected' && a.provider !== 'wati',
  );
  const [sample, setSample] = useState<File | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, CreateTemplateInput>({
    resolver: zodResolver(createTemplateSchema),
    defaultValues: DEFAULTS,
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'buttons' });
  const values = useWatch({ control }) as FormValues;

  const firstUsable = usable[0]?.id;
  useEffect(() => {
    if (firstUsable && !getValues('accountId')) setValue('accountId', firstUsable);
  }, [firstUsable, getValues, setValue]);

  const components = useMemo(() => buildTemplateComponents(values as TemplateDraft), [values]);
  const rendered = useMemo(
    () =>
      renderTemplate(
        components,
        Object.fromEntries(extractVariables(components).map((v) => [v.key, v.example ?? ''])),
      ),
    [components],
  );
  const bodyVars = placeholderNames(values.bodyText)
    .map(Number)
    .filter(Number.isInteger)
    .sort((a, b) => a - b);
  const headerHasVar = placeholderNames(values.headerText).length > 0;
  const buttons = values.buttons ?? [];
  const count = (t: ButtonType) => buttons.filter((b) => b.type === t).length;
  const canAdd: Record<ButtonType, boolean> = {
    quick_reply: buttons.length < 10,
    url: buttons.length < 10 && count('url') < 2,
    phone_number: buttons.length < 10 && count('phone_number') < 1,
  };
  const media = isMedia(values.headerFormat) ? TEMPLATE_HEADER_MEDIA[values.headerFormat] : null;
  const selected = usable.find((a) => a.id === values.accountId);
  const { ref: bodyRegisterRef, ...bodyField } = register('bodyText');

  const insertVariable = () => {
    const text = getValues('bodyText') ?? '';
    const next = Math.max(0, ...bodyVars) + 1;
    const at = bodyRef.current?.selectionStart ?? text.length;
    setValue('bodyText', `${text.slice(0, at)}{{${next}}}${text.slice(at)}`, {
      shouldDirty: true,
    });
    bodyRef.current?.focus();
  };

  const pickSample = (file: File | null) => {
    setSample(file);
    if (!file || !media) return setSampleError(null);
    if (!(media.mimeTypes as readonly string[]).includes(file.type)) {
      setSampleError(`Use a ${media.hint.split(',')[0]} file`);
    } else if (file.size > media.maxBytes) {
      setSampleError(`The file is too large (${media.hint})`);
    } else setSampleError(null);
  };

  const submit = handleSubmit(async (input) => {
    if (media && !sample) return setSampleError(`Add a sample ${input.headerFormat}`);
    if (media && sampleError) return;
    const form = new FormData();
    form.append('definition', JSON.stringify(input));
    if (media && sample) form.append('headerSample', sample);
    try {
      const t = await apiFetch<MessageTemplateDto>('/templates', { method: 'POST', body: form });
      toast.success(`Sent ${t.name} to WhatsApp for review`);
      void qc.invalidateQueries({ queryKey: ['templates'] });
      router.push(`/templates/${t.id}`);
    } catch (err) {
      const sampleMessage = err instanceof ApiError ? err.fieldErrors.headerSample?.[0] : undefined;
      if (sampleMessage) setSampleError(sampleMessage);
      else handleFormError(err, setError);
    }
  });

  const back = (
    <Button variant="ghost" size="sm" className="mb-2 -ml-2" asChild>
      <Link href="/templates">
        <ArrowLeft aria-hidden /> Templates
      </Link>
    </Button>
  );

  if (session.role === 'member') {
    return (
      <>
        {back}
        <PageHeader title="Create template" />
        <p className="text-sm text-muted-foreground">Only admins can create templates.</p>
      </>
    );
  }
  if (accounts.isSuccess && usable.length === 0) {
    return (
      <>
        {back}
        <PageHeader title="Create template" />
        <p className="text-sm text-muted-foreground">
          Connect a WhatsApp number directly with Meta to create templates here.{' '}
          <Link href="/whatsapp-accounts" className="text-primary hover:underline">
            Connect WhatsApp
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      {back}
      <PageHeader
        title="Create template"
        description="Write the message, then send it to Meta for review. Sync templates to see Meta's decision."
      />
      <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Basics</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {usable.length > 1 && (
                <FormField id="accountId" label="WhatsApp number" error={errors.accountId?.message}>
                  {(a) => (
                    <NativeSelect {...a} {...register('accountId')}>
                      {usable.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.displayPhoneNumber}
                          {acc.verifiedName ? ` · ${acc.verifiedName}` : ''}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              )}
              <FormField
                id="name"
                label="Template name"
                hint="Lowercase letters, digits and _, e.g. diwali_offer"
                error={errors.name?.message}
              >
                {(a) => <Input {...a} {...register('name')} autoComplete="off" />}
              </FormField>
              <FormField id="language" label="Language" error={errors.language?.message}>
                {(a) => (
                  <NativeSelect {...a} {...register('language')}>
                    {Object.entries(LANGUAGES).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField
                id="category"
                label="Category"
                hint={CATEGORY_HINTS[values.category ?? 'marketing']}
                error={errors.category?.message}
              >
                {(a) => (
                  <NativeSelect {...a} {...register('category')}>
                    <option value="marketing">Marketing</option>
                    <option value="utility">Utility</option>
                  </NativeSelect>
                )}
              </FormField>
              {selected?.templatesNotListable && (
                <p className="flex gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-950 sm:col-span-2">
                  <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                  This looks like a Meta test number. Meta may not allow creating templates through
                  the API for it; if so, create the template in WhatsApp Manager instead.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Header</CardTitle>
              <CardDescription>Optional. A title, or an image, video or document.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <FormField id="headerFormat" label="Header type">
                {(a) => (
                  <NativeSelect {...a} {...register('headerFormat')} className="sm:w-60">
                    <option value="none">None</option>
                    <option value="text">Text</option>
                    <option value="image">Image</option>
                    <option value="video">Video</option>
                    <option value="document">Document</option>
                  </NativeSelect>
                )}
              </FormField>
              {values.headerFormat === 'text' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    id="headerText"
                    label="Header text"
                    hint="Up to 60 characters. Can include one variable, {{1}}."
                    error={errors.headerText?.message}
                  >
                    {(a) => <Input {...a} {...register('headerText')} />}
                  </FormField>
                  {headerHasVar && (
                    <FormField
                      id="headerExample"
                      label="Example for header {{1}}"
                      error={errors.headerExample?.message}
                    >
                      {(a) => <Input {...a} {...register('headerExample')} />}
                    </FormField>
                  )}
                </div>
              )}
              {media && (
                <FormField
                  id="headerSample"
                  label={`Sample ${values.headerFormat}`}
                  hint={`${media.hint}. Shown to Meta's reviewers; you choose the real one for each campaign.`}
                  error={sampleError ?? undefined}
                >
                  {(a) => (
                    <Input
                      {...a}
                      type="file"
                      accept={media.mimeTypes.join(',')}
                      onChange={(e) => pickSample(e.target.files?.[0] ?? null)}
                    />
                  )}
                </FormField>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Message</CardTitle>
              <CardDescription>
                Use *bold*, _italic_ and ~strike~. Variables are filled per contact when you send a
                campaign.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <FormField id="bodyText" label="Body" error={errors.bodyText?.message}>
                {(a) => (
                  <Textarea
                    {...a}
                    {...bodyField}
                    ref={(el) => {
                      bodyRegisterRef(el);
                      bodyRef.current = el;
                    }}
                    rows={6}
                  />
                )}
              </FormField>
              <div>
                <Button type="button" variant="outline" size="sm" onClick={insertVariable}>
                  <Plus aria-hidden /> Add variable
                </Button>
              </div>
              {bodyVars.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {bodyVars.map((n) => (
                    <FormField
                      key={n}
                      id={`bodyExamples.${n - 1}`}
                      label={`Example for {{${n}}}`}
                      error={errors.bodyExamples?.[n - 1]?.message}
                    >
                      {(a) => <Input {...a} {...register(`bodyExamples.${n - 1}`)} />}
                    </FormField>
                  ))}
                </div>
              )}
              <FormField
                id="footerText"
                label="Footer"
                hint="Optional, up to 60 characters, e.g. Reply STOP to opt out"
                error={errors.footerText?.message}
              >
                {(a) => <Input {...a} {...register('footerText')} />}
              </FormField>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Buttons</CardTitle>
              <CardDescription>
                Optional. Up to 10, including at most 2 website buttons and 1 call button.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {fields.map((field, i) => {
                const type = buttons[i]?.type ?? field.type;
                const e = errors.buttons?.[i];
                return (
                  <div key={field.id} className="grid gap-3 rounded-md border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">{BUTTON_LABELS[type]} button</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => remove(i)}
                        aria-label={`Remove button ${i + 1}`}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <FormField
                        id={`buttons.${i}.text`}
                        label="Button text"
                        error={e?.text?.message}
                      >
                        {(a) => <Input {...a} {...register(`buttons.${i}.text`)} />}
                      </FormField>
                      {type === 'url' && (
                        <>
                          <FormField
                            id={`buttons.${i}.url`}
                            label="Link"
                            hint="https://… — may end with {{1}} to add a per-contact part"
                            error={e?.url?.message}
                          >
                            {(a) => <Input {...a} {...register(`buttons.${i}.url`)} />}
                          </FormField>
                          {placeholderNames(buttons[i]?.url).length > 0 && (
                            <FormField
                              id={`buttons.${i}.urlExample`}
                              label="Example link"
                              error={e?.urlExample?.message}
                            >
                              {(a) => <Input {...a} {...register(`buttons.${i}.urlExample`)} />}
                            </FormField>
                          )}
                        </>
                      )}
                      {type === 'phone_number' && (
                        <FormField
                          id={`buttons.${i}.phoneNumber`}
                          label="Phone number"
                          hint="With country code, e.g. +919876543210"
                          error={e?.phoneNumber?.message}
                        >
                          {(a) => <Input {...a} {...register(`buttons.${i}.phoneNumber`)} />}
                        </FormField>
                      )}
                    </div>
                  </div>
                );
              })}
              {(errors.buttons?.root?.message ?? errors.buttons?.message) && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.buttons?.root?.message ?? errors.buttons?.message}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {(Object.keys(BUTTON_LABELS) as ButtonType[]).map((t) => (
                  <Button
                    key={t}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canAdd[t]}
                    onClick={() =>
                      append({ type: t, text: '', url: '', urlExample: '', phoneNumber: '' })
                    }
                  >
                    <Plus aria-hidden /> {BUTTON_LABELS[t]}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-4 lg:sticky lg:top-4">
          <h2 className="text-sm font-medium text-muted-foreground">Preview</h2>
          <TemplatePreview rendered={rendered} />
          {usable.length <= 1 && errors.accountId && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {errors.accountId.message}
            </p>
          )}
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Sending…' : 'Send for review'}
          </Button>
          <p className="text-xs text-muted-foreground">
            Meta usually reviews templates within minutes, sometimes up to a day. The template can
            be used in campaigns once it is approved.
          </p>
        </div>
      </form>
    </>
  );
}
