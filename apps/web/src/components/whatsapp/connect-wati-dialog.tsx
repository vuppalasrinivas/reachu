'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { watiConnectSchema, type WhatsAppAccountDto } from '@wa/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { toast } from 'sonner';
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
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

type WatiForm = z.input<typeof watiConnectSchema>;

/** Connect a Wati workspace with the Base URL and API key from Wati → Developers. */
export function ConnectWatiDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: (account: WhatsAppAccountDto) => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<WatiForm>({
    resolver: zodResolver(watiConnectSchema),
    defaultValues: { baseUrl: '', apiKey: '' },
  });

  const submit = handleSubmit(async (values) => {
    try {
      const account = await apiFetch<WhatsAppAccountDto>('/whatsapp/accounts/wati', {
        method: 'POST',
        body: values,
      });
      toast.success(`Connected ${account.displayPhoneNumber} via Wati`);
      reset();
      onOpenChange(false);
      onConnected(account);
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect with Wati</DialogTitle>
          <DialogDescription>
            In Wati, open <strong>Developers → API keys</strong> and copy the Base URL and API key.
            The workspace&apos;s default WhatsApp number is connected.
          </DialogDescription>
        </DialogHeader>
        <form id="connect-wati" onSubmit={submit} className="grid gap-4" noValidate>
          <FormField
            id="baseUrl"
            label="Base URL"
            error={errors.baseUrl?.message}
            hint="e.g. https://live-mt-server.wati.io/1234567"
          >
            {(a) => (
              <Input
                type="url"
                autoComplete="off"
                spellCheck={false}
                {...a}
                {...register('baseUrl')}
              />
            )}
          </FormField>
          <FormField
            id="apiKey"
            label="API key"
            error={errors.apiKey?.message}
            hint="Stored encrypted. It is never shown again or sent to your browser."
          >
            {(a) => (
              <div className="flex gap-2">
                <Input
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  {...a}
                  {...register('apiKey')}
                />
                <Button type="button" variant="outline" onClick={() => setShowKey((v) => !v)}>
                  {showKey ? 'Hide' : 'Show'}
                </Button>
              </div>
            )}
          </FormField>
          <p className="text-xs text-muted-foreground">
            Wati&apos;s shared sandbox number is for testing only. Messages to real customers need
            your own number connected in Wati.
          </p>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="connect-wati" disabled={isSubmitting}>
            {isSubmitting ? 'Checking with Wati…' : 'Connect'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
