import { NextResponse } from 'next/server'
import { logoutAction } from '../../../auth-actions'

const APP_URL = process.env['NEXT_PUBLIC_APP_URL'] ?? 'https://app.9nau.com'

/**
 * AUTH_PROVIDER=local's logout destination (header.tsx builds LOGOUT_URL
 * from it). GET, not POST — header.tsx links to it with a plain <a>, same
 * as nau-sso's /logout; logoutAction() itself already clears cookies and
 * calls the API, this just gives it an HTTP endpoint and a redirect.
 */
export async function GET() {
  await logoutAction()
  return NextResponse.redirect(new URL('/', APP_URL))
}
