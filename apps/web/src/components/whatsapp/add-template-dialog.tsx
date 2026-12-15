'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  manualTemplateSchema,
  type ManualTemplateInput,
  type MessageTemplateDto,
} from '@wa/shared';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

type FormValues = z.input<typeof manualTemplateSchema>;

/** Meta's sample template, available on every developer test number. */
export const HELLO_WORLD: FormValues = {
  name: 'hello_world',
  language: 'en_US',
  category: 'utility',
  headerText: 'Hello World',
  bodyText:
    'Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API, hosted by Meta. Thank you for taking the time to test with us.',
  footerText: 'WhatsApp Business Platform sample message',
};

const EMPTY: FormValues = {
  name: '',
  language: 'en_US',
  category: 'utility',
  headerText: '',
  bodyText: '',
  footerText: '',
};

/** For numbers whose templates WhatsApp won't list (Meta's developer test accounts). */
export function AddTemplateDialog({
  accountId,
  open,
  onOpenChange,
  onAdded,
}: {
  accountId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (template: MessageTemplateDto) => void;
}) {
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, ManualTemplateInput>({
    resolver: zodResolver(manualTemplateSchema),
    defaultValues: EMPTY,
  });

  const submit = handleSubmit(async (values) => {
    try {
      const t = await apiFetch<MessageTemplateDto>(`/whatsapp/accounts/${accountId}/templates`, {
        method: 'POST',
        body: values,
      });
      toast.success(`Added ${t.name}`);
      reset(EMPTY);
      onOpenChange(false);
      onAdded(t);
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a template by hand</DialogTitle>
          <DialogDescription>
            WhatsApp doesn’t list templates for this number. Enter one that exists in your Meta
            account, with exactly the same name and language, or sending will fail.
          </DialogDescription>
        </DialogHeader>
        <form id="add-template" onSubmit={submit} className="grid gap-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="tpl-name" label="Template name" error={errors.name?.message}>
              {(a) => <Input autoComplete="off" spellCheck={false} {...a} {...register('name')} />}
            </FormField>
            <FormField
              id="tpl-language"
              label="Language code"
              error={errors.language?.message}
              hint="As in Meta, e.g. en_US or hi"
            >
              {(a) => <Input autoComplete="off" {...a} {...register('language')} />}
            </FormField>
          </div>
          <FormField id="tpl-category" label="Category" error={errors.category?.message}>
            {(a) => (
              <NativeSelect {...a} {...register('category')}>
                <option value="utility">Utility</option>
                <option value="marketing">Marketing</option>
              </NativeSelect>
            )}
          </FormField>
          <FormField id="tpl-header" label="Header (optional)" error={errors.headerText?.message}>
            {(a) => <Input {...a} {...register('headerText')} />}
          </FormField>
          <FormField
            id="tpl-body"
            label="Body"
            error={errors.bodyText?.message}
            hint="Copy it from Meta, including any {{1}} placeholders."
          >
            {(a) => <Textarea rows={4} {...a} {...register('bodyText')} />}
          </FormField>
          <FormField id="tpl-footer" label="Footer (optional)" error={errors.footerText?.message}>
            {(a) => <Input {...a} {...register('footerText')} />}
          </FormField>
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            onClick={() => reset(HELLO_WORLD)}
          >
            Use hello_world
          </Button>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="add-template" disabled={isSubmitting}>
            {isSubmitting ? 'Adding…' : 'Add template'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
