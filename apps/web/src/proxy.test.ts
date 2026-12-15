// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from './proxy';

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie } } : undefined);

describe('proxy', () => {
  it('shows the public homepage to signed-out visitors', () => {
    expect(proxy(req('/')).headers.get('location')).toBeNull();
  });

  it('sends signed-in visitors from the homepage to their dashboard', () => {
    const res = proxy(req('/', 'wa_session=abc'));
    expect(res.headers.get('location')).toBe('http://localhost:3000/dashboard');
  });

  it('still sends signed-out visitors of app pages to login', () => {
    const res = proxy(req('/campaigns'));
    expect(res.headers.get('location')).toBe('http://localhost:3000/login?next=%2Fcampaigns');
    expect(proxy(req('/campaigns', 'wa_access=abc')).headers.get('location')).toBeNull();
  });
});
