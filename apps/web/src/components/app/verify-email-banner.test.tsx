import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerifyEmailBanner } from './verify-email-banner';

let emailVerified = false;
vi.mock('./session-provider', () => ({
  useSession: () => ({ session: { user: { email: 'asha@example.com', emailVerified } } }),
}));
const success = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (m: string) => success(m), error: vi.fn() } }));

const fetchMock = vi.fn();
beforeEach(() => {
  emailVerified = false;
  success.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('VerifyEmailBanner', () => {
  it('renders nothing once the email is verified', () => {
    emailVerified = true;
    const { container } = render(<VerifyEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it('asks for verification and resends the email', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'Verification email sent.' }), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      }),
    );
    render(<VerifyEmailBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('Verify your email to send campaigns');
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/auth/resend-verification');
    expect(success).toHaveBeenCalledWith('Verification email sent to asha@example.com');
  });
});
