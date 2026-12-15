import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectWatiDialog } from './connect-wati-dialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  const onConnected = vi.fn();
  render(<ConnectWatiDialog open onOpenChange={vi.fn()} onConnected={onConnected} />);
  return { user: userEvent.setup(), onConnected };
}

describe('ConnectWatiDialog', () => {
  it('rejects addresses that are not Wati before calling the server', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText('Base URL'), 'https://example.com/123456');
    await user.type(screen.getByLabelText('API key'), 'eyJhbGciOiJIUzI1NiJ9.x.' + 'y'.repeat(20));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/Paste the Base URL from Wati/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the key without a pasted "Bearer " prefix and reports server errors on the field', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 400,
          message: 'x',
          fieldErrors: { apiKey: ['Wati did not accept this API key.'] },
        }),
        { status: 400 },
      ),
    );
    const { user, onConnected } = setup();
    expect(screen.getByLabelText('API key')).toHaveAttribute('type', 'password');
    await user.type(screen.getByLabelText('Base URL'), 'https://live-mt-server.wati.io/10313264');
    await user.type(
      screen.getByLabelText('API key'),
      'Bearer eyJhbGciOiJIUzI1NiJ9.x.' + 'y'.repeat(20),
    );
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Wati did not accept this API key.')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/whatsapp/accounts/wati');
    expect(JSON.parse(init.body)).toEqual({
      baseUrl: 'https://live-mt-server.wati.io/10313264',
      apiKey: 'eyJhbGciOiJIUzI1NiJ9.x.' + 'y'.repeat(20),
    });
    expect(onConnected).not.toHaveBeenCalled();
  });
});
