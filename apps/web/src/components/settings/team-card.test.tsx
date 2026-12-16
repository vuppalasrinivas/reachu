import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamCard } from './team-card';

let role = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role, user: { id: 'u-owner' } } }),
}));

const team: TeamDto = {
  members: [
    {
      id: 'm1',
      role: 'owner',
      joinedAt: '2026-12-01T00:00:00Z',
      user: { id: 'u-owner', email: 'asha@example.com', fullName: 'Asha' },
    },
    {
      id: 'm2',
      role: 'member',
      joinedAt: '2026-12-02T00:00:00Z',
      user: { id: 'u-ravi', email: 'ravi@example.com', fullName: 'Ravi' },
    },
  ],
  invites: [
    {
      id: 'i1',
      email: 'meena@example.com',
      role: 'admin',
      invitedBy: 'Asha',
      expiresAt: '2026-12-23T00:00:00Z',
      createdAt: '2026-12-16T00:00:00Z',
    },
  ],
};

const calls: { url: string; method: string; body?: string }[] = [];
beforeEach(() => {
  role = 'owner';
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body as string });
      return new Response(JSON.stringify(team), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TeamCard />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('TeamCard', () => {
  it('lists members and pending invitations, and sends an invitation', async () => {
    const user = setup();
    const list = await screen.findByRole('list', { name: 'Team members' });
    expect(within(list).getByText('(you)')).toBeInTheDocument();
    expect(within(list).getByText('meena@example.com')).toBeInTheDocument();
    expect(within(list).getByText(/Invited by Asha/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email'), 'Kiran@Example.com');
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('/api/v1/team/invites');
    expect(JSON.parse(post.body!)).toEqual({ email: 'kiran@example.com', role: 'admin' });
  });

  it('lets the owner change roles and remove people after confirming', async () => {
    const user = setup();
    await user.selectOptions(await screen.findByLabelText('Role of Ravi'), 'admin');
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
        url: '/api/v1/team/members/m2',
        body: JSON.stringify({ role: 'admin' }),
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Remove Ravi?');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/v1/team/members/m2'),
    );
  });

  it('only lets admins invite members and remove members, without role controls', async () => {
    role = 'admin';
    setup();
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Role')).queryByRole('option', { name: 'Admin' }),
    ).toBeNull();
    expect(screen.queryByLabelText('Role of Ravi')).toBeNull();
  });

  it('shows members the team without any controls', async () => {
    role = 'member';
    setup();
    expect(await screen.findByText('ravi@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel invite' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send invite' })).toBeNull();
  });
});
