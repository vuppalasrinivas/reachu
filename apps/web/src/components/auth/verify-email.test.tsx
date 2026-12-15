import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerifyEmail } from './verify-email';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('VerifyEmail', () => {
  it('posts the token once and confirms', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    render(<VerifyEmail token="tok123" />);
    expect(await screen.findByText(/Your email is verified/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/auth/verify-email');
    expect(JSON.parse(String(init.body))).toEqual({ token: 'tok123' });
  });

  it('shows the API error for a used or expired link', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 400,
          error: 'Bad Request',
          message: 'This verification link is invalid or has expired',
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      ),
    );
    render(<VerifyEmail token="used" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This verification link is invalid or has expired',
    );
  });

  it('does not call the API without a token', () => {
    render(<VerifyEmail token={null} />);
    expect(screen.getByRole('alert')).toHaveTextContent('This verification link is incomplete.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
