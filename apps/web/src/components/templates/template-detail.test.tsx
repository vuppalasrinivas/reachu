import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplateDetail } from './template-detail';

const template = {
  id: 't1',
  accountId: 'a1',
  displayPhoneNumber: '+91 90000 12345',
  isSimulated: true,
  name: 'festival_offer',
  language: 'en',
  category: 'marketing',
  status: 'rejected',
  providerStatus: 'REJECTED',
  parameterFormat: 'positional',
  headerFormat: 'TEXT',
  rejectedReason: 'INVALID_FORMAT',
  lastSyncedAt: '2026-12-14T10:00:00.000Z',
  variables: ['header.1', 'body.1'],
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}', example: { header_text: ['Asha'] } },
    { type: 'BODY', text: 'Hi {{1}}, welcome!' },
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(template))),
  );
});

describe('TemplateDetail', () => {
  it('prefills examples, updates the preview as you type and explains non-approved status', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TemplateDetail id="t1" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'festival_offer' })).toBeInTheDocument();
    expect(screen.getByText('Simulated')).toBeInTheDocument();
    expect(screen.getByText(/Only approved templates can be used/)).toHaveTextContent(
      'INVALID_FORMAT',
    );

    expect(screen.getByLabelText('Header {{1}}')).toHaveValue('Asha');
    expect(screen.getByText('Offer for Asha')).toBeInTheDocument();
    expect(screen.getByText('{{1}}', { selector: 'mark' })).toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Body {{1}}'), 'Ravi');
    expect(screen.getByText('Hi Ravi, welcome!')).toBeInTheDocument();
    expect(screen.queryByText('{{1}}', { selector: 'mark' })).toBeNull();
  });

  it('offers a status check for a template sent for review from the app', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/templates/t1')) {
        return new Response(
          JSON.stringify({
            ...template,
            status: 'pending',
            providerStatus: 'PENDING',
            rejectedReason: null,
            submittedAt: '2026-12-15T09:00:00.000Z',
          }),
        );
      }
      if (url.endsWith('/whatsapp/accounts')) return new Response(JSON.stringify([]));
      return new Response(JSON.stringify({ queued: true }), { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TemplateDetail id="t1" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Sent to WhatsApp for review/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Check status' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/whatsapp/accounts/a1/sync-templates',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
