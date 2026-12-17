'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { WhatsAppAccountDto } from '@wa/shared';
import {
  AlertTriangle,
  FlaskConical,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unplug,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { AddTemplateDialog } from './add-template-dialog';
import { AccountStatusBadge, SimulatedBadge, qualityLabel, tierLabel } from './badges';
import { ConnectManualDialog } from './connect-manual-dialog';
import { ConnectWatiDialog } from './connect-wati-dialog';
import { EmbeddedSignupButton } from './embedded-signup-button';
import { OwnAppWebhook } from './own-app-webhook';
import { useWhatsAppAccounts } from './use-whatsapp-accounts';

const WEEK_MS = 7 * 86_400_000;

export function WhatsAppAccountsPage() {
  const qc = useQueryClient();
  const { session } = useSession();
  const isAdmin = session.role === 'owner' || session.role === 'admin';
  const { config, accounts, syncing, sync, trackSync } = useWhatsAppAccounts();
  const [manualOpen, setManualOpen] = useState(false);
  const [watiOpen, setWatiOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState<WhatsAppAccountDto | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [addingTemplateTo, setAddingTemplateTo] = useState<string | null>(null);
  const demo = config.data?.provider === 'mock';

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['wa-accounts'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const onConnected = () => {
    refresh();
    trackSync();
  };

  const verify = async (a: WhatsAppAccountDto) => {
    setVerifying(a.id);
    try {
      const res = await apiFetch<WhatsAppAccountDto>(`/whatsapp/accounts/${a.id}/verify`, {
        method: 'POST',
      });
      if (res.status === 'connected') toast.success('Connection is working');
      else toast.error(res.lastError ?? 'This number needs attention');
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not check the connection');
    } finally {
      setVerifying(null);
    }
  };

  const disconnect = async () => {
    if (!disconnecting) return;
    try {
      await apiFetch(`/whatsapp/accounts/${disconnecting.id}`, { method: 'DELETE' });
      toast.success(`Disconnected ${disconnecting.displayPhoneNumber}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not disconnect');
    }
  };

  const connectButtons = isAdmin && config.data && (
    <div className="flex flex-wrap gap-2">
      {config.data.embeddedSignup && (
        <EmbeddedSignupButton config={config.data.embeddedSignup} onConnected={onConnected} />
      )}
      <Button
        variant={config.data.embeddedSignup ? 'outline' : 'default'}
        onClick={() => setManualOpen(true)}
      >
        {demo ? 'Connect a demo number' : 'Connect with access token'}
      </Button>
      <Button variant="outline" onClick={() => setWatiOpen(true)}>
        Connect with Wati
      </Button>
    </div>
  );
  const list = accounts.data ?? [];

  return (
    <>
      <PageHeader
        title="WhatsApp Accounts"
        description="Connect your WhatsApp Business number to sync templates and send campaigns."
        actions={list.length > 0 ? connectButtons : undefined}
      />

      {demo && (
        <div
          role="note"
          className="mb-6 flex gap-3 rounded-lg border border-dashed border-amber-400 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <strong>Demo mode.</strong> &ldquo;Connect a demo number&rdquo; adds a simulated number
            with sample templates (marked &ldquo;Simulated&rdquo;) that never reaches WhatsApp.
            Accounts connected with Wati are real. An administrator can enable direct Meta Cloud API
            connections by setting <code>WHATSAPP_PROVIDER=meta</code>.
          </p>
        </div>
      )}

      {accounts.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load accounts: {accounts.error.message}
        </p>
      )}

      {accounts.isPending ? (
        <Skeleton className="h-56 max-w-xl" />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={Smartphone}
            title="Connect your WhatsApp Business number"
            description={
              isAdmin
                ? 'You need a number on the WhatsApp Business Platform (Cloud API). Your templates will sync automatically once connected.'
                : 'Ask your business owner or an admin to connect your WhatsApp number.'
            }
            action={connectButtons}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((a) => (
            <AccountCard
              key={a.id}
              account={a}
              isAdmin={isAdmin}
              syncing={syncing}
              verifying={verifying === a.id}
              onSync={() => void sync(a.id)}
              onVerify={() => void verify(a)}
              onDisconnect={() => setDisconnecting(a)}
              onAddTemplate={() => setAddingTemplateTo(a.id)}
            />
          ))}
        </div>
      )}

      <ConnectManualDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        demo={demo}
        onConnected={onConnected}
      />
      <ConnectWatiDialog open={watiOpen} onOpenChange={setWatiOpen} onConnected={onConnected} />
      {addingTemplateTo && (
        <AddTemplateDialog
          accountId={addingTemplateTo}
          open
          onOpenChange={(o) => !o && setAddingTemplateTo(null)}
          onAdded={() => {
            refresh();
            void qc.invalidateQueries({ queryKey: ['templates'] });
          }}
        />
      )}
      <ConfirmDialog
        open={disconnecting !== null}
        onOpenChange={(o) => !o && setDisconnecting(null)}
        title={`Disconnect ${disconnecting?.displayPhoneNumber ?? 'this number'}?`}
        description="The stored access token is deleted and campaigns can no longer be sent from this number. Templates and history are kept. You can connect it again later."
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      />
    </>
  );
}

function AccountCard({
  account: a,
  isAdmin,
  syncing,
  verifying,
  onSync,
  onVerify,
  onDisconnect,
  onAddTemplate,
}: {
  account: WhatsAppAccountDto;
  isAdmin: boolean;
  syncing: boolean;
  verifying: boolean;
  onSync: () => void;
  onVerify: () => void;
  onDisconnect: () => void;
  onAddTemplate: () => void;
}) {
  const disconnected = a.status === 'disconnected';
  const expiresSoon = a.tokenExpiresAt && Date.parse(a.tokenExpiresAt) - Date.now() < WEEK_MS;
  const wati = a.provider === 'wati';
  const rows: [string, React.ReactNode][] = [
    [
      'Connected via',
      wati
        ? 'Wati'
        : a.isSimulated
          ? 'Simulated (demo)'
          : a.ownApp
            ? 'Meta Cloud API (your own app)'
            : 'Meta Cloud API',
    ],
    ...(wati
      ? []
      : ([
          ['Quality rating', qualityLabel(a.qualityRating)],
          ['Messaging limit', tierLabel(a.messagingLimitTier)],
        ] as [string, React.ReactNode][])),
    [
      'Templates',
      a.templateCount > 0 ? (
        <Link href={`/templates?accountId=${a.id}`} className="text-primary hover:underline">
          {formatNumber(a.templateCount)}
        </Link>
      ) : (
        '0'
      ),
    ],
    [
      'Templates synced',
      a.templatesNotListable
        ? 'Not available (added by hand)'
        : a.templatesSyncedAt
          ? formatDateTime(a.templatesSyncedAt)
          : 'Not yet',
    ],
    [
      wati ? 'API key' : 'Access token',
      a.tokenExpiresAt
        ? `Expires ${formatDate(a.tokenExpiresAt)}`
        : disconnected
          ? 'Removed'
          : 'Does not expire',
    ],
    ...((wati
      ? [
          ['Wati workspace', <code key="w">{a.wabaId}</code>],
          ['API host', <code key="h">{a.apiHost}</code>],
        ]
      : [
          ['WABA ID', <code key="w">{a.wabaId}</code>],
          ['Phone number ID', <code key="p">{a.phoneNumberId}</code>],
        ]) as [string, React.ReactNode][]),
  ];

  return (
    <Card className={disconnected ? 'opacity-75' : undefined}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-xl">{a.displayPhoneNumber}</CardTitle>
          <AccountStatusBadge status={a.status} />
          {a.isSimulated && <SimulatedBadge />}
          {wati && <Badge variant="outline">via Wati</Badge>}
        </div>
        <CardDescription className="flex items-center gap-1.5">
          {a.verifiedName && <ShieldCheck className="size-3.5" aria-hidden />}
          {a.verifiedName ?? 'Display name not set'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {a.lastError && (
          <p role="alert" className="flex gap-2 rounded-md bg-red-50 p-3 text-sm text-red-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {a.lastError}
              {a.status === 'token_expired' &&
                isAdmin &&
                (wati
                  ? ' Connect again with a current Wati API key.'
                  : ' Connect the number again with a new token.')}
            </span>
          </p>
        )}
        {a.templatesNotListable && !disconnected && (
          <p className="rounded-md bg-sky-50 p-3 text-sm text-sky-950">
            WhatsApp doesn’t list templates for this number (Meta’s developer test numbers can send
            but not share their templates).{' '}
            {isAdmin
              ? 'Add the templates you want to use by hand, starting with hello_world.'
              : 'Ask an admin to add the templates you want to use.'}
          </p>
        )}
        {expiresSoon && !disconnected && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            The access token expires soon. Reconnect with a system-user token that does not expire.
          </p>
        )}
        {a.ownApp && isAdmin && !disconnected && <OwnAppWebhook ownApp={a.ownApp} />}
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 truncate">{v}</dd>
            </div>
          ))}
        </dl>
        {disconnected ? (
          <p className="text-sm text-muted-foreground">
            Disconnected{isAdmin ? '. Connect it again with a new access token to reuse it.' : '.'}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onSync}
              disabled={syncing || a.status === 'token_expired'}
            >
              <RefreshCw className={syncing ? 'animate-spin' : undefined} aria-hidden />
              {syncing ? 'Syncing…' : 'Sync templates'}
            </Button>
            {isAdmin && (
              <>
                {a.templatesNotListable && (
                  <Button size="sm" onClick={onAddTemplate}>
                    <Plus aria-hidden /> Add template
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={onVerify} disabled={verifying}>
                  {verifying ? 'Checking…' : 'Check connection'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={onDisconnect}
                >
                  <Unplug aria-hidden /> Disconnect
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
