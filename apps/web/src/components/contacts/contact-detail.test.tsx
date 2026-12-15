import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ContactDetailDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactDetail } from './contact-detail';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const contact: ContactDetailDto = {
  id: 'c1',
  phone: '+919876543210',
  countryCode: 'IN',
  firstName: 'Asha',
  lastName: null,
  email: null,
  attributes: {},
  consent: {
    marketing: { status: 'opted_in', updatedAt: '2026-12-01T10:00:00.000Z' },
    utility: { status: 'opted_in', updatedAt: '2026-12-01T10:00:00.000Z' },
  },
  source: 'manual',
  groups: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  consents: [
    {
      id: 'k1',
      status: 'opted_in',
      categories: ['marketing', 'utility'],
      source: 'in_store',
      proof: null,
      recordedAt: '2026-12-01T10:00:00.000Z',
      recordedBy: null,
    },
  ],
  suppressed: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/contacts/c1/consents' && init?.method === 'POST') {
      return json(
        {
          ...contact,
          consent: { ...contact.consent, marketing: { status: 'opted_out', updatedAt: null } },
        },
        201,
      );
    }
    if (url === '/api/v1/contacts/c1') return json(contact);
    return json([]);
  });
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ContactDetail id="c1" />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('ContactDetail consent', () => {
  it('shows consent per category and the categories of each history entry', async () => {
    setup();
    expect(await screen.findByText('Marketing: Opted in')).toBeInTheDocument();
    expect(screen.getByText('Utility: Opted in')).toBeInTheDocument();
    expect(screen.getByText('Marketing, Utility')).toBeInTheDocument();
    // Fully opted in: there is nothing left to opt in to.
    expect(screen.queryByRole('button', { name: /Record opt-in/ })).toBeNull();
  });

  it('records an opt-out for only the categories left ticked', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: /Record opt-out/ }));
    const dialog = await screen.findByRole('dialog');
    const marketing = within(dialog).getByLabelText(/^Marketing messages/);
    const utility = within(dialog).getByLabelText(/^Utility messages/);
    expect(marketing).toBeChecked();
    expect(utility).toBeChecked();

    await user.click(utility);
    await user.click(within(dialog).getByRole('button', { name: 'Record opt-out' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/contacts/c1/consents', expect.anything()),
    );
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(post[1].body)).toMatchObject({
      status: 'opted_out',
      categories: ['marketing'],
      source: 'customer_request',
    });
  });
});
