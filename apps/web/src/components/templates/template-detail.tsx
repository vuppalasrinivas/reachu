'use client';

import { useQuery } from '@tanstack/react-query';
import {
  extractVariables,
  renderTemplate,
  type MessageTemplateDto,
  type TemplateVariable,
} from '@wa/shared';
import { ArrowLeft, Info, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { SimulatedBadge } from '@/components/whatsapp/badges';
import { useWhatsAppAccounts } from '@/components/whatsapp/use-whatsapp-accounts';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { CategoryBadge, TemplateStatusBadge, languageLabel } from './template-badges';
import { TemplatePreview } from './template-preview';

export function variableLabel(v: TemplateVariable): string {
  const where =
    v.component === 'button'
      ? `Button ${(v.buttonIndex ?? 0) + 1} link`
      : v.component === 'header'
        ? 'Header'
        : 'Body';
  return `${where} {{${v.name}}}`;
}

export function TemplateDetail({ id }: { id: string }) {
  const template = useQuery({
    queryKey: ['templates', id],
    queryFn: () => apiFetch<MessageTemplateDto>(`/templates/${id}`),
  });

  if (template.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load this template: {template.error.message}
      </p>
    );
  }
  if (!template.data) return <Skeleton className="h-96" />;
  return <TemplateView t={template.data} />;
}

/** For templates sent for review from this app: when, and a way to fetch Meta's decision. */
function ReviewStatus({ accountId, submittedAt }: { accountId: string; submittedAt: string }) {
  const { syncing, sync } = useWhatsAppAccounts();
  return (
    <div className="mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-md bg-sky-50 p-3 text-sm text-sky-950">
      <span>
        Sent to WhatsApp for review on {formatDateTime(submittedAt)}. Meta usually decides within
        minutes, sometimes up to a day.
      </span>
      <Button size="sm" variant="outline" onClick={() => void sync(accountId)} disabled={syncing}>
        <RefreshCw className={syncing ? 'animate-spin' : undefined} aria-hidden />
        {syncing ? 'Checking…' : 'Check status'}
      </Button>
    </div>
  );
}

function TemplateView({ t }: { t: MessageTemplateDto }) {
  const variables = useMemo(() => extractVariables(t.components), [t.components]);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(variables.map((v) => [v.key, v.example ?? ''])),
  );
  const rendered = useMemo(() => renderTemplate(t.components, values), [t.components, values]);

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-2 -ml-2" asChild>
        <Link href="/templates">
          <ArrowLeft aria-hidden /> Templates
        </Link>
      </Button>
      <PageHeader
        title={t.name}
        description={`${languageLabel(t.language)} · ${t.displayPhoneNumber}`}
      />
      <div className="mb-6 -mt-3 flex flex-wrap items-center gap-2">
        <CategoryBadge category={t.category} />
        <TemplateStatusBadge status={t.status} />
        {t.isSimulated && <SimulatedBadge />}
      </div>

      {t.status === 'pending' && t.submittedAt && (
        <ReviewStatus accountId={t.accountId} submittedAt={t.submittedAt} />
      )}

      {t.status !== 'approved' && (
        <p className="mb-6 flex max-w-3xl gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-950">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Only approved templates can be used in campaigns. Meta reports this one as{' '}
            <code>{t.providerStatus}</code>
            {t.rejectedReason && (
              <>
                {' '}
                (reason: <code>{t.rejectedReason}</code>)
              </>
            )}
            .
          </span>
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Try it with sample values</CardTitle>
            <CardDescription>
              {variables.length > 0
                ? 'When you create a campaign, you choose which contact detail fills each variable.'
                : 'This template has no variables: every recipient gets the same text.'}
            </CardDescription>
          </CardHeader>
          {variables.length > 0 && (
            <CardContent className="grid gap-4">
              {variables.map((v) => (
                <FormField key={v.key} id={`var-${v.key}`} label={variableLabel(v)}>
                  {(a) => (
                    <Input
                      {...a}
                      value={values[v.key] ?? ''}
                      onChange={(e) => setValues((prev) => ({ ...prev, [v.key]: e.target.value }))}
                    />
                  )}
                </FormField>
              ))}
            </CardContent>
          )}
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 border-t pt-4 text-sm">
              <dt className="text-muted-foreground">Last synced</dt>
              <dd>{formatDateTime(t.lastSyncedAt)}</dd>
              <dt className="text-muted-foreground">Header</dt>
              <dd>{t.headerFormat ? t.headerFormat.toLowerCase() : 'none'}</dd>
              <dt className="text-muted-foreground">Variable style</dt>
              <dd>
                {t.parameterFormat === 'named'
                  ? 'Named, e.g. {{first_name}}'
                  : 'Numbered, e.g. {{1}}'}
              </dd>
            </dl>
          </CardContent>
        </Card>
        <div>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Preview</h2>
          <TemplatePreview rendered={rendered} />
        </div>
      </div>
    </>
  );
}
