'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IMPORT_LIMITS,
  commitImportSchema,
  type ContactGroupDto,
  type ContactImportDto,
  type ImportField,
  type ImportIssue,
  type ImportPreviewDto,
} from '@wa/shared';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { toast } from 'sonner';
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
import { FormField } from '@/components/ui/form-field';
import { NativeSelect } from '@/components/ui/select';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/format';
import { handleFormError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { ConsentFields } from './consent-fields';

const FIELD_LABELS: Record<ImportField, string> = {
  phone: 'Phone number',
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email',
  attribute: 'Custom field',
  ignore: "Don't import",
};

const COUNTRIES = [
  ['IN', 'India (+91)'],
  ['AE', 'UAE (+971)'],
  ['SA', 'Saudi Arabia (+966)'],
  ['US', 'USA (+1)'],
  ['GB', 'UK (+44)'],
  ['SG', 'Singapore (+65)'],
  ['NP', 'Nepal (+977)'],
  ['BD', 'Bangladesh (+880)'],
] as const;

const SAMPLE_CSV =
  'Name,Mobile,Email,Course\nAsha Patel,98765 43210,asha@example.com,NEET\nRavi Kumar,+91 91234 56789,,JEE\n';

/** Upload → map columns + declare consent → background processing with live progress. */
export function ImportWizard() {
  const params = useSearchParams();
  const router = useRouter();
  const [preview, setPreview] = useState<ImportPreviewDto | null>(null);
  const importId = params.get('id');

  if (importId) {
    return (
      <ImportProgress
        id={importId}
        onRestart={() => {
          setPreview(null);
          router.replace('/contacts/import');
        }}
      />
    );
  }
  if (preview) {
    return (
      <MappingStep
        preview={preview}
        onBack={() => setPreview(null)}
        onCommitted={(id) => router.replace(`/contacts/import?id=${id}`)}
      />
    );
  }
  return <UploadStep onUploaded={setPreview} />;
}

function UploadStep({ onUploaded }: { onUploaded: (p: ImportPreviewDto) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const upload = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return apiFetch<ImportPreviewDto>('/contacts/imports', { method: 'POST', body });
    },
    onSuccess: onUploaded,
    onError: (err: Error) => toast.error(err.message),
  });

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > IMPORT_LIMITS.maxFileBytes) {
      toast.error('The file is too large (max 5 MB). Split it into smaller files.');
      return;
    }
    upload.mutate(file);
  };

  const sampleHref = `data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Upload a file</CardTitle>
          <CardDescription>
            CSV or Excel (.xlsx), up to 5 MB and {formatNumber(IMPORT_LIMITS.maxRows)} rows. The
            first row should contain column names.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files[0]);
            }}
            className={cn(
              'flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors',
              dragging ? 'border-primary bg-accent/50' : 'border-input',
            )}
          >
            {upload.isPending ? (
              <>
                <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
                <p className="text-sm">Reading your file…</p>
              </>
            ) : (
              <>
                <FileSpreadsheet className="size-8 text-muted-foreground" aria-hidden />
                <p className="text-sm">Drag and drop your file here, or</p>
                <Button onClick={() => inputRef.current?.click()}>
                  <Upload /> Choose file
                </Button>
              </>
            )}
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              aria-label="Choose a CSV or Excel file"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Not sure about the format?{' '}
            <a
              href={sampleHref}
              download="sample-contacts.csv"
              className="text-primary hover:underline"
            >
              Download a sample file
            </a>
            .
          </p>
        </CardContent>
      </Card>
      <RecentImports />
    </div>
  );
}

function RecentImports() {
  const recent = useQuery({
    queryKey: ['imports'],
    queryFn: () => apiFetch<ContactImportDto[]>('/contacts/imports'),
  });
  if (!recent.data?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recent imports</CardTitle>
      </CardHeader>
      <Table>
        <THead>
          <tr>
            <TH>File</TH>
            <TH>Status</TH>
            <TH className="text-right">Added</TH>
            <TH className="hidden text-right sm:table-cell">Problems</TH>
            <TH className="hidden md:table-cell">Date</TH>
          </tr>
        </THead>
        <TBody>
          {recent.data.map((i) => (
            <TR key={i.id}>
              <TD>
                <Link href={`/contacts/import?id=${i.id}`} className="font-medium hover:underline">
                  {i.fileName}
                </Link>
              </TD>
              <TD>
                <StatusBadge status={i.status} />
              </TD>
              <TD className="text-right tabular-nums">{formatNumber(i.createdCount)}</TD>
              <TD className="hidden text-right tabular-nums sm:table-cell">
                {formatNumber(i.invalidCount)}
              </TD>
              <TD className="hidden text-muted-foreground md:table-cell">
                {formatDateTime(i.createdAt)}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}

function StatusBadge({ status }: { status: ContactImportDto['status'] }) {
  const map = {
    uploaded: ['Not started', 'muted'],
    queued: ['Waiting', 'muted'],
    processing: ['Importing', 'default'],
    completed: ['Completed', 'default'],
    failed: ['Failed', 'outline'],
  } as const;
  const [label, variant] = map[status];
  return <Badge variant={variant}>{label}</Badge>;
}

function MappingStep({
  preview,
  onBack,
  onCommitted,
}: {
  preview: ImportPreviewDto;
  onBack: () => void;
  onCommitted: (id: string) => void;
}) {
  const qc = useQueryClient();
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
  });
  const form = useForm({
    resolver: zodResolver(commitImportSchema),
    defaultValues: {
      columnMapping: preview.suggestedMapping,
      defaultCountry: 'IN',
      consent: { status: 'unknown' as const, categories: [] as ('marketing' | 'utility')[] },
      groupId: undefined as string | undefined,
      duplicatePolicy: 'skip' as const,
    },
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = form;

  const onSubmit = handleSubmit(async (v) => {
    try {
      const res = await apiFetch<ContactImportDto>(`/contacts/imports/${preview.id}/commit`, {
        method: 'POST',
        body: { ...v, groupId: v.groupId || undefined },
      });
      void qc.invalidateQueries({ queryKey: ['imports'] });
      onCommitted(res.id);
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  const samples = preview.previewRows.slice(0, 3);

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Match your columns</CardTitle>
            <CardDescription>
              <span className="font-medium text-foreground">{preview.fileName}</span> ·{' '}
              {formatNumber(preview.rowCount)} rows. Tell us what each column contains. Pick exactly
              one phone number column.
            </CardDescription>
          </CardHeader>
          <Table>
            <THead>
              <tr>
                <TH>Column in your file</TH>
                <TH>Example values</TH>
                <TH className="w-48">Import as</TH>
              </tr>
            </THead>
            <TBody>
              {preview.headers.map((h, i) => (
                <TR key={i}>
                  <TD className="font-medium">{h}</TD>
                  <TD className="max-w-64 truncate text-muted-foreground">
                    {samples
                      .map((r) => r[i])
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </TD>
                  <TD>
                    <NativeSelect
                      aria-label={`Import "${h}" as`}
                      {...register(`columnMapping.${i}`)}
                    >
                      {(Object.keys(FIELD_LABELS) as ImportField[]).map((f) => (
                        <option key={f} value={f}>
                          {FIELD_LABELS[f]}
                        </option>
                      ))}
                    </NativeSelect>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {errors.columnMapping && (
            <p role="alert" className="px-6 py-3 text-sm font-medium text-destructive">
              {errors.columnMapping.message ?? errors.columnMapping.root?.message}
            </p>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Import options</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id="defaultCountry"
                label="Numbers without a country code are from"
                error={errors.defaultCountry?.message}
              >
                {(a) => (
                  <NativeSelect {...a} {...register('defaultCountry')}>
                    {COUNTRIES.map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField
                id="groupId"
                label="Add everyone to a group (optional)"
                error={errors.groupId?.message}
              >
                {(a) => (
                  <NativeSelect
                    {...a}
                    {...register('groupId', { setValueAs: (v: string) => v || undefined })}
                  >
                    <option value="">No group</option>
                    {groups.data?.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
            </div>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">
                If a number is already in your contacts
              </legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  value="skip"
                  className="mt-0.5 accent-primary"
                  {...register('duplicatePolicy')}
                />
                Leave the existing contact unchanged
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  value="update"
                  className="mt-0.5 accent-primary"
                  {...register('duplicatePolicy')}
                />
                Update their name, email and custom fields from this file
              </label>
            </fieldset>
            <ConsentFields plural />
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button type="button" variant="outline" onClick={onBack}>
              Choose a different file
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Import {formatNumber(preview.rowCount)} rows
            </Button>
          </CardFooter>
        </Card>
      </form>
    </FormProvider>
  );
}

function ImportProgress({ id, onRestart }: { id: string; onRestart: () => void }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['imports', id],
    queryFn: () => apiFetch<ContactImportDto>(`/contacts/imports/${id}`),
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === 'completed' || s === 'failed' ? false : 1500;
    },
  });
  const imp = query.data;
  const done = imp?.status === 'completed';

  // Refresh contact lists once an import finishes.
  useEffect(() => {
    if (!done) return;
    void qc.invalidateQueries({ queryKey: ['contacts'] });
    void qc.invalidateQueries({ queryKey: ['groups'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['imports'], exact: true });
  }, [done, qc]);

  if (query.isError) {
    return (
      <Card className="p-8 text-center">
        <p className="font-medium">{query.error.message}</p>
        <Button variant="link" onClick={onRestart}>
          Start a new import
        </Button>
      </Card>
    );
  }
  if (!imp) return <Card className="h-40 animate-pulse" aria-busy="true" />;

  const pct = imp.rowCount ? Math.round((imp.processedCount / imp.rowCount) * 100) : 0;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {imp.status === 'failed' ? (
              <AlertTriangle className="size-5 text-destructive" aria-hidden />
            ) : done ? (
              <CheckCircle2 className="size-5 text-primary" aria-hidden />
            ) : (
              <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
            )}
            {imp.status === 'failed'
              ? 'Import failed'
              : done
                ? 'Import complete'
                : 'Importing contacts…'}
          </CardTitle>
          <CardDescription>
            {imp.fileName} · {formatNumber(imp.rowCount)} rows
            {!done &&
              imp.status !== 'failed' &&
              ' · You can leave this page; the import continues in the background.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {imp.status === 'failed' && (
            <p className="text-sm text-destructive">{imp.failureReason}</p>
          )}
          {!done && imp.status !== 'failed' && (
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Import progress"
            >
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
          )}
          {done && (
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Added" value={imp.createdCount} tone="good" />
              <Stat label="Updated" value={imp.updatedCount} />
              <Stat label="Skipped" value={imp.skippedCount} hint="Duplicates or already saved" />
              <Stat
                label="Invalid"
                value={imp.invalidCount}
                tone={imp.invalidCount ? 'bad' : undefined}
              />
            </dl>
          )}
        </CardContent>
        {(done || imp.status === 'failed') && (
          <CardFooter className="gap-2">
            <Button asChild>
              <Link href="/contacts">View contacts</Link>
            </Button>
            <Button variant="outline" onClick={onRestart}>
              Import another file
            </Button>
          </CardFooter>
        )}
      </Card>
      {done && imp.issues.length > 0 && <IssuesTable issues={imp.issues} />}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: 'good' | 'bad';
}) {
  return (
    <div className="rounded-md border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'text-2xl font-semibold tabular-nums',
          tone === 'good' && 'text-primary',
          tone === 'bad' && 'text-destructive',
        )}
      >
        {formatNumber(value)}
      </dd>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const KIND_LABEL: Record<ImportIssue['kind'], string> = {
  invalid: 'Not imported',
  duplicate: 'Duplicate',
  skipped: 'Skipped',
  warning: 'Note',
};

function IssuesTable({ issues }: { issues: ImportIssue[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Rows that need attention</CardTitle>
        <CardDescription>
          Fix these in your file and import it again. Row numbers match your spreadsheet.
        </CardDescription>
      </CardHeader>
      <Table>
        <THead>
          <tr>
            <TH className="w-16">Row</TH>
            <TH>Value</TH>
            <TH>Reason</TH>
            <TH className="hidden sm:table-cell">Result</TH>
          </tr>
        </THead>
        <TBody>
          {issues.map((i) => (
            <TR key={`${i.row}-${i.kind}`}>
              <TD className="tabular-nums">{i.row}</TD>
              <TD className="max-w-48 truncate font-mono text-xs">
                {i.value || <span className="text-muted-foreground">(empty)</span>}
              </TD>
              <TD>{i.reason}</TD>
              <TD className="hidden sm:table-cell">
                <Badge variant={i.kind === 'invalid' ? 'outline' : 'muted'}>
                  {KIND_LABEL[i.kind]}
                </Badge>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {issues.length >= 1000 && (
        <p className="px-6 py-3 text-xs text-muted-foreground">
          Showing the first 1,000 rows with problems.
        </p>
      )}
    </Card>
  );
}
