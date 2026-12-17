'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { manualConnectSchema, type ManualConnectInput, type WhatsAppAccountDto } from '@wa/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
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
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

const randomDigits = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

/** Connect with ids and a token copied from Meta's API Setup page (test numbers, system users). */
export function ConnectManualDialog({
  open,
  onOpenChange,
  demo,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  demo: boolean;
  onConnected: (account: WhatsAppAccountDto) => void;
}) {
  const [showToken, setShowToken] = useState(false);
  const [ownApp, setOwnApp] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ManualConnectInput>({
    resolver: zodResolver(manualConnectSchema),
    defaultValues: { wabaId: '', phoneNumberId: '', accessToken: '', appId: '', appSecret: '' },
  });

  const submit = handleSubmit(async ({ appId, appSecret, ...values }) => {
    try {
      const account = await apiFetch<WhatsAppAccountDto>('/whatsapp/accounts/manual', {
        method: 'POST',
        body: ownApp ? { ...values, appId, appSecret } : values,
      });
      toast.success(
        account.ownApp
          ? `Connected ${account.displayPhoneNumber}. Now add the webhook to your Meta app.`
          : `Connected ${account.displayPhoneNumber}`,
      );
      reset();
      setOwnApp(false);
      onOpenChange(false);
      onConnected(account);
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  const fillDemo = () => {
    setValue('wabaId', `1${randomDigits(14)}`, { shouldValidate: true });
    setValue('phoneNumberId', `1${randomDigits(14)}`, { shouldValidate: true });
    setValue('accessToken', `demo-access-token-${randomDigits(24)}`, { shouldValidate: true });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect with an access token</DialogTitle>
          <DialogDescription>
            {demo
              ? 'Demo mode: any values work and the number will be simulated.'
              : 'Copy these from your Meta app: WhatsApp → API Setup. Use a system-user token for a number you keep long term.'}
          </DialogDescription>
        </DialogHeader>
        <form id="connect-manual" onSubmit={submit} className="grid gap-4" noValidate>
          <FormField
            id="wabaId"
            label="WhatsApp Business Account ID"
            error={errors.wabaId?.message}
          >
            {(a) => <Input inputMode="numeric" autoComplete="off" {...a} {...register('wabaId')} />}
          </FormField>
          <FormField
            id="phoneNumberId"
            label="Phone number ID"
            error={errors.phoneNumberId?.message}
            hint="Not the phone number itself: the ID Meta shows next to it."
          >
            {(a) => (
              <Input inputMode="numeric" autoComplete="off" {...a} {...register('phoneNumberId')} />
            )}
          </FormField>
          <FormField
            id="accessToken"
            label="Access token"
            error={errors.accessToken?.message}
            hint="Stored encrypted. It is never shown again or sent to your browser."
          >
            {(a) => (
              <div className="flex gap-2">
                <Input
                  type={showToken ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  {...a}
                  {...register('accessToken')}
                />
                <Button type="button" variant="outline" onClick={() => setShowToken((v) => !v)}>
                  {showToken ? 'Hide' : 'Show'}
                </Button>
              </div>
            )}
          </FormField>
          {!demo && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={ownApp}
                onChange={(e) => {
                  setOwnApp(e.target.checked);
                  if (!e.target.checked) {
                    setValue('appId', '');
                    setValue('appSecret', '');
                  }
                }}
              />
              <span>
                This token is from my own Meta app
                <span className="block text-muted-foreground">
                  Reachu then receives replies and delivery reports from your app. We’ll show the
                  webhook to add to it.
                </span>
              </span>
            </label>
          )}
          {ownApp && (
            <>
              <FormField
                id="appId"
                label="App ID"
                error={errors.appId?.message}
                hint="Meta app → App settings → Basic."
              >
                {(a) => (
                  <Input inputMode="numeric" autoComplete="off" {...a} {...register('appId')} />
                )}
              </FormField>
              <FormField
                id="appSecret"
                label="App secret"
                error={errors.appSecret?.message}
                hint="Same page (click Show). Stored encrypted; used only to check that webhooks really come from your app."
              >
                {(a) => (
                  <Input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    {...a}
                    {...register('appSecret')}
                  />
                )}
              </FormField>
            </>
          )}
        </form>
        <DialogFooter>
          {demo && (
            <Button type="button" variant="ghost" className="mr-auto" onClick={fillDemo}>
              Use demo values
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="connect-manual" disabled={isSubmitting}>
            {isSubmitting ? 'Checking with WhatsApp…' : 'Connect'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
