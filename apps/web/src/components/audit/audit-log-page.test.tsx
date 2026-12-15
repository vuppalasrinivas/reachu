import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogPage } from './audit-log-page';

let role = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

const entry = {
  id: 'a1',
  action: 'campaign.start',
  createdAt: '2026-12-15T09:30:00.000Z',
  user: { id: 'u1', fullName: 'Asha Patel', email: 'asha@example.com' },
  entityType: 'campaign',
  entityId: 'c1',
  metadata: { eligible: 120 },
  ip: '203.0.113.7',
  userAgent: 'Mozilla/5.0',
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn();

beforeEach(() => {
  role = 'owner';
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/v1/audit-logs'))
      return json({
        data: [
          entry,
          {
            ...entry,
            id: 'a2',
            action: 'contact.opt_out_keyword',
            ip: null,
            user: null,
            metadata: {},
          },
        ],
        meta: { page: 1, pageSize: 50, total: 2 },
      });
    if (url === '/api/v1/businesses/current/members')
      return json([
        {
          id: 'm1',
          role: 'owner',
          joinedAt: '',
          user: { id: 'u1', email: 'asha@example.com', fullName: 'Asha Patel' },
        },
      ]);
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuditLogPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const auditCalls = () =>
  fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith('/api/v1/audit-logs'));

describe('AuditLogPage', () => {
  it('lists entries with readable actions, who did them and details', async () => {
    setup();
    expect(await screen.findByText('Started a campaign')).toBeInTheDocument();
    expect(screen.getByText('Asha Patel', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('eligible: 120')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.7')).toBeInTheDocument();
    // A STOP reply has no user: it is shown as a system action.
    expect(screen.getByText('Contact replied STOP')).toBeInTheDocument();
    expect(screen.getByText('System')).toBeInTheDocument();
    expect(screen.getByText(/kept for 1 year/)).toBeInTheDocument();
  });

  it('sends the chosen filters, with the end date covering the whole day', async () => {
    const user = setup();
    await screen.findByText('Started a campaign');
    await user.selectOptions(screen.getByLabelText('Filter by area'), 'campaign');
    await user.selectOptions(
      screen.getByLabelText('Filter by person'),
      await screen.findByRole('option', { name: 'Asha Patel' }),
    );
    await user.type(screen.getByLabelText('To'), '2026-12-15');

    await waitFor(() => {
      const last = new URL(auditCalls().at(-1)!, 'http://x');
      expect(last.searchParams.get('area')).toBe('campaign');
      expect(last.searchParams.get('userId')).toBe('u1');
      expect(last.searchParams.get('to')).toBe(new Date('2026-12-16T00:00:00').toISOString());
    });
  });

  it('tells members it is for admins, without calling the API', async () => {
    role = 'member';
    setup();
    expect(screen.getByText('Only admins can view the audit log')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
    expect(auditCalls()).toHaveLength(0);
  });
});
