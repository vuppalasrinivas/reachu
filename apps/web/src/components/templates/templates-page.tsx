'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_CATEGORY_LABELS,
  TEMPLATE_STATUSES,
  TEMPLATE_STATUS_LABELS,
  type DeleteTemplatesResultDto,
  type MessageTemplateDto,
} from '@wa/shared';
import { ExternalLink, FileText, Plus, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { SimulatedBadge } from '@/components/whatsapp/badges';
import { useWhatsAppAccounts } from '@/components/whatsapp/use-whatsapp-accounts';
import { apiFetch, qs } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { CategoryBadge, TemplateStatusBadge, languageLabel } from './template-badges';

export function TemplatesPage() {
  const params = useSearchParams();
  const { session } = useSession();
  const { config, accounts, syncing, sync } = useWhatsAppAccounts();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [category, setCategory] = useState('');
  const accountId = params.get('accountId') ?? '';
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = {
    q: q || undefined,
    status: status || undefined,
    category: category || undefined,
    accountId: accountId || undefined,
  };
  const templates = useQuery({
    queryKey: ['templates', filters],
    queryFn: () => apiFetch<MessageTemplateDto[]>(`/templates${qs(filters)}`),
    placeholderData: keepPreviousData,
  });

  const active = (accounts.data ?? []).filter((a) => a.status !== 'disconnected');
  const syncable = active.filter((a) => a.status === 'connected' || a.status === 'error');
  const multipleNumbers = active.length > 1;
  // Wati numbers get their templates from Wati.
  const canCreate = session.role !== 'member' && active.some((a) => a.provider !== 'wati');
  const list = useMemo(() => templates.data ?? [], [templates.data]);
  const canDelete = session.role !== 'member';
  // Templates already deleted in Meta can't be selected; selection resets when the list changes.
  const deletable = list.filter((t) => t.status !== 'deleted');
  useEffect(() => setSelected(new Set()), [list]);
  const allSelected = deletable.length > 0 && deletable.every((t) => selected.has(t.id));
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const deleteSelected = async () => {
    try {
      const r = await apiFetch<DeleteTemplatesResultDto>('/templates/delete', {
        method: 'POST',
        body: { ids: [...selected] },
      });
      if (r.deleted) toast.success(`Deleted ${r.deleted} template${r.deleted === 1 ? '' : 's'}`);
      if (r.removedLocally) {
        toast.message(
          `${r.removedLocally} removed from Reachu only (Wati or disconnected number). They still exist in Wati / WhatsApp; delete them there too if you no longer need them.`,
        );
      }
      if (r.failed.length) {
        toast.error(
          `${r.failed.length} not deleted: ${r.failed.map((f) => `${f.name} (${f.reason})`).join('; ')}`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the templates');
    } finally {
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    }
  };
  const filtered = Boolean(q || status || category);

  const actions = (
    <div className="flex flex-wrap gap-2">
      {config.data?.provider === 'meta' && (
        <Button variant="outline" asChild>
          <a
            href="https://business.facebook.com/wa/manage/message-templates/"
            target="_blank"
            rel="noreferrer"
          >
            Create in WhatsApp Manager <ExternalLink aria-hidden />
          </a>
        </Button>
      )}
      {syncable.length > 0 && (
        <Button
          variant={canCreate ? 'outline' : 'default'}
          onClick={() => syncable.forEach((a) => void sync(a.id))}
          disabled={syncing}
        >
          <RefreshCw className={syncing ? 'animate-spin' : undefined} aria-hidden />
          {syncing ? 'Syncing…' : 'Sync from WhatsApp'}
        </Button>
      )}
      {canCreate && (
        <Button asChild>
          <Link href="/templates/new">
            <Plus aria-hidden /> Create template
          </Link>
        </Button>
      )}
    </div>
  );

  if (accounts.isSuccess && active.length === 0 && !templates.data?.length) {
    return (
      <>
        <PageHeader title="Message Templates" />
        <Card>
          <EmptyState
            icon={Smartphone}
            title="Connect WhatsApp to see your templates"
            description="Business-initiated WhatsApp messages must use a template approved by Meta. Connect your number and your templates sync here automatically."
            action={
              <Button asChild>
                <Link href="/whatsapp-accounts">Connect WhatsApp</Link>
              </Button>
            }
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Message Templates"
        description="Create templates here or in WhatsApp Manager; Meta reviews each one. Sync to bring in new ones and status changes."
        actions={actions}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          type="search"
          placeholder="Search by name"
          aria-label="Search templates"
          className="w-60"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <NativeSelect
          aria-label="Status"
          className="w-44"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {TEMPLATE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {TEMPLATE_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Category"
          className="w-44"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {TEMPLATE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {TEMPLATE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </NativeSelect>
        {accountId && (
          <Button variant="ghost" asChild>
            <Link href="/templates">Show all numbers</Link>
          </Button>
        )}
      </div>

      {templates.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load templates: {templates.error.message}
        </p>
      )}

      <Card>
        {canDelete && selected.size > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 border-b bg-accent/40 px-3 py-2 text-sm"
            role="region"
            aria-label="Bulk actions"
          >
            <span className="font-medium">{selected.size} selected</span>
            <Button size="sm" variant="outline" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden /> Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}
        {templates.isPending ? (
          <div className="grid gap-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={
              filtered
                ? 'No templates match these filters'
                : syncing
                  ? 'Syncing templates…'
                  : 'No templates yet'
            }
            description={
              filtered
                ? 'Try a different search or clear the filters.'
                : 'Create a template here or in WhatsApp Manager. Once Meta reviews it, sync to see the decision.'
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                {canDelete && (
                  <TH className="w-10">
                    <Checkbox
                      aria-label="Select all templates"
                      checked={allSelected}
                      disabled={deletable.length === 0}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(deletable.map((t) => t.id)))
                      }
                    />
                  </TH>
                )}
                <TH>Template</TH>
                <TH>Category</TH>
                <TH>Status</TH>
                <TH className="text-right">Variables</TH>
                {multipleNumbers && <TH>Number</TH>}
                <TH>Last synced</TH>
              </TR>
            </THead>
            <TBody>
              {list.map((t) => (
                <TR key={t.id}>
                  {canDelete && (
                    <TD>
                      <Checkbox
                        aria-label={`Select ${t.name} (${languageLabel(t.language)})`}
                        checked={selected.has(t.id)}
                        disabled={t.status === 'deleted'}
                        onChange={() => toggle(t.id)}
                      />
                    </TD>
                  )}
                  <TD>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/templates/${t.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {t.name}
                      </Link>
                      {t.isSimulated && <SimulatedBadge />}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {languageLabel(t.language)}
                    </span>
                  </TD>
                  <TD>
                    <CategoryBadge category={t.category} />
                  </TD>
                  <TD>
                    <TemplateStatusBadge status={t.status} />
                  </TD>
                  <TD className="text-right tabular-nums">{t.variables.length}</TD>
                  {multipleNumbers && <TD className="whitespace-nowrap">{t.displayPhoneNumber}</TD>}
                  <TD className="whitespace-nowrap text-muted-foreground">
                    {formatDateTime(t.lastSyncedAt)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${selected.size} template${selected.size === 1 ? '' : 's'}?`}
        description={
          <>
            They are deleted in WhatsApp too and can no longer be used in campaigns. Meta won't let
            you reuse a deleted template's name for 30 days. Templates of Wati or disconnected
            numbers are only removed from Reachu. Templates used by a scheduled or running campaign
            are kept. Past campaigns keep their history.
          </>
        }
        onConfirm={deleteSelected}
      />
    </>
  );
}
