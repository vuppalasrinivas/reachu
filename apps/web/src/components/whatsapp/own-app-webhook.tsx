'use client';

import type { WhatsAppAccountDto } from '@wa/shared';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy. Select the text and copy it instead.');
    }
  };
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 text-xs">{value}</code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={copy}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </Button>
      </div>
    </div>
  );
}

/**
 * For a number connected through the business's own Meta app: the webhook that app must send to,
 * so replies, delivery reports and opt-outs reach Reachu.
 */
export function OwnAppWebhook({ ownApp }: { ownApp: NonNullable<WhatsAppAccountDto['ownApp']> }) {
  return (
    <section
      aria-label="Webhook for your Meta app"
      className="grid gap-3 rounded-md border bg-muted/40 p-3 text-sm"
    >
      <div>
        <p className="font-medium">Webhook for your Meta app</p>
        <p className="text-muted-foreground">
          In your Meta app (ID {ownApp.appId}), open WhatsApp → Configuration, edit the webhook and
          paste these. Then subscribe to the <code>messages</code> and{' '}
          <code>message_template_status_update</code> fields. Until then, replies, delivery reports
          and STOP opt-outs don’t reach Reachu.
        </p>
      </div>
      <CopyRow label="Callback URL" value={ownApp.webhookUrl} />
      <CopyRow label="Verify token" value={ownApp.verifyToken} />
    </section>
  );
}
