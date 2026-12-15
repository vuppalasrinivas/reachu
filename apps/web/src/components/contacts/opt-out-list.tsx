'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addSuppressionSchema, type Paginated, type SuppressionEntryDto } from '@wa/shared';
import { Ban, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch, qs } from '@/lib/api';
import { formatDate, formatPhone } from '@/lib/format';
import { handleFormError } from '@/lib/form-errors';

const REASON_LABELS: Record<SuppressionEntryDto['reason'], string> = {
  manual: 'Added manually',
  opt_out_keyword: 'Replied STOP',
  complaint: 'Complaint',
  invalid_number: 'Invalid number',
};
const PAGE_SIZE = 25;

export function OptOutList() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [toRemove, setToRemove] = useState<SuppressionEntryDto | null>(null);
  const list = useQuery({
    queryKey: ['suppression', page],
    queryFn: () =>
      apiFetch<Paginated<SuppressionEntryDto>>(
        `/suppression-list${qs({ page, pageSize: PAGE_SIZE })}`,
      ),
    placeholderData: keepPreviousData,
  });

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(addSuppressionSchema),
    defaultValues: { phone: '', defaultCountry: 'IN', note: '' },
  });
  const add = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<SuppressionEntryDto>('/suppression-list', { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['suppression'] });
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const remove = async () => {
    if (!toRemove) return;
    try {
      await apiFetch(`/suppression-list/${toRemove.id}`, { method: 'DELETE' });
      toast.success('Removed from the opt-out list');
      void qc.invalidateQueries({ queryKey: ['suppression'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove');
    }
  };

  return (
    <div className="grid max-w-4xl gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Block a number</CardTitle>
          <CardDescription>
            Numbers here never receive campaigns, even if they are imported again. Add anyone who
            asks you to stop messaging them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            noValidate
            className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"
            onSubmit={handleSubmit(async (v) => {
              try {
                await add.mutateAsync(v);
                toast.success('Number added to the opt-out list');
                reset();
              } catch (err) {
                handleFormError(err, setError);
              }
            })}
          >
            <FormField id="phone" label="Mobile number" error={errors.phone?.message}>
              {(a) => <Input type="tel" {...a} {...register('phone')} />}
            </FormField>
            <FormField id="note" label="Note (optional)" error={errors.note?.message}>
              {(a) => (
                <Input placeholder="e.g. Asked to stop on 12 Dec" {...a} {...register('note')} />
              )}
            </FormField>
            <Button type="submit" variant="destructive" loading={add.isPending}>
              <Ban /> Block
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        {list.isPending ? (
          <div className="grid gap-2 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : list.data?.data.length === 0 ? (
          <EmptyState
            icon={Ban}
            title="No opted-out numbers"
            description="When someone asks you to stop messaging them, add their number here."
          />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>Phone</TH>
                  <TH>Reason</TH>
                  <TH className="hidden sm:table-cell">Note</TH>
                  <TH className="hidden sm:table-cell">Added</TH>
                  <TH className="w-12">
                    <span className="sr-only">Actions</span>
                  </TH>
                </tr>
              </THead>
              <TBody>
                {list.data?.data.map((e) => (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap tabular-nums">{formatPhone(e.phone)}</TD>
                    <TD>{REASON_LABELS[e.reason]}</TD>
                    <TD className="hidden max-w-64 truncate text-muted-foreground sm:table-cell">
                      {e.note}
                    </TD>
                    <TD className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                      {formatDate(e.createdAt)}
                    </TD>
                    <TD>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${e.phone} from the opt-out list`}
                        onClick={() => setToRemove(e)}
                      >
                        <Trash2 />
                      </Button>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={list.data?.meta.total ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(toRemove)}
        onOpenChange={(o) => !o && setToRemove(null)}
        title="Remove from the opt-out list?"
        description="Only do this if the person has asked to receive messages again. Their contact stays opted out until you record new consent on it."
        confirmLabel="Remove"
        onConfirm={remove}
      />
    </div>
  );
}
