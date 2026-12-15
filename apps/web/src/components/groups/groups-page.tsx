'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { contactGroupSchema, type ContactGroupDto } from '@wa/shared';
import { Pencil, Plus, Trash2, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/api';
import { formatDate, formatNumber } from '@/lib/format';
import { handleFormError } from '@/lib/form-errors';

export function GroupsPage() {
  const qc = useQueryClient();
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
  });
  const [editing, setEditing] = useState<ContactGroupDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ContactGroupDto | null>(null);

  const remove = async () => {
    if (!deleting) return;
    try {
      await apiFetch(`/contact-groups/${deleting.id}`, { method: 'DELETE' });
      toast.success(`Deleted "${deleting.name}"`);
      void qc.invalidateQueries({ queryKey: ['groups'] });
      void qc.invalidateQueries({ queryKey: ['contacts'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete');
    }
  };

  return (
    <>
      <PageHeader
        title="Contact Groups"
        description="Organise contacts, e.g. by batch, locality or customer type, and send campaigns to a group."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus /> New group
          </Button>
        }
      />
      <Card className="max-w-4xl">
        {groups.isPending ? (
          <div className="grid gap-2 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : groups.isError ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {groups.error.message}
          </p>
        ) : groups.data.length === 0 ? (
          <EmptyState
            icon={UsersRound}
            title="No groups yet"
            description="Create a group like “Morning batch” or “VIP customers”, then add contacts from the contacts list."
            action={
              <Button variant="outline" onClick={() => setEditing('new')}>
                <Plus /> New group
              </Button>
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Name</TH>
                <TH className="text-right">Contacts</TH>
                <TH className="hidden sm:table-cell">Created</TH>
                <TH className="w-24">
                  <span className="sr-only">Actions</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {groups.data.map((g) => (
                <TR key={g.id}>
                  <TD>
                    <Link
                      href={`/contacts?groupId=${g.id}`}
                      className="font-medium hover:underline"
                    >
                      {g.name}
                    </Link>
                    {g.description && (
                      <p className="text-xs text-muted-foreground">{g.description}</p>
                    )}
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(g.memberCount)}</TD>
                  <TD className="hidden text-muted-foreground sm:table-cell">
                    {formatDate(g.createdAt)}
                  </TD>
                  <TD>
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${g.name}`}
                        onClick={() => setEditing(g)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${g.name}`}
                        onClick={() => setDeleting(g)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {editing && (
        <GroupDialog group={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.name}"?`}
        description="The group is removed, but its contacts are kept."
        onConfirm={remove}
      />
    </>
  );
}

function GroupDialog({ group, onClose }: { group: ContactGroupDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(contactGroupSchema),
    defaultValues: { name: group?.name ?? '', description: group?.description ?? '' },
  });
  const save = useMutation({
    mutationFn: (body: unknown) =>
      group
        ? apiFetch<ContactGroupDto>(`/contact-groups/${group.id}`, { method: 'PATCH', body })
        : apiFetch<ContactGroupDto>('/contact-groups', { method: 'POST', body }),
    onSuccess: (g) => {
      void qc.invalidateQueries({ queryKey: ['groups'] });
      toast.success(group ? 'Group saved' : `Created "${g.name}"`);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{group ? 'Edit group' : 'New group'}</DialogTitle>
          <DialogDescription>Add contacts to the group from the contacts list.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={handleSubmit(async (v) => {
            try {
              await save.mutateAsync(v);
            } catch (err) {
              handleFormError(err, setError);
            }
          })}
        >
          <FormField id="name" label="Name" error={errors.name?.message}>
            {(a) => (
              <Input autoFocus placeholder="e.g. Morning batch" {...a} {...register('name')} />
            )}
          </FormField>
          <FormField
            id="description"
            label="Description (optional)"
            error={errors.description?.message}
          >
            {(a) => <Textarea rows={2} {...a} {...register('description')} />}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {group ? 'Save' : 'Create group'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
