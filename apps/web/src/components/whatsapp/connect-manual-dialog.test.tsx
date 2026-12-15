import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectManualDialog } from './connect-manual-dialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function setup(demo = false) {
  const onConnected = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ConnectManualDialog open demo={demo} onOpenChange={onOpenChange} onConnected={onConnected} />,
  );
  return { user: userEvent.setup(), onConnected, onOpenChange };
}

describe('ConnectManualDialog', () => {
  it('validates locally and masks the token', async () => {
    const { user } = setup();
    expect(screen.getByLabelText('Access token')).toHaveAttribute('type', 'password');
    await user.type(screen.getByLabelText('WhatsApp Business Account ID'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect((await screen.findAllByText(/digits only/)).length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows WhatsApp’s verdict next to the right field', async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          statusCode: 400,
          message: 'x',
          fieldErrors: { accessToken: ['This access token is invalid or has expired'] },
        },
        400,
      ),
    );
    const { user, onConnected } = setup();
    await user.type(screen.getByLabelText('WhatsApp Business Account ID'), '102290129340398');
    await user.type(screen.getByLabelText('Phone number ID'), '106540352242922');
    await user.type(screen.getByLabelText('Access token'), 'EAAG' + 'x'.repeat(40));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(
      await screen.findByText('This access token is invalid or has expired'),
    ).toBeInTheDocument();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('in demo mode fills sample values and connects', async () => {
    fetchMock.mockResolvedValue(json({ id: 'a1', displayPhoneNumber: '+91 90000 12345' }, 201));
    const { user, onConnected, onOpenChange } = setup(true);
    await user.click(screen.getByRole('button', { name: 'Use demo values' }));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(onConnected).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' })),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/whatsapp/accounts/manual');
    expect(JSON.parse(init.body)).toMatchObject({
      wabaId: expect.stringMatching(/^\d{15}$/),
      accessToken: expect.stringMatching(/^demo-access-token-/),
    });
  });
});
