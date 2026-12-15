'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CONSENT_CATEGORIES,
  CONSENT_CATEGORY_LABELS,
  CONSENT_STATUSES,
  CONSENT_STATUS_LABELS,
  type ContactDto,
  type ContactGroupDto,
  type Paginated,
} from '@wa/shared';
import { Download, FolderMinus, FolderPlus, Search, Upload, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch, qs } from '@/lib/api';
import { contactName, formatDate, formatPhone } from '@/lib/format';
import { ConsentBadge } from './consent-badge';

const PAGE_SIZE = 25;

function useFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const filters = {
    q: params.get('q') ?? '',
    marketingConsent: params.get('marketingConsent') ?? '',
    utilityConsent: params.get('utilityConsent') ?? '',
    groupId: params.get('groupId') ?? '',
    page: Number(params.get('page') ?? '1') || 1,
  };
  const set = (patch: Partial<typeof filters>) => {
    const next = { ...filters, page: 1, ...patch };
    router.replace(`/contacts${qs({ ...next, page: next.page > 1 ? next.page : undefined })}`, {
      scroll: false,
    });
  };
  return [filters, set] as const;
}

export function ContactsTable() {
  const router = useRouter();
  const qc = useQueryClient();
  const [filters, setFilters] = useFilters();
  const [search, setSearch] = useState(filters.q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupDialog, setGroupDialog] = useState(false);

  // Debounce search → URL.
  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => setFilters({ q: search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = { ...filters, pageSize: PAGE_SIZE };
  const contacts = useQuery({
    queryKey: ['contacts', query],
    queryFn: () => apiFetch<Paginated<ContactDto>>(`/contacts${qs(query)}`),
    placeholderData: keepPreviousData,
  });
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
  });
  const activeGroup = groups.data?.find((g) => g.id === filters.groupId);

  // Selection is per page; clear it whenever the visible rows change.
  const rows = useMemo(() => contacts.data?.data ?? [], [contacts.data]);
  useEffect(() => setSelected(new Set()), [rows]);
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const removeFromGroup = useMutation({
    mutationFn: () =>
      apiFetch<{ removed: number }>(`/contact-groups/${filters.groupId}/members/remove`, {
        method: 'POST',
        body: { contactIds: [...selected] },
      }),
    onSuccess: (r) => {
      toast.success(`Removed ${r.removed} from ${activeGroup?.name ?? 'group'}`);
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['groups'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const exportCsv = async () => {
    // Make sure the session is fresh so the download isn't an error page.
    await apiFetch('/auth/me').catch(() => undefined);
    const { page: _page, ...f } = filters;
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API file download, not a page
    window.location.href = `/api/v1/contacts/export${qs(f)}`;
  };

  const hasFilters = Boolean(
    filters.q || filters.marketingConsent || filters.utilityConsent || filters.groupId,
  );
  const total = contacts.data?.meta.total ?? 0;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <div className="relative min-w-48 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            placeholder="Search name, phone or email"
            aria-label="Search contacts"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {CONSENT_CATEGORIES.map((cat) => {
          const key = `${cat}Consent` as const;
          return (
            <NativeSelect
              key={cat}
              aria-label={`Filter by ${cat} consent`}
              className="w-auto"
              value={filters[key]}
              onChange={(e) => setFilters({ [key]: e.target.value })}
            >
              <option value="">{CONSENT_CATEGORY_LABELS[cat]}: any</option>
              {CONSENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {CONSENT_CATEGORY_LABELS[cat]}: {CONSENT_STATUS_LABELS[s].toLowerCase()}
                </option>
              ))}
            </NativeSelect>
          );
        })}
        <NativeSelect
          aria-label="Filter by group"
          className="w-auto"
          value={filters.groupId}
          onChange={(e) => setFilters({ groupId: e.target.value })}
        >
          <option value="">All groups</option>
          {groups.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </NativeSelect>
        <Button variant="outline" onClick={() => void exportCsv()} disabled={total === 0}>
          <Download /> Export
        </Button>
      </div>

      {selected.size > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 border-b bg-accent/40 px-3 py-2 text-sm"
          role="region"
          aria-label="Bulk actions"
        >
          <span className="font-medium">{selected.size} selected</span>
          <Button size="sm" variant="outline" onClick={() => setGroupDialog(true)}>
            <FolderPlus /> Add to group
          </Button>
          {activeGroup && (
            <Button
              size="sm"
              variant="outline"
              loading={removeFromGroup.isPending}
              onClick={() => removeFromGroup.mutate()}
            >
              <FolderMinus /> Remove from {activeGroup.name}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {contacts.isPending ? (
        <div className="grid gap-2 p-4" aria-busy="true" aria-label="Loading contacts">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      ) : contacts.isError ? (
        <p role="alert" className="p-6 text-sm text-destructive">
          {contacts.error.message}
        </p>
      ) : rows.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={Search}
            title="No matching contacts"
            description="Try a different search or clear the filters."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setSearch('');
                  setFilters({ q: '', marketingConsent: '', utilityConsent: '', groupId: '' });
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Users}
            title="No contacts yet"
            description="Import a CSV or Excel file, or add contacts one by one. Record consent so you can message them."
            action={
              <Button asChild variant="outline">
                <Link href="/contacts/import">
                  <Upload /> Import contacts
                </Link>
              </Button>
            }
          />
        )
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                <TH className="w-10">
                  <Checkbox
                    aria-label="Select all on this page"
                    checked={allSelected}
                    onChange={() =>
                      setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))
                    }
                  />
                </TH>
                <TH>Name</TH>
                <TH>Phone</TH>
                <TH>Consent</TH>
                <TH className="hidden md:table-cell">Groups</TH>
                <TH className="hidden sm:table-cell">Added</TH>
              </tr>
            </THead>
            <TBody>
              {rows.map((c) => (
                <TR
                  key={c.id}
                  className="cursor-pointer"
                  onClick={() => router.push(`/contacts/${c.id}`)}
                >
                  <TD onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      aria-label={`Select ${contactName(c) || c.phone}`}
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                  </TD>
                  <TD className="font-medium">
                    <Link
                      href={`/contacts/${c.id}`}
                      className="hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {contactName(c) || <span className="text-muted-foreground">No name</span>}
                    </Link>
                  </TD>
                  <TD className="whitespace-nowrap tabular-nums">{formatPhone(c.phone)}</TD>
                  <TD>
                    <div className="flex flex-col items-start gap-1">
                      {CONSENT_CATEGORIES.map((cat) => (
                        <ConsentBadge key={cat} category={cat} status={c.consent[cat].status} />
                      ))}
                    </div>
                  </TD>
                  <TD className="hidden md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {c.groups.slice(0, 2).map((g) => (
                        <Badge key={g.id} variant="muted">
                          {g.name}
                        </Badge>
                      ))}
                      {c.groups.length > 2 && (
                        <Badge variant="outline">+{c.groups.length - 2}</Badge>
                      )}
                    </div>
                  </TD>
                  <TD className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                    {formatDate(c.createdAt)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination
            page={filters.page}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={(page) => setFilters({ ...filters, page })}
          />
        </>
      )}

      <AddToGroupDialog
        open={groupDialog}
        onOpenChange={setGroupDialog}
        contactIds={[...selected]}
        groups={groups.data ?? []}
        onDone={() => setSelected(new Set())}
      />
    </Card>
  );
}

function AddToGroupDialog({
  open,
  onOpenChange,
  contactIds,
  groups,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  contactIds: string[];
  groups: ContactGroupDto[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [groupId, setGroupId] = useState('');
  const add = useMutation({
    mutationFn: () =>
      apiFetch<{ added: number }>(`/contact-groups/${groupId}/members`, {
        method: 'POST',
        body: { contactIds },
      }),
    onSuccess: (r) => {
      const name = groups.find((g) => g.id === groupId)?.name;
      toast.success(r.added === 0 ? `Already in ${name}` : `Added ${r.added} to ${name}`);
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['groups'] });
      onOpenChange(false);
      onDone();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add {contactIds.length} to a group</DialogTitle>
          <DialogDescription>Contacts can belong to several groups.</DialogDescription>
        </DialogHeader>
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            You have no groups yet.{' '}
            <Link href="/contact-groups" className="text-primary hover:underline">
              Create one
            </Link>
            .
          </p>
        ) : (
          <NativeSelect
            aria-label="Group"
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
          >
            <option value="" disabled>
              Choose a group…
            </option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.memberCount})
              </option>
            ))}
          </NativeSelect>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!groupId} loading={add.isPending} onClick={() => add.mutate()}>
            Add to group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
