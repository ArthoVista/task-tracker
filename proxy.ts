import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  if (
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/admin') ||
    pathname.startsWith('/finance') ||
    pathname.startsWith('/hr') ||
    pathname.startsWith('/analytics') ||
    pathname.startsWith('/marketing')
  ) {
    if (!session) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  const requestHeaders = new Headers(request.headers);
  const traceId = requestHeaders.get('x-trace-id') || crypto.randomUUID().slice(0, 8);
  requestHeaders.set('x-trace-id', traceId);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('x-trace-id', traceId);
  return response;
}

export const config = {
  matcher: [
    '/dashboard',
    '/dashboard/:path*',
    '/admin/:path*',
    '/finance',
    '/finance/:path*',
    '/hr',
    '/hr/:path*',
    '/analytics',
    '/analytics/:path*',
    '/marketing',
    '/marketing/:path*',
  ],
};
