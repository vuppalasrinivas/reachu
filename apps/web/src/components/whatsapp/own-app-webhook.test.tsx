import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OwnAppWebhook } from './own-app-webhook';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('OwnAppWebhook', () => {
  const ownApp = {
    appId: '1234567890123',
    webhookUrl: 'https://app.reachu.online/api/v1/webhooks/whatsapp/accounts/0193',
    verifyToken: 'tok_abc',
  };

  it('shows the callback URL, the verify token and the fields to subscribe', () => {
    render(<OwnAppWebhook ownApp={ownApp} />);
    const box = screen.getByRole('region', { name: 'Webhook for your Meta app' });
    expect(box).toHaveTextContent(ownApp.webhookUrl);
    expect(box).toHaveTextContent('tok_abc');
    expect(box).toHaveTextContent('message_template_status_update');
  });

  it('copies the values', async () => {
    const user = userEvent.setup();
    render(<OwnAppWebhook ownApp={ownApp} />);
    await user.click(screen.getByRole('button', { name: 'Copy verify token' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('tok_abc'));
  });
});
