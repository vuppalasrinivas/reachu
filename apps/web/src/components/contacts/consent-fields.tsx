'use client';

import {
  CONSENT_CATEGORIES,
  CONSENT_CATEGORY_HINTS,
  CONSENT_CATEGORY_LABELS,
  CONSENT_SOURCES,
  CONSENT_SOURCE_LABELS,
} from '@wa/shared';
import { ShieldCheck } from 'lucide-react';
import { useFormContext, type FieldErrors } from 'react-hook-form';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

type ConsentForm = {
  consent: {
    status: 'opted_in' | 'unknown';
    categories?: string[];
    source?: string;
    proof?: string;
    confirmed?: boolean;
  };
};

/**
 * Consent declaration used when adding or importing contacts. The default is
 * "no consent recorded": opting in needs the message categories (none pre-ticked), a source
 * and an explicit confirmation.
 */
export function ConsentFields({ plural = false }: { plural?: boolean }) {
  const { register, watch, formState } = useFormContext<ConsentForm>();
  const errors = (formState.errors as FieldErrors<ConsentForm>).consent;
  const status = watch('consent.status');
  const who = plural ? 'these people' : 'this person';

  return (
    <fieldset className="grid gap-3 rounded-md border p-4">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
        <ShieldCheck className="size-4 text-primary" aria-hidden /> Consent
      </legend>
      <p className="text-xs text-muted-foreground">
        WhatsApp and Indian data-protection rules allow marketing messages only to people who agreed
        to receive them. Having someone&apos;s number is not consent.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="radio"
          value="unknown"
          className="mt-0.5 accent-primary"
          {...register('consent.status')}
        />
        <span>
          I don&apos;t have a record of consent yet
          <span className="block text-xs text-muted-foreground">
            They won&apos;t receive campaigns until consent is recorded.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="radio"
          value="opted_in"
          className="mt-0.5 accent-primary"
          {...register('consent.status')}
        />
        <span>
          {plural ? 'These people' : 'This person'} agreed to receive WhatsApp messages from my
          business
        </span>
      </label>

      {status === 'opted_in' && (
        <div className="grid gap-3 border-t pt-3">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">What did they agree to receive?</legend>
            {CONSENT_CATEGORIES.map((c) => (
              <label key={c} className="flex items-start gap-2 text-sm">
                <Checkbox
                  value={c}
                  className="mt-0.5"
                  aria-invalid={Boolean(errors?.categories)}
                  {...register('consent.categories')}
                />
                <span>
                  {CONSENT_CATEGORY_LABELS[c]} messages
                  <span className="block text-xs text-muted-foreground">
                    {CONSENT_CATEGORY_HINTS[c]}
                  </span>
                </span>
              </label>
            ))}
            {errors?.categories && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {errors.categories.message}
              </p>
            )}
          </fieldset>
          <FormField
            id="consent-source"
            label="How did they agree?"
            error={errors?.source?.message}
          >
            {(a) => (
              <NativeSelect
                {...a}
                defaultValue=""
                {...register('consent.source', { setValueAs: (v: string) => v || undefined })}
              >
                <option value="" disabled>
                  Select…
                </option>
                {CONSENT_SOURCES.filter((s) => s !== 'customer_request').map((s) => (
                  <option key={s} value={s}>
                    {CONSENT_SOURCE_LABELS[s]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField
            id="consent-proof"
            label="Evidence (optional)"
            hint="e.g. register page number, form name, date"
            error={errors?.proof?.message}
          >
            {(a) => <Textarea rows={2} {...a} {...register('consent.proof')} />}
          </FormField>
          <div className="grid gap-1">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                className="mt-0.5"
                aria-invalid={Boolean(errors?.confirmed)}
                {...register('consent.confirmed')}
              />
              <span>
                I confirm {who} agreed to receive WhatsApp messages from my business, and I can show
                proof if asked.
              </span>
            </label>
            {errors?.confirmed && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {errors.confirmed.message}
              </p>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}
