'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ROLE_RANK,
  inviteMemberSchema,
  type AssignableRole,
  type BusinessMemberDto,
  type InviteMemberInput,
  type TeamDto,
} from '@wa/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useSession } from '@/components/app/session-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, apiFetch } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';

const TEAM_KEY = ['team'];

const ROLE_HELP: Record<AssignableRole, string> = {
  admin:
    'Admins send campaigns, connect WhatsApp numbers, manage templates and invite members. Only the owner manages the paid plan.',
  member: 'Members manage contacts and prepare campaigns; an admin sends them.',
};

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

export function TeamCard() {
  const { session } = useSession();
  const myRank = ROLE_RANK[session.role];
  const isOwner = session.role === 'owner';
  const canInvite = myRank >= ROLE_RANK.admin;
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<BusinessMemberDto | null>(null);

  const team = useQuery({
    queryKey: TEAM_KEY,
    queryFn: () => apiFetch<TeamDto>('/team'),
  });
  const update = (data: TeamDto) => queryClient.setQueryData(TEAM_KEY, data);

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: AssignableRole }) =>
      apiFetch<TeamDto>(`/team/members/${id}`, { method: 'PATCH', body: { role } }),
    onSuccess: (data) => {
      update(data);
      toast.success('Role updated');
    },
    onError: (err) => toast.error(errorText(err, 'Could not change the role')),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => apiFetch<TeamDto>(`/team/invites/${id}`, { method: 'DELETE' }),
    onSuccess: (data) => {
      update(data);
      toast.success('Invitation cancelled');
    },
    onError: (err) => toast.error(errorText(err, 'Could not cancel the invitation')),
  });

  const removeMember = async (m: BusinessMemberDto) => {
    try {
      update(await apiFetch<TeamDto>(`/team/members/${m.id}`, { method: 'DELETE' }));
      toast.success(`${m.user.fullName} no longer has access`);
    } catch (err) {
      toast.error(errorText(err, 'Could not remove this person'));
    }
  };

  const manageable = (m: BusinessMemberDto) =>
    m.user.id !== session.user.id && ROLE_RANK[m.role] < myRank;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Team members</CardTitle>
        <CardDescription>
          People who can use this business. Invited people get an email link to set up their login.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {team.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorText(team.error, 'Could not load the team')}
          </p>
        )}
        {team.isPending && (
          <div className="grid gap-2" aria-busy="true">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}
        {team.data && (
          <ul className="divide-y" aria-label="Team members">
            {team.data.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {m.user.fullName}
                    {m.user.id === session.user.id && (
                      <span className="text-muted-foreground"> (you)</span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{m.user.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  {isOwner && manageable(m) ? (
                    <NativeSelect
                      aria-label={`Role of ${m.user.fullName}`}
                      className="h-8 w-28"
                      value={m.role}
                      disabled={changeRole.isPending}
                      onChange={(e) =>
                        changeRole.mutate({ id: m.id, role: e.target.value as AssignableRole })
                      }
                    >
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                    </NativeSelect>
                  ) : (
                    <Badge
                      variant={m.role === 'owner' ? 'default' : 'muted'}
                      className="capitalize"
                    >
                      {m.role}
                    </Badge>
                  )}
                  {manageable(m) && (
                    <Button variant="outline" size="sm" onClick={() => setRemoving(m)}>
                      Remove
                    </Button>
                  )}
                </div>
              </li>
            ))}
            {team.data.invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{i.email}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    Invited{i.invitedBy ? ` by ${i.invitedBy}` : ''} · link expires{' '}
                    {new Date(i.expiresAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="muted" className="capitalize">
                    {i.role} · invited
                  </Badge>
                  {canInvite && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate(i.id)}
                    >
                      Cancel invite
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {canInvite && <InviteForm canInviteAdmins={isOwner} onInvited={update} />}
      </CardContent>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.user.fullName ?? 'this person'}?`}
        description="They lose access to this business straight away. You can invite them again later."
        confirmLabel="Remove"
        onConfirm={() => (removing ? removeMember(removing) : undefined)}
      />
    </Card>
  );
}

function InviteForm({
  canInviteAdmins,
  onInvited,
}: {
  canInviteAdmins: boolean;
  onInvited: (team: TeamDto) => void;
}) {
  const {
    register,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<InviteMemberInput>({
    resolver: zodResolver(inviteMemberSchema),
    defaultValues: { email: '', role: 'member' },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      onInvited(await apiFetch<TeamDto>('/team/invites', { method: 'POST', body: values }));
      toast.success(`Invitation sent to ${values.email}`);
      reset();
    } catch (err) {
      handleFormError(err, setError);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-3 border-t pt-4">
      <p className="text-sm font-medium">Invite someone</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-start">
        <FormField id="invite-email" label="Email" error={errors.email?.message}>
          {(a11y) => <Input type="email" autoComplete="off" {...a11y} {...register('email')} />}
        </FormField>
        <FormField id="invite-role" label="Role" error={errors.role?.message}>
          {(a11y) => (
            <NativeSelect {...a11y} {...register('role')}>
              <option value="member">Member</option>
              {canInviteAdmins && <option value="admin">Admin</option>}
            </NativeSelect>
          )}
        </FormField>
        <Button type="submit" loading={isSubmitting} className="sm:mt-6">
          Send invite
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{ROLE_HELP[watch('role')]}</p>
    </form>
  );
}
