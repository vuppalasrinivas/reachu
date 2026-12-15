import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddContactDialog } from './add-contact-dialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/contact-groups')
      return json([{ id: 'g1', name: 'VIP', description: null, memberCount: 0, createdAt: '' }]);
    if (url === '/api/v1/contacts' && init?.method === 'POST') return json({ id: 'c1' }, 201);
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddContactDialog />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');

describe('AddContactDialog', () => {
  it('defaults to "no consent recorded" and saves without implying consent', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add contact' }));
    expect(screen.getByLabelText(/don.t have a record of consent/i)).toBeChecked();

    await user.type(screen.getByLabelText('Mobile number'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Add contact' }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = JSON.parse(posts()[0]![1].body);
    expect(body).toMatchObject({
      phone: '98765 43210',
      consent: { status: 'unknown' },
      attributes: {},
      groupIds: [],
    });
  });

  it('requires categories, a source and explicit confirmation before recording opt-in', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add contact' }));
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(
      screen.getByLabelText(/agreed to receive WhatsApp messages from my business$/i),
    );
    await user.click(screen.getByRole('button', { name: 'Add contact' }));

    expect(await screen.findByText('Tell us how they agreed')).toBeInTheDocument();
    expect(screen.getByText('Choose which messages they agreed to receive')).toBeInTheDocument();
    expect(screen.getByText(/Confirm that these people agreed/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    // Nothing is pre-ticked: consent is never implied.
    expect(screen.getByLabelText(/^Marketing messages/)).not.toBeChecked();
    expect(screen.getByLabelText(/^Utility messages/)).not.toBeChecked();
    await user.click(screen.getByLabelText(/^Marketing messages/));
    await user.selectOptions(screen.getByLabelText('How did they agree?'), 'in_store');
    await user.click(screen.getByLabelText(/I confirm this person agreed/));
    await user.click(await screen.findByLabelText('VIP'));
    await user.click(screen.getByRole('button', { name: 'Add contact' }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(posts()[0]![1].body)).toMatchObject({
      consent: {
        status: 'opted_in',
        categories: ['marketing'],
        source: 'in_store',
        confirmed: true,
      },
      groupIds: ['g1'],
    });
  });

  it('shows server errors next to the field', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/v1/contact-groups') return json([]);
      if (init?.method === 'POST') {
        return json(
          {
            statusCode: 409,
            message: 'dup',
            fieldErrors: { phone: ['This number is already in your contacts'] },
          },
          409,
        );
      }
      return json({}, 404);
    });
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add contact' }));
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Add contact' }));
    expect(await screen.findByText('This number is already in your contacts')).toBeInTheDocument();
  });
});
