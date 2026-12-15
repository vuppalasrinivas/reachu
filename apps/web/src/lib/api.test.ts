import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from './api';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('apiFetch', () => {
  it('refreshes once on 401 and retries the original request', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { message: 'Session expired' }))
      .mockResolvedValueOnce(json(200, {}))
      .mockResolvedValueOnce(json(200, { ok: true }));

    await expect(apiFetch('/businesses/current')).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/v1/businesses/current',
      '/api/v1/auth/refresh',
      '/api/v1/businesses/current',
    ]);
  });

  it('does not try to refresh when login fails', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { message: 'Invalid email or password' }));
    await expect(apiFetch('/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 401,
      message: 'Invalid email or password',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces field errors', async () => {
    fetchMock.mockResolvedValueOnce(
      json(400, { message: 'Validation failed', fieldErrors: { email: ['Taken'] } }),
    );
    const err = await apiFetch('/auth/register', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).fieldErrors).toEqual({ email: ['Taken'] });
  });
});
