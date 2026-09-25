import { NextRequest, NextResponse } from 'next/server'
import { getOrRefreshSession } from '@samuelaure/nau-auth'

// AUTH_PROVIDER=local (default): this app serves its own /login — anyone
// can clone just this repo, run `prisma migrate deploy`, and log in without
// a separate SSO service running anywhere. AUTH_PROVIDER=sso: redirect to
// nau-sso instead, for the real multi-app ecosystem deployment where login
// is shared across app/hub/future apps. The actual login logic (password
// check, token issuance) always lives in the API either way — this only
// decides which app renders the login FORM.
const AUTH_PROVIDER = process.env['AUTH_PROVIDER'] ?? 'local'
const ACCOUNTS_URL = process.env['ACCOUNTS_URL'] ?? process.env['NEXT_PUBLIC_ACCOUNTS_URL'] ?? 'https://accounts.9nau.com'
const APP_URL = process.env['APP_URL'] ?? process.env['NEXT_PUBLIC_APP_URL'] ?? 'https://app.9nau.com'

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const { session, newCookies } = await getOrRefreshSession(request)

  // Landing page: redirect authenticated users straight to the dashboard.
  if (pathname === '/') {
    if (session) {
      const res = NextResponse.redirect(new URL('/home', request.url))
      newCookies?.forEach((c) => res.headers.append('Set-Cookie', c))
      return res
    }
    return NextResponse.next()
  }

  // The local login/register pages themselves must stay reachable while
  // logged out, or the redirect below would loop forever.
  if (AUTH_PROVIDER === 'local' && (pathname === '/login' || pathname === '/register')) {
    if (session) {
      const res = NextResponse.redirect(new URL('/home', request.url))
      newCookies?.forEach((c) => res.headers.append('Set-Cookie', c))
      return res
    }
    return NextResponse.next()
  }

  // All other routes require authentication.
  if (!session) {
    const publicRedirect = new URL(pathname + request.nextUrl.search, APP_URL)
    if (AUTH_PROVIDER === 'local') {
      const loginUrl = new URL('/login', APP_URL)
      loginUrl.searchParams.set('redirect_uri', publicRedirect.toString())
      return NextResponse.redirect(loginUrl)
    }
    const loginUrl = new URL('/login', ACCOUNTS_URL)
    loginUrl.searchParams.set('redirect_uri', publicRedirect.toString())
    return NextResponse.redirect(loginUrl)
  }

  const res = NextResponse.next()
  newCookies?.forEach((c) => res.headers.append('Set-Cookie', c))
  return res
}

export const config = {
  // DEV-ONLY: api/dev-login excluded from the auth gate — never commit this
  // exception. See apps/app/src/app/api/dev-login/route.ts.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|icons|api/public|api/dev-login).*)',
  ],
}
