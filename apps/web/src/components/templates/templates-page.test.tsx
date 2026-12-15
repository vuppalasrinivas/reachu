import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplatesPage } from './templates-page';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
let role = 'admin';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

const tpl = (id: string, name: string, status = 'approved') => ({
  id,
  accountId: 'a1',
  displayPhoneNumber: '+91 90000 12345',
  isSimulated: false,
  name,
  language: 'en',
  category: 'utility',
  status,
  providerStatus: status.toUpperCase(),
  parameterFormat: 'positional',
  headerFormat: null,
  components: [],
  variables: [],
  rejectedReason: null,
  lastSyncedAt: '2026-12-15T09:00:00.000Z',
  isManual: false,
  submittedAt: null,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/whatsapp/config')) return json({ provider: 'meta', embeddedSignup: null });
  if (url.endsWith('/whatsapp/accounts')) {
    return json([{ id: 'a1', provider: 'meta', status: 'connected' }]);
  }
  if (url.endsWith('/templates/delete') && init?.method === 'POST') {
    return json({
      deleted: 1,
      removedLocally: 1,
      failed: [{ id: 't2', name: 'promo', reason: 'Used by a scheduled or running campaign' }],
    });
  }
  if (url.includes('/templates')) {
    return json([tpl('t1', 'order_ready'), tpl('t2', 'promo'), tpl('t3', 'old_offer', 'deleted')]);
  }
  throw new Error(`unexpected ${url}`);
});

beforeEach(() => {
  role = 'admin';
  fetchMock.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplatesPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('TemplatesPage', () => {
  it('deletes the selected templates after confirming and reports what was kept', async () => {
    const user = setup();
    await screen.findByText('order_ready');
    expect(screen.getByLabelText('Select old_offer (English)')).toBeDisabled();

    await user.click(screen.getByLabelText('Select all templates'));
    const bar = screen.getByRole('region', { name: 'Bulk actions' });
    expect(bar).toHaveTextContent('2 selected');
    await user.click(within(bar).getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Delete 2 templates?');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Deleted 1 template'));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('promo (Used by a scheduled'));
    expect(toast.message).toHaveBeenCalledWith(
      expect.stringMatching(/^1 removed from Reachu only/),
    );
    const call = fetchMock.mock.calls.find(([url]) => url.endsWith('/templates/delete'))!;
    expect(JSON.parse(call[1]!.body as string)).toEqual({ ids: ['t1', 't2'] });
  });

  it('shows no selection to members', async () => {
    role = 'member';
    setup();
    await screen.findByText('order_ready');
    expect(screen.queryByLabelText('Select all templates')).toBeNull();
    expect(screen.queryByRole('link', { name: /Create template/ })).toBeNull();
  });
});
