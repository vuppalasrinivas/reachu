'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WhatsAppAccountDto, WhatsAppConfigDto } from '@wa/shared';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';

const SYNC_TIMEOUT_MS = 30_000;

/**
 * Accounts plus template-sync tracking. Syncs run in the worker, so after queuing one we
 * poll the accounts until `templatesSyncedAt` moves past the moment we asked.
 */
export function useWhatsAppAccounts() {
  const qc = useQueryClient();
  const [syncingSince, setSyncingSince] = useState<number | null>(null);
  const config = useQuery({
    queryKey: ['wa-config'],
    queryFn: () => apiFetch<WhatsAppConfigDto>('/whatsapp/config'),
    staleTime: Infinity,
  });
  const accounts = useQuery({
    queryKey: ['wa-accounts'],
    queryFn: () => apiFetch<WhatsAppAccountDto[]>('/whatsapp/accounts'),
    refetchInterval: syncingSince ? 1500 : false,
  });

  useEffect(() => {
    if (!syncingSince || !accounts.data) return;
    const done = accounts.data.some(
      (a) => a.templatesSyncedAt && Date.parse(a.templatesSyncedAt) >= syncingSince - 1000,
    );
    const failed = accounts.data.some((a) => a.status === 'token_expired' || a.status === 'error');
    if (done || failed || Date.now() - syncingSince > SYNC_TIMEOUT_MS) {
      setSyncingSince(null);
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      if (done) toast.success('Templates are up to date');
      else if (failed) toast.error('Could not sync templates. Check the number’s status.');
      else toast.message('Still syncing in the background. Refresh in a minute.');
    }
  }, [accounts.data, syncingSince, qc]);

  const sync = async (accountId: string) => {
    try {
      await apiFetch(`/whatsapp/accounts/${accountId}/sync-templates`, { method: 'POST' });
      setSyncingSince(Date.now());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start the sync');
    }
  };

  return {
    config,
    accounts,
    syncing: syncingSince !== null,
    sync,
    /** Call after connecting: the API already queued the first sync. */
    trackSync: () => setSyncingSince(Date.now()),
  };
}
