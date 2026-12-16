import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AcceptInvite } from './accept-invite';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  replace.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('AcceptInvite', () => {
  it('shows who invited them, then creates the login and opens the dashboard', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          businessName: 'Sharma Stores',
          email: 'ravi@example.com',
          role: 'member',
          inviterName: 'Asha',
        }),
      )
      .mockResolvedValueOnce(json({}, 201));
    render(<AcceptInvite token="tok123" />);
    expect(await screen.findByText(/Asha invited/)).toHaveTextContent(
      'Asha invited ravi@example.com to join Sharma Stores as a member.',
    );

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Your full name'), 'Ravi Kumar');
    await user.type(screen.getByLabelText('Password'), 'secret123');
    await user.type(screen.getByLabelText('Confirm password'), 'secret123');
    await user.click(screen.getByRole('button', { name: 'Join Sharma Stores' }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(String(url)).toContain('/team/invites/accept');
    expect(JSON.parse(String(init.body))).toEqual({
      token: 'tok123',
      fullName: 'Ravi Kumar',
      password: 'secret123',
    });
  });

  it('explains an expired or used link', async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          statusCode: 400,
          error: 'Bad Request',
          message: 'This invitation link is invalid or has expired. Ask for a new invitation.',
        },
        400,
      ),
    );
    render(<AcceptInvite token="old" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This invitation link is invalid or has expired. Ask for a new invitation.',
    );
  });

  it('does not call the API without a token', () => {
    render(<AcceptInvite token={null} />);
    expect(screen.getByRole('alert')).toHaveTextContent('This invitation link is incomplete.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
