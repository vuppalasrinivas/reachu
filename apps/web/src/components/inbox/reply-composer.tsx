'use client';

import {
  CONSENT_CATEGORY_LABELS,
  REPLY_TEXT_MAX,
  consentCategoryFor,
  extractVariables,
  renderTemplate,
  type ConversationDetailDto,
  type ConversationReplyInput,
  type MessageTemplateDto,
} from '@wa/shared';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { TemplatePreview } from '@/components/templates/template-preview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useReply, useReplyTemplates } from './use-inbox';

/** Templates the inbox can send: approved, not authentication, text or no header. */
function sendable(t: MessageTemplateDto): boolean {
  return t.category !== 'authentication' && (!t.headerFormat || t.headerFormat === 'TEXT');
}

/**
 * Free text while WhatsApp's 24-hour window is open, otherwise (or by choice) an approved
 * template. The API enforces the same rules; this only keeps the person from trying.
 */
export function ReplyComposer({ c }: { c: ConversationDetailDto }) {
  const windowOpen = Date.now() < new Date(c.serviceWindowEndsAt).getTime();
  const [mode, setMode] = useState<'text' | 'template'>(windowOpen ? 'text' : 'template');

  if (c.replyBlockedReason || c.optedOut) {
    return (
      <p className="border-t p-3 text-sm text-muted-foreground" role="status">
        {c.replyBlockedReason ??
          'This customer opted out (replied STOP or is on your opt-out list). They need to reply START before you can message them.'}
      </p>
    );
  }
  return (
    <div className="grid gap-2 border-t p-3">
      <p className="text-xs text-muted-foreground">
        {windowOpen ? (
          <>
            You can reply freely until {formatDateTime(c.serviceWindowEndsAt)}.{' '}
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => setMode(mode === 'text' ? 'template' : 'text')}
            >
              {mode === 'text' ? 'Send a template instead' : 'Write a message instead'}
            </button>
          </>
        ) : (
          <>
            More than 24 hours have passed since the customer&apos;s last message, so WhatsApp only
            allows an approved template. Templates are charged like campaign messages.
          </>
        )}
      </p>
      {mode === 'text' && windowOpen ? (
        <TextReply conversationId={c.id} />
      ) : (
        <TemplateReply c={c} />
      )}
    </div>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Could not send the message';
}

function TextReply({ conversationId }: { conversationId: string }) {
  const [text, setText] = useState('');
  const reply = useReply(conversationId);
  const send = () => {
    if (!text.trim() || reply.isPending) return;
    reply.mutate(
      { type: 'text', text },
      { onSuccess: () => setText(''), onError: (err) => toast.error(errorMessage(err)) },
    );
  };
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="flex-1">
        <Textarea
          aria-label="Reply"
          placeholder="Write a reply… (Ctrl+Enter to send)"
          rows={2}
          maxLength={REPLY_TEXT_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
        />
        {text.length > REPLY_TEXT_MAX - 500 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {REPLY_TEXT_MAX - text.length} characters left
          </p>
        )}
      </div>
      <Button type="submit" loading={reply.isPending} disabled={!text.trim()}>
        <Send /> Send
      </Button>
    </form>
  );
}

function TemplateReply({ c }: { c: ConversationDetailDto }) {
  const templates = useReplyTemplates(c.whatsappAccount.id, true);
  const reply = useReply(c.id);
  const [templateId, setTemplateId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const options = (templates.data ?? []).filter(sendable);
  const template = options.find((t) => t.id === templateId);
  const variables = template ? extractVariables(template.components) : [];
  const category = template ? consentCategoryFor(template.category) : null;
  const consent =
    category && c.contact
      ? category === 'marketing'
        ? c.contact.marketingConsent
        : c.contact.utilityConsent
      : null;
  const noConsent = !!template && consent !== 'opted_in';

  const send = () => {
    if (!template) return;
    const body: ConversationReplyInput = { type: 'template', templateId: template.id, values };
    reply.mutate(body, {
      onSuccess: () => {
        setTemplateId('');
        setValues({});
        toast.success('Template sent');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  if (templates.isSuccess && options.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No approved templates for this number that can be sent from the inbox. Create one under
        Message Templates.
      </p>
    );
  }
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="reply-template">Template</Label>
        <NativeSelect
          id="reply-template"
          value={templateId}
          disabled={templates.isPending}
          onChange={(e) => {
            setTemplateId(e.target.value);
            setValues({});
          }}
        >
          <option value="">
            {templates.isPending ? 'Loading templates…' : 'Choose a template'}
          </option>
          {options.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.language}, {t.category})
            </option>
          ))}
        </NativeSelect>
      </div>
      {variables.map((v) => (
        <div key={v.key} className="grid gap-1.5">
          <Label htmlFor={`var-${v.key}`}>
            {v.component === 'body' ? 'Body' : v.component === 'header' ? 'Header' : 'Button link'}{' '}
            {`{{${v.name}}}`}
          </Label>
          <Input
            id={`var-${v.key}`}
            placeholder={v.example ?? ''}
            maxLength={1000}
            value={values[v.key] ?? ''}
            onChange={(e) => setValues({ ...values, [v.key]: e.target.value })}
          />
        </div>
      ))}
      {template && <TemplatePreview rendered={renderTemplate(template.components, values)} />}
      {noConsent && category && (
        <p role="alert" className="text-sm text-destructive">
          This is a {CONSENT_CATEGORY_LABELS[category].toLowerCase()} template. The customer must be
          a contact who opted in to {CONSENT_CATEGORY_LABELS[category].toLowerCase()} messages.
        </p>
      )}
      <div>
        <Button
          type="submit"
          loading={reply.isPending}
          disabled={!template || noConsent || variables.some((v) => !values[v.key]?.trim())}
        >
          <Send /> Send template
        </Button>
      </div>
    </form>
  );
}
