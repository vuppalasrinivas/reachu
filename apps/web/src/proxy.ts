import { NextResponse, type NextRequest } from 'next/server';

/**
 * UX-only gate: sends visitors without session cookies to /login before the page renders.
 * Real authorization happens in the API on every request. The public homepage at / sends
 * signed-in users on to their dashboard.
 */
export function proxy(request: NextRequest) {
  const { cookies, nextUrl } = request;
  const signedIn = cookies.has('wa_access') || cookies.has('wa_session');
  if (nextUrl.pathname === '/') {
    return signedIn
      ? NextResponse.redirect(new URL('/dashboard', request.url))
      : NextResponse.next();
  }
  if (signedIn) return NextResponse.next();

  const login = new URL('/login', request.url);
  login.searchParams.set('next', nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    '/',
    '/dashboard/:path*',
    '/inbox/:path*',
    '/contacts/:path*',
    '/contact-groups/:path*',
    '/templates/:path*',
    '/campaigns/:path*',
    '/scheduled-campaigns/:path*',
    '/analytics/:path*',
    '/whatsapp-accounts/:path*',
    '/settings/:path*',
    '/plan/:path*',
    '/notifications/:path*',
    '/platform/:path*',
    '/audit-log/:path*',
    '/help/:path*',
  ],
};
