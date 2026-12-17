import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  ConversationDetailDto,
  ConversationListDto,
  MemberRole,
  MessageTemplateDto,
} from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InboxPage } from './inbox-page';

let search = '';
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/inbox',
  useSearchParams: () => new URLSearchParams(search),
}));
let role: MemberRole = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

const account = { id: 'a1', displayPhoneNumber: '+91 90000 00001' };
const meera = {
  id: 'conv1',
  phoneE164: '+919876543210',
  profileName: 'Meera WA',
  contact: {
    id: 'k1',
    firstName: 'Meera',
    lastName: null,
    marketingConsent: 'opted_in' as const,
    utilityConsent: 'unknown' as const,
  },
  whatsappAccount: account,
  lastMessageAt: '2026-12-17T10:00:00Z',
  lastMessagePreview: 'Is it on all items?',
  unreadCount: 2,
};
const ravi = {
  ...meera,
  id: 'conv2',
  phoneE164: '+919876500000',
  profileName: 'Ravi',
  contact: null,
  lastMessagePreview: '[image]',
  unreadCount: 0,
};
const list: ConversationListDto = {
  items: [meera, ravi],
  nextCursor: null,
  unreadConversations: 1,
};
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const detail: ConversationDetailDto = {
  ...meera,
  serviceWindowEndsAt: hoursFromNow(20),
  optedOut: false,
  replyBlockedReason: null,
  hasOlder: false,
  messages: [
    {
      id: 'm1',
      direction: 'outbound',
      text: '20% off this Diwali',
      at: '2026-12-17T09:00:00Z',
      status: 'read',
      error: null,
      campaign: { id: 'camp1', name: 'Diwali offer' },
      sentBy: null,
    },
    {
      id: 'i1',
      direction: 'inbound',
      kind: 'text',
      text: 'Is it on all items?',
      at: '2026-12-17T10:00:00Z',
    },
    {
      id: 'm2',
      direction: 'outbound',
      text: 'Yes, all items.',
      at: '2026-12-17T10:05:00Z',
      status: 'failed',
      error: 'Message undeliverable',
      campaign: null,
      sentBy: 'Asha',
    },
  ],
};
const template: MessageTemplateDto = {
  id: 'tpl1',
  accountId: 'a1',
  displayPhoneNumber: '+91 90000 00001',
  isSimulated: false,
  name: 'order_ready',
  language: 'en',
  category: 'utility',
  status: 'approved',
  providerStatus: 'APPROVED',
  parameterFormat: 'positional',
  headerFormat: null,
  components: [{ type: 'BODY', text: 'Hi {{1}}, your order is ready.' }],
  variables: ['1'],
  rejectedReason: null,
  lastSyncedAt: '2026-12-01T00:00:00Z',
  isManual: false,
  submittedAt: null,
};
let current: ConversationDetailDto = detail;

const calls: { url: string; method: string; body?: unknown }[] = [];
beforeEach(() => {
  current = detail;
  search = '';
  role = 'owner';
  replace.mockReset();
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/replies')) {
        return new Response(JSON.stringify(detail.messages[2]), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method !== 'GET') return new Response(null, { status: 204 });
      const body = url.includes('/templates')
        ? [template, { ...template, id: 'tpl2', name: 'otp', category: 'authentication' }]
        : url.includes('/inbox/conversations/conv2')
          ? { ...detail, ...ravi, hasOlder: false, messages: [] }
          : url.includes('/inbox/conversations/conv1')
            ? current
            : list;
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InboxPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('InboxPage', () => {
  it('lists conversations by contact name, profile name, preview and unread count', async () => {
    const user = renderPage();
    const items = await within(screen.getByRole('list', { name: 'Conversations' })).findAllByRole(
      'button',
    );
    expect(items[0]).toHaveTextContent('Meera');
    expect(items[0]).toHaveTextContent('Is it on all items?');
    expect(items[0]).toHaveTextContent('2 unread');
    expect(items[1]).toHaveTextContent('Ravi');
    expect(items[1]).toHaveTextContent('[image]');
    expect(screen.getByText('Pick a conversation')).toBeInTheDocument();

    await user.click(items[1]!);
    expect(replace).toHaveBeenCalledWith('/inbox?c=conv2', { scroll: false });
  });

  it('shows the thread with the campaign message, consent and marks it read', async () => {
    search = 'c=conv1';
    renderPage();
    const thread = await screen.findByRole('list', { name: 'Messages' });
    const bubbles = within(thread).getAllByRole('listitem');
    expect(bubbles[0]).toHaveTextContent('Campaign: Diwali offer');
    expect(bubbles[0]).toHaveTextContent('20% off this Diwali');
    expect(bubbles[0]).toHaveTextContent('Read');
    expect(bubbles[1]).toHaveTextContent('Is it on all items?');
    expect(screen.getByText('Marketing: Opted in')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View contact' })).toHaveAttribute(
      'href',
      '/contacts/k1',
    );
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/v1/inbox/conversations/conv1/read',
        method: 'POST',
      }),
    );
  });

  it('offers to add an unknown number to contacts; members cannot delete', async () => {
    search = 'c=conv2';
    role = 'member';
    renderPage();
    expect(await screen.findByText('Not in your contacts.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to contacts' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete conversation' })).not.toBeInTheDocument();
    // Nothing unread: no read call.
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('lets an admin delete a conversation after confirming', async () => {
    search = 'c=conv2';
    role = 'admin';
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Delete conversation' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/v1/inbox/conversations/conv2', method: 'DELETE' }),
    );
    expect(replace).toHaveBeenCalledWith('/inbox', { scroll: false });
  });

  it('shows who sent a reply and why it failed', async () => {
    search = 'c=conv1';
    renderPage();
    const bubbles = within(await screen.findByRole('list', { name: 'Messages' })).getAllByRole(
      'listitem',
    );
    expect(bubbles[2]).toHaveTextContent('Yes, all items.');
    expect(bubbles[2]).toHaveTextContent('Message undeliverable');
    expect(bubbles[2]).toHaveTextContent(/Asha ·/);
    expect(bubbles[2]).toHaveTextContent('Not delivered');
  });
});

describe('ReplyComposer', () => {
  it('sends free text inside the 24-hour window', async () => {
    search = 'c=conv1';
    const user = renderPage();
    expect(await screen.findByText(/You can reply freely until/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Yes, all items.');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/v1/inbox/conversations/conv1/replies',
        method: 'POST',
        body: { type: 'text', text: 'Yes, all items.' },
      }),
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue(''));
  });

  it('offers only templates after 24 hours, with variables and a preview', async () => {
    search = 'c=conv1';
    current = {
      ...detail,
      serviceWindowEndsAt: hoursFromNow(-2),
      contact: { ...meera.contact, utilityConsent: 'opted_in' },
    };
    const user = renderPage();
    expect(await screen.findByText(/only allows an approved template/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Reply' })).not.toBeInTheDocument();
    const select = await screen.findByRole('combobox', { name: 'Template' });
    // Authentication templates are left out.
    await waitFor(() =>
      expect(
        within(select)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Choose a template', 'order_ready (en, utility)']),
    );
    await user.selectOptions(select, 'tpl1');
    const send = screen.getByRole('button', { name: 'Send template' });
    expect(send).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Body {{1}}' }), 'Meera');
    expect(screen.getByLabelText('Message preview')).toHaveTextContent(
      'Hi Meera, your order is ready.',
    );
    await user.click(send);
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/v1/inbox/conversations/conv1/replies',
        method: 'POST',
        body: { type: 'template', templateId: 'tpl1', values: { 'body.1': 'Meera' } },
      }),
    );
  });

  it('warns when the contact has not opted in to the template category', async () => {
    search = 'c=conv1';
    current = { ...detail, serviceWindowEndsAt: hoursFromNow(-2) }; // utility consent unknown
    const user = renderPage();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Template' }), 'tpl1');
    expect(screen.getByRole('alert')).toHaveTextContent(/opted in to utility messages/);
    await user.type(screen.getByRole('textbox', { name: 'Body {{1}}' }), 'Meera');
    expect(screen.getByRole('button', { name: 'Send template' })).toBeDisabled();
  });

  it('explains why replies are not possible', async () => {
    search = 'c=conv1';
    current = { ...detail, optedOut: true };
    renderPage();
    expect(await screen.findByText(/need to reply START/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Reply' })).not.toBeInTheDocument();
  });
});
