import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampaignWizard } from './campaign-wizard';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
let role = 'owner';
let emailVerified = true;
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role, user: { emailVerified } } }),
}));

const template = {
  id: 't1',
  accountId: 'a1',
  displayPhoneNumber: '+91 90000 12345',
  isSimulated: true,
  name: 'festival_offer',
  language: 'en',
  category: 'marketing',
  status: 'approved',
  providerStatus: 'APPROVED',
  parameterFormat: 'positional',
  headerFormat: null,
  rejectedReason: null,
  lastSyncedAt: '2026-12-14T10:00:00.000Z',
  variables: ['body.1', 'body.2'],
  components: [
    {
      type: 'BODY',
      text: 'Hi {{1}}, {{2}} off this week',
      example: { body_text: [['Asha', '20%']] },
    },
  ],
};
const validation = {
  audience: { total: 5, eligible: 3, skipped: { suppressed: 1, opted_out: 0, no_consent: 1 } },
  estimatedCostPaise: 235,
  tier: { limit: 1000, usedLast24h: 0 },
  errors: [],
  warnings: ['This number is simulated: messages are recorded but nothing reaches WhatsApp.'],
  canSend: true,
};

const calls: { method: string; url: string; body?: unknown }[] = [];
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  calls.length = 0;
  push.mockReset();
  role = 'owner';
  emailVerified = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input).replace('/api/v1', '');
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith('/templates')) return json([template]);
      if (url === '/whatsapp/config') return json({ provider: 'mock', embeddedSignup: null });
      if (url === '/whatsapp/accounts')
        return json([{ id: 'a1', provider: 'mock', status: 'connected' }]);
      if (url === '/contact-groups') return json([{ id: 'g1', name: 'VIP', memberCount: 12 }]);
      if (url === '/campaigns' && method === 'POST') return json({ id: 'c1' }, 201);
      if (url === '/campaigns/c1/validate') return json(validation);
      if (url === '/campaigns/c1/start') return json({ id: 'c1', status: 'queued' });
      return json({ message: `unexpected ${method} ${url}` }, 500);
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignWizard />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('CampaignWizard', () => {
  it('walks through message, audience and personalisation, then sends after confirmation', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Give the campaign a name')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Campaign name'), 'Diwali offer');
    await user.selectOptions(
      await screen.findByLabelText('Template'),
      await screen.findByRole('option', { name: /festival_offer/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Audience: groups need a selection.
    await user.click(screen.getByLabelText('Contacts in selected groups'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Choose at least one group')).toBeInTheDocument();
    await user.click(await screen.findByLabelText(/VIP/));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Personalise: variables start from the template's samples; map {{1}} to the first name.
    const first = screen.getByRole('group', { name: 'Body {{1}}' });
    await user.selectOptions(within(first).getByLabelText('Fill with'), 'first_name');
    await user.click(screen.getByRole('button', { name: 'Save and check' }));
    expect(within(first).getByText(/Enter a fallback/)).toBeInTheDocument();
    await user.type(within(first).getByLabelText('If the contact doesn’t have it'), 'Customer');
    expect(screen.getByText('Hi Asha, 20% off this week')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save and check' }));

    expect(await screen.findByText('Will receive it')).toBeInTheDocument();
    expect(screen.getByText('≈ ₹2.35')).toBeInTheDocument();
    expect(screen.getByText('On the opt-out list: 1')).toBeInTheDocument();
    expect(screen.getByText(/simulated/)).toBeInTheDocument();

    const created = calls.find((c) => c.method === 'POST' && c.url === '/campaigns');
    expect(created?.body).toEqual({
      name: 'Diwali offer',
      templateId: 't1',
      audience: { type: 'groups', groupIds: ['g1'] },
      variableMapping: {
        'body.1': { source: 'field', field: 'first_name', fallback: 'Customer' },
        'body.2': { source: 'text', value: '20%' },
      },
      headerMediaUrl: null,
    });

    await user.click(screen.getByRole('button', { name: /Send now/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Send to 3 people now?');
    expect(calls.some((c) => c.url.endsWith('/start'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/c1'));
    expect(calls.find((c) => c.url === '/campaigns/c1/start')?.body).toEqual({ confirm: true });
  });

  it('lets members save a draft but not send it', async () => {
    role = 'member';
    const user = setup();
    await user.type(screen.getByLabelText('Campaign name'), 'Draft');
    await user.selectOptions(
      await screen.findByLabelText('Template'),
      await screen.findByRole('option', { name: /festival_offer/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Save and check' }));
    expect(await screen.findByText(/Ask an admin to send/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send now/ })).toBeNull();
  });

  it('keeps send and schedule disabled until the email is verified', async () => {
    emailVerified = false;
    const user = setup();
    await user.type(screen.getByLabelText('Campaign name'), 'Unverified');
    await user.selectOptions(
      await screen.findByLabelText('Template'),
      await screen.findByRole('option', { name: /festival_offer/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Save and check' }));
    expect(await screen.findByText(/Verify your email to send or schedule/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send now/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });
});
