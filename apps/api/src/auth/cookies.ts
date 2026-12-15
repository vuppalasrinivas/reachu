import type { CookieOptions, Response } from 'express';
import type { Env } from '../config/env';

export const ACCESS_COOKIE = 'wa_access';
export const REFRESH_COOKIE = 'wa_refresh';
/**
 * Non-secret marker readable by the Next.js proxy on page navigations: the refresh cookie
 * is path-scoped to the auth routes, so pages cannot see it.
 */
export const SESSION_HINT_COOKIE = 'wa_session';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

function base(env: Env): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure: env.COOKIE_SECURE };
}

export function setAuthCookies(res: Response, env: Env, tokens: IssuedTokens): void {
  const refreshMaxAge = env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000;
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base(env),
    path: '/',
    maxAge: env.JWT_ACCESS_TTL_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base(env),
    path: REFRESH_COOKIE_PATH,
    maxAge: refreshMaxAge,
  });
  res.cookie(SESSION_HINT_COOKIE, '1', { ...base(env), path: '/', maxAge: refreshMaxAge });
}

export function clearAuthCookies(res: Response, env: Env): void {
  res.clearCookie(ACCESS_COOKIE, { ...base(env), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base(env), path: REFRESH_COOKIE_PATH });
  res.clearCookie(SESSION_HINT_COOKIE, { ...base(env), path: '/' });
}
