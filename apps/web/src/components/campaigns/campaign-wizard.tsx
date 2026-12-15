'use client';

import { useQuery } from '@tanstack/react-query';
import {
  SKIP_REASONS,
  SKIP_REASON_LABELS,
  extractVariables,
  headerMediaUrlSchema,
  needsHeaderMedia,
  renderTemplate,
  resolveVariables,
  templateCampaignBlockers,
  type CampaignAudience,
  type CampaignDto,
  type CampaignValidationDto,
  type ContactGroupDto,
  type MessageTemplateDto,
  type VariableMapping,
  type WaAccountProvider,
} from '@wa/shared';
import { AlertTriangle, ArrowLeft, Check, Info, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { languageLabel } from '@/components/templates/template-badges';
import { TemplatePreview } from '@/components/templates/template-preview';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useWhatsAppAccounts } from '@/components/whatsapp/use-whatsapp-accounts';
import { ApiError, apiFetch } from '@/lib/api';
import { formatNumber, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';
import { VariableMapper, defaultSource, mappingComplete } from './variable-mapper';

const STEPS = ['Message', 'Audience', 'Personalise', 'Review'] as const;

/** Shown in the preview so the business sees how contact details fill in. */
const SAMPLE_CONTACT = {
  phoneE164: '+919876543210',
  firstName: 'Asha',
  lastName: 'Verma',
  email: 'asha@example.com',
  attributes: {},
};

interface Draft {
  name: string;
  templateId: string;
  audience: CampaignAudience;
  variableMapping: VariableMapping;
  headerMediaUrl: string;
}

export function CampaignWizard({ campaignId }: { campaignId?: string }) {
  const existing = useQuery({
    queryKey: ['campaigns', campaignId],
    queryFn: () => apiFetch<CampaignDto>(`/campaigns/${campaignId}`),
    enabled: Boolean(campaignId),
  });
  if (campaignId && existing.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load this campaign: {existing.error.message}
      </p>
    );
  }
  if (campaignId && !existing.data) return <Skeleton className="h-96" />;
  if (existing.data && existing.data.status !== 'draft') {
    return (
      <p className="text-sm">
        This campaign has already started and can no longer be edited.{' '}
        <Link className="text-primary underline" href={`/campaigns/${existing.data.id}`}>
          View it
        </Link>
        .
      </p>
    );
  }
  const c = existing.data;
  return (
    <Wizard
      initial={{
        name: c?.name ?? '',
        templateId: c?.template.id ?? '',
        audience: c?.audience ?? { type: 'all' },
        variableMapping: c?.variableMapping ?? {},
        headerMediaUrl: c?.headerMediaUrl ?? '',
      }}
      campaignId={c?.id}
    />
  );
}

function Wizard({ initial, campaignId }: { initial: Draft; campaignId?: string }) {
  const router = useRouter();
  const { session } = useSession();
  const isAdmin = session.role !== 'member';
  const emailVerified = session.user.emailVerified;
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(initial);
  const [savedId, setSavedId] = useState(campaignId);
  const [showErrors, setShowErrors] = useState(false);
  const [validation, setValidation] = useState<CampaignValidationDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');

  const { accounts } = useWhatsAppAccounts();
  const templates = useQuery({
    queryKey: ['templates', { status: 'approved' }],
    queryFn: () => apiFetch<MessageTemplateDto[]>('/templates?status=approved'),
  });
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
  });

  const template = templates.data?.find((t) => t.id === draft.templateId);
  const provider: WaAccountProvider =
    accounts.data?.find((a) => a.id === template?.accountId)?.provider ?? 'meta';
  const variables = useMemo(
    () => (template ? extractVariables(template.components) : []),
    [template],
  );
  const blockers = template ? templateCampaignBlockers(template, provider) : [];
  const mediaNeeded = template ? needsHeaderMedia(template.components, provider) : false;
  const mediaError =
    mediaNeeded && !headerMediaUrlSchema.safeParse(draft.headerMediaUrl).success
      ? 'Enter a public https:// link to the file'
      : undefined;

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setValidation(null);
  };

  /** Keep exactly the template's variables, starting new ones from the template's samples. */
  function alignMapping(): VariableMapping {
    const next: VariableMapping = {};
    for (const v of variables) next[v.key] = draft.variableMapping[v.key] ?? defaultSource(v);
    return next;
  }

  const stepValid = [
    draft.name.trim() !== '' && Boolean(template) && blockers.length === 0,
    draft.audience.type === 'all' || draft.audience.groupIds.length > 0,
    mappingComplete(variables, draft.variableMapping) && !mediaError,
    true,
  ];

  async function save(): Promise<string> {
    const body = {
      name: draft.name.trim(),
      templateId: draft.templateId,
      audience: draft.audience,
      variableMapping: draft.variableMapping,
      headerMediaUrl: mediaNeeded ? draft.headerMediaUrl.trim() : null,
    };
    const saved = savedId
      ? await apiFetch<CampaignDto>(`/campaigns/${savedId}`, { method: 'PATCH', body })
      : await apiFetch<CampaignDto>('/campaigns', { method: 'POST', body });
    setSavedId(saved.id);
    return saved.id;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  function next() {
    if (!stepValid[step]) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    if (step === 1) update({ variableMapping: alignMapping() });
    if (step === 2) {
      void run(async () => {
        const id = await save();
        setValidation(
          await apiFetch<CampaignValidationDto>(`/campaigns/${id}/validate`, { method: 'POST' }),
        );
        setStep(3);
      });
      return;
    }
    setStep(step + 1);
  }

  const sendNow = () =>
    run(async () => {
      const id = savedId ?? (await save());
      await apiFetch(`/campaigns/${id}/start`, { method: 'POST', body: { confirm: true } });
      router.push(`/campaigns/${id}`);
    });

  const schedule = () =>
    run(async () => {
      const when = new Date(scheduledAt);
      if (Number.isNaN(when.getTime())) throw new ApiError(400, 'Choose a date and time');
      const id = savedId ?? (await save());
      await apiFetch(`/campaigns/${id}/schedule`, {
        method: 'POST',
        body: { scheduledAt: when.toISOString() },
      });
      router.push(`/campaigns/${id}`);
    });

  const preview = useMemo(
    () =>
      template
        ? renderTemplate(
            template.components,
            resolveVariables(draft.variableMapping, SAMPLE_CONTACT),
          )
        : null,
    [template, draft.variableMapping],
  );

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-2 -ml-2" asChild>
        <Link href={savedId ? `/campaigns/${savedId}` : '/campaigns'}>
          <ArrowLeft aria-hidden /> Campaigns
        </Link>
      </Button>
      <PageHeader title={campaignId ? 'Edit campaign' : 'New campaign'} />

      <ol className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? 'step' : undefined}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-3 py-1',
              i === step && 'border-primary bg-accent font-medium',
              i < step && 'text-muted-foreground',
            )}
          >
            {i < step ? <Check className="size-3.5" aria-hidden /> : <span>{i + 1}.</span>}
            {label}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          {step === 0 && (
            <>
              <CardHeader>
                <CardTitle>Message</CardTitle>
                <CardDescription>
                  Campaigns use a WhatsApp template approved by Meta.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <FormField
                  id="name"
                  label="Campaign name"
                  hint="Only you see this, e.g. Diwali offer 2026"
                  error={showErrors && !draft.name.trim() ? 'Give the campaign a name' : undefined}
                >
                  {(a) => (
                    <Input
                      {...a}
                      maxLength={100}
                      value={draft.name}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                  )}
                </FormField>
                <FormField
                  id="template"
                  label="Template"
                  error={blockers[0] ?? (showErrors && !template ? 'Choose a template' : undefined)}
                  hint={
                    templates.data?.length === 0
                      ? 'No approved templates yet. Sync them on Message Templates.'
                      : undefined
                  }
                >
                  {(a) => (
                    <NativeSelect
                      {...a}
                      value={draft.templateId}
                      onChange={(e) => update({ templateId: e.target.value })}
                    >
                      <option value="">Choose an approved template</option>
                      {templates.data?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} · {languageLabel(t.language)} · {t.displayPhoneNumber}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              </CardContent>
            </>
          )}

          {step === 1 && (
            <>
              <CardHeader>
                <CardTitle>Audience</CardTitle>
                <CardDescription>
                  Only contacts who opted in, and are not on your opt-out list, receive the message.
                  You’ll see exact numbers before sending.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="audience"
                    checked={draft.audience.type === 'all'}
                    onChange={() => update({ audience: { type: 'all' } })}
                  />
                  All contacts
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="audience"
                    checked={draft.audience.type === 'groups'}
                    onChange={() => update({ audience: { type: 'groups', groupIds: [] } })}
                  />
                  Contacts in selected groups
                </label>
                {draft.audience.type === 'groups' && (
                  <div className="ml-6 grid gap-2">
                    {groups.data?.length === 0 && (
                      <p className="text-sm text-muted-foreground">
                        No groups yet.{' '}
                        <Link className="text-primary underline" href="/contact-groups">
                          Create one
                        </Link>
                        .
                      </p>
                    )}
                    {groups.data?.map((g) => {
                      const ids = draft.audience.type === 'groups' ? draft.audience.groupIds : [];
                      return (
                        <label key={g.id} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={ids.includes(g.id)}
                            onChange={(e) =>
                              update({
                                audience: {
                                  type: 'groups',
                                  groupIds: e.target.checked
                                    ? [...ids, g.id]
                                    : ids.filter((x) => x !== g.id),
                                },
                              })
                            }
                          />
                          {g.name}
                          <span className="text-muted-foreground">
                            ({formatNumber(g.memberCount)})
                          </span>
                        </label>
                      );
                    })}
                    {showErrors && !stepValid[1] && (
                      <p role="alert" className="text-xs font-medium text-destructive">
                        Choose at least one group
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </>
          )}

          {step === 2 && (
            <>
              <CardHeader>
                <CardTitle>Personalise</CardTitle>
                <CardDescription>
                  {variables.length
                    ? 'Choose what fills each variable in the template.'
                    : 'This template has no variables: everyone gets the same message.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-5">
                {mediaNeeded && (
                  <FormField
                    id="media"
                    label={`Header ${template?.headerFormat?.toLowerCase() ?? 'media'} link`}
                    hint="A public https:// link WhatsApp can download, e.g. from your website"
                    error={showErrors ? mediaError : undefined}
                  >
                    {(a) => (
                      <Input
                        {...a}
                        type="url"
                        value={draft.headerMediaUrl}
                        onChange={(e) => update({ headerMediaUrl: e.target.value })}
                      />
                    )}
                  </FormField>
                )}
                <VariableMapper
                  variables={variables}
                  mapping={draft.variableMapping}
                  onChange={(variableMapping) => update({ variableMapping })}
                  showErrors={showErrors}
                />
              </CardContent>
            </>
          )}

          {step === 3 && validation && <Review validation={validation} />}

          <CardContent className="flex flex-wrap items-center gap-2 border-t pt-4">
            {step > 0 && (
              <Button variant="outline" onClick={() => setStep(step - 1)} disabled={busy}>
                Back
              </Button>
            )}
            {step < 3 && (
              <Button onClick={next} loading={busy}>
                {step === 2 ? 'Save and check' : 'Next'}
              </Button>
            )}
            {step === 3 && validation && (
              <>
                {isAdmin ? (
                  <>
                    <Button
                      onClick={() => setConfirming(true)}
                      disabled={!validation.canSend || !emailVerified || busy}
                    >
                      <Send aria-hidden /> Send now
                    </Button>
                    <span className="flex items-center gap-2">
                      <Input
                        type="datetime-local"
                        aria-label="Schedule for"
                        className="w-56"
                        value={scheduledAt}
                        onChange={(e) => setScheduledAt(e.target.value)}
                      />
                      <Button
                        variant="outline"
                        onClick={schedule}
                        disabled={!validation.canSend || !emailVerified || !scheduledAt || busy}
                      >
                        Schedule
                      </Button>
                    </span>
                    {!emailVerified && (
                      <p className="w-full text-sm text-muted-foreground">
                        Verify your email to send or schedule. Use the link we emailed you.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Saved as a draft. Ask an admin to send or schedule it.
                  </p>
                )}
                <Button variant="ghost" asChild>
                  <Link href={`/campaigns/${savedId}`}>Save draft and exit</Link>
                </Button>
              </>
            )}
            {error && (
              <p role="alert" className="w-full text-sm text-destructive">
                {error}
              </p>
            )}
          </CardContent>
        </Card>

        <div>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">
            Preview {variables.length > 0 && step >= 2 && '(sample contact: Asha Verma)'}
          </h2>
          {preview ? (
            <TemplatePreview rendered={preview} />
          ) : (
            <p className="text-sm text-muted-foreground">Choose a template to see it here.</p>
          )}
        </div>
      </div>

      {validation && (
        <Dialog open={confirming} onOpenChange={(o) => !busy && setConfirming(o)}>
          <DialogContent role="alertdialog">
            <DialogHeader>
              <DialogTitle>
                Send to {formatNumber(validation.audience.eligible)} people now?
              </DialogTitle>
              <DialogDescription>
                Messages start going out right away and cannot be recalled once WhatsApp accepts
                them. Estimated cost: about {formatRupees(validation.estimatedCostPaise)}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>
                Cancel
              </Button>
              <Button loading={busy} onClick={sendNow}>
                Send now
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function Review({ validation: v }: { validation: CampaignValidationDto }) {
  const skipped = SKIP_REASONS.filter((r) => v.audience.skipped[r] > 0);
  return (
    <>
      <CardHeader>
        <CardTitle>Review</CardTitle>
        <CardDescription>
          Checked just now against your contacts and WhatsApp number.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Will receive it</dt>
            <dd className="text-2xl font-semibold">{formatNumber(v.audience.eligible)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">In the audience</dt>
            <dd className="text-2xl font-semibold">{formatNumber(v.audience.total)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Estimated cost</dt>
            <dd className="text-2xl font-semibold">≈ {formatRupees(v.estimatedCostPaise)}</dd>
          </div>
        </dl>
        {skipped.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">Not sent to:</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {skipped.map((r) => (
                <li key={r}>
                  {SKIP_REASON_LABELS[r]}: {formatNumber(v.audience.skipped[r])}
                </li>
              ))}
            </ul>
          </div>
        )}
        {v.tier.limit !== null && (
          <p className="text-sm text-muted-foreground">
            Your number can message {formatNumber(v.tier.limit)} people in 24 hours (
            {formatNumber(v.tier.usedLast24h)} used).
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          The estimate uses Meta’s approximate rates for Indian numbers. Your Meta invoice is final.
        </p>
        {v.errors.length > 0 && (
          <ul role="alert" className="grid gap-2 rounded-md bg-red-50 p-3 text-sm text-red-900">
            {v.errors.map((e) => (
              <li key={e} className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {e}
              </li>
            ))}
          </ul>
        )}
        {v.warnings.length > 0 && (
          <ul className="grid gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-950">
            {v.warnings.map((w) => (
              <li key={w} className="flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                {w}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </>
  );
}
