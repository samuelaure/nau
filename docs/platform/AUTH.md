# naŭ — Authentication & Authorization

> The auth model for the naŭ ecosystem. This doc is updated to reflect what's actually
> implemented, verified against the real code — not the design as originally planned. Where the
> two differ, it's called out explicitly rather than left to look like shipped behavior.

---

## 1. Overview

Three auth contexts, one model:

| Context | Caller | Mechanism |
|---|---|---|
| **User auth** | Browser / mobile client | Access + refresh tokens in HttpOnly cookies (web) or in response body (mobile), signed by naŭ API |
| **Service-to-service** | One ecosystem service calling another | JWT signed with a secret shared across services — see §4 for why this isn't per-service yet |
| **Cron** | External scheduler hitting flownaŭ | `Authorization: Bearer <CRON_SECRET>` |

All three verify through the shared [`nau-auth`](https://github.com/samuelaure/nau-auth) package
(published to GitHub Packages; formerly `packages/auth` in this monorepo before
[ADR-010](../decisions/ADR-010-service-separation.md)). Algorithm is HS256.

---

## 2. User auth — SSO across `.9nau.com`

### 2.1. The players

- **`nau-sso`** (accounts.9nau.com) — the identity-provider UI for the ecosystem. Login, register,
  Telegram linking.
- **This repo's `app`** — can ALSO render its own login/register, via `AUTH_PROVIDER=local` (the
  default). See §2.1.1 below — this is the one real deviation from "accounts is the only app that
  renders login forms."
- **`api.9nau.com`** (this repo) — the token issuer. Validates credentials, mints JWTs, stores
  refresh sessions. The actual login/register/logout logic lives entirely here — `nau-sso` and
  `app`'s own local login are both just UIs calling these same endpoints.
- **Every other service** (`flownau`, `nauthenticity`, `zazu`) — JWT verifiers. Never mint tokens,
  never collect passwords.

### 2.1.1. `AUTH_PROVIDER` — local vs. SSO

This repo's `app` ships with its own `/login` and `/register` pages (added in
[ADR-010](../decisions/ADR-010-service-separation.md), so the repo can run standalone without
`nau-sso`). Controlled by an env var, read in two places that must stay in sync:

- `AUTH_PROVIDER` (server-side, `middleware.ts`) — `local` (default) or `sso`.
- `NEXT_PUBLIC_AUTH_PROVIDER` (client-side, `header.tsx`'s logout link) — same two values.

In `local` mode, `app`'s own `/login` and `/register` render the forms and call `api.9nau.com`
directly via server actions — no redirect to `nau-sso` at all. In `sso` mode, the old behavior:
redirect to `accounts.9nau.com` for both. Either way, the token issuance in §2.2–2.6 below is
identical — this setting only decides which app renders the FORM.

### 2.2. Tokens

| Token | Format | Lifetime | Where stored | Rotated on |
|---|---|---|---|---|
| **Access token** (`nau_at`) | JWT, HS256 initially | 1 hour | `HttpOnly; Secure; SameSite=Lax; Domain=.9nau.com; Path=/` cookie | every 1h via refresh |
| **Refresh token** (`nau_rt`) | Opaque 256-bit random string, bcrypt-hashed in `Session` table | 30 days | `HttpOnly; Secure; SameSite=Strict; Domain=.9nau.com; Path=/auth/refresh` cookie | every refresh (rotation) |

Access token JWT claims:

```json
{
  "sub": "user_cuid",
  "email": "user@example.com",
  "iss": "api.9nau.com",
  "aud": "nau-platform",
  "iat": 1713888000,
  "exp": 1713891600
}
```

### 2.3. Login flow

This is the `AUTH_PROVIDER=sso` flow, with `nau-sso` as the form. In `local` mode, swap
`accounts.9nau.com` for `app.9nau.com` throughout — the server action is `app`'s own
`auth-actions.ts` instead of `nau-sso`'s, calling the same `api.9nau.com/auth/login` endpoint.

```
1. Browser → accounts.9nau.com/login
2. User submits form to accounts.9nau.com server action
3. Server action → POST api.9nau.com/auth/login  { email, password }
4. api.9nau.com:
     - verify password (bcrypt)
     - generate accessToken (JWT, 15m)
     - generate refreshToken (random, 30d)
     - INSERT Session { userId, refreshTokenHash: bcrypt(refreshToken), expiresAt }
     - return { accessToken, refreshToken } to the server action (over nau-network)
5. accounts server action responds with:
     Set-Cookie: nau_at=<accessToken>;  HttpOnly; Secure; Domain=.9nau.com; SameSite=Lax;    Path=/;              Max-Age=3600
     Set-Cookie: nau_rt=<refreshToken>; HttpOnly; Secure; Domain=.9nau.com; SameSite=Strict; Path=/auth/refresh;  Max-Age=2592000
     302 → <continue>   (NO token in URL)
6. Browser follows redirect — cookies travel to all .9nau.com subdomains automatically.
```

### 2.4. Request flow (any consumer app)

```
1. Browser → flownau.9nau.com/dashboard
2. Browser sends nau_at cookie (travels on .9nau.com)
3. flownaŭ middleware (via `nau-auth`):
     jwtVerify(nau_at, config.secret)
     if valid → attach { userId, email } to request
     if invalid/missing → continue to step 5
4. Request handled.
5. If 401: client-side auto-refresh triggered (see 2.5).
```

### 2.5. Refresh flow

```
1. Consumer app's client-side middleware detects 401 on an authenticated request
2. → POST accounts.9nau.com/auth/refresh   (cookie nau_rt sent automatically; Path=/auth/refresh)
3. accounts server action → POST api.9nau.com/auth/refresh  { refreshToken: cookie.nau_rt }
4. api.9nau.com:
     - lookup Session WHERE refreshTokenHash = bcrypt_match(refreshToken) AND revokedAt IS NULL AND expiresAt > now()
     - if not found → 401 (client must re-login)
     - MARK current Session.revokedAt = now(), replacedBySessionId = newId
     - INSERT new Session (rotation)
     - mint new access + refresh tokens
     - return both
5. accounts responds with new Set-Cookie headers for nau_at and nau_rt
6. Original request retried with new nau_at
```

**Reuse detection (RFC 6749 §10.4):** if a refresh token is submitted that's already `revokedAt` (an attacker replayed a stolen refresh), **revoke the entire session chain** (walk `replacedBySessionId` forward, revoke all). Force the user to re-login everywhere.

### 2.6. Logout flow

```
POST accounts.9nau.com/auth/logout
  → server action calls api.9nau.com/auth/logout { refreshToken }
  → api.9nau.com marks Session.revokedAt
  → response clears both cookies:
      Set-Cookie: nau_at=; Max-Age=0; Domain=.9nau.com
      Set-Cookie: nau_rt=; Max-Age=0; Domain=.9nau.com; Path=/auth/refresh
```

### 2.7. Mobile auth (9naŭ mobile)

Cookies aren't practical for mobile. Instead:

- Login returns `{ accessToken, refreshToken }` in JSON response.
- Client stores in secure device storage (Keychain / EncryptedSharedPreferences).
- API calls use `Authorization: Bearer <accessToken>`.
- Refresh calls `POST /auth/refresh` with refreshToken in body.

---

## 3. CSRF protection

Cookie-based auth on browser clients is vulnerable to CSRF without mitigation.

### 3.1. Same-site cookies (first line of defense — real, verified against `nau-auth`'s `cookies.ts`)

- Access token: `SameSite=Lax` — blocks cross-site POST/PUT/DELETE/PATCH by default, allows top-level GET navigation.
- Refresh token: `SameSite=Strict` — never sent on cross-site requests at all. Scoped to `Path=/auth/refresh`.

This is the only CSRF mitigation actually in place today.

### 3.2. Double-submit cookie (planned second line of defense — not built)

`generateCsrfToken()` exists in `nau-auth`'s source, but nothing in `apps/api` or `apps/app` calls
it — confirmed by grep (`nau_csrf`, `CsrfGuard` appear nowhere outside that one function
definition). The design, for whenever it's wired up:

```
1. Server reads the user's nau_at. If valid, and a nau_csrf cookie doesn't exist:
     Set-Cookie: nau_csrf=<random>; SameSite=Strict; Domain=.9nau.com; Max-Age=3600
   (Note: NOT HttpOnly — the client-side code must be able to read it.)

2. Client-side code reads nau_csrf cookie and sends:
     x-nau-csrf: <random>
   header on every state-changing request.

3. Server checks:
     request.headers['x-nau-csrf'] === request.cookies['nau_csrf']
   → reject if mismatch.
```

### 3.3. Service-to-service and mobile are exempt (from the planned model)

- Service tokens travel via `Authorization: Bearer`, not cookies → no CSRF vector.
- Mobile tokens stored in secure device storage → no CSRF vector.

---

## 4. Service-to-service auth

### 4.1. What's actually implemented

A single shared secret (`AUTH_SECRET`, the same one used for user JWTs — see
`apps/api/src/common/guards/service-auth.guard.ts`) signs and verifies service-to-service calls
via `signServiceToken`/`verifyServiceToken` in
[`nau-auth`](https://github.com/samuelaure/nau-auth). This is **not** the per-service-secret
model §4.2 below originally planned — that design was written up but never built. No
`ServiceClient` table exists; there's nothing to look up `secretHash` by `iss` from. Confirmed by
reading the real guard code, not assumed from this doc's own earlier claims.

Token claims, as actually signed (`nau-auth`'s `signServiceToken`):

```json
{ "iss": "flownau", "aud": "nau-api", "exp": 1713888300, "iat": 1713888000 }
```

No `sub`, no `jti` (so no replay-prevention cache either — that's also still just a plan).

Making a call (e.g. flownaŭ calling naŭ API):

```ts
import { signServiceToken } from '@samuelaure/nau-auth'

const token = await signServiceToken({
  iss: 'flownau',
  aud: 'nau-api',
  secret: process.env.AUTH_SECRET,  // the shared secret, not a per-service one
  ttlSeconds: 60,
})

const res = await fetch('https://api.9nau.com/brands/:id/prompts', {
  headers: { Authorization: `Bearer ${token}` }
})
```

Receiving (naŭ API's `ServiceAuthGuard`, real code):

```ts
const token = extractBearerToken(req.headers['authorization'])
req.serviceClient = await verifyServiceToken(token, config.getOrThrow('AUTH_SECRET'))
```

That's the whole guard — it verifies the signature against the one shared secret and the `aud`
claim, nothing more.

### 4.2. The originally-planned per-service-secret model (not built)

Kept here as the design intent, not as current behavior — see §4.1 for what actually runs.

**Problem with a single shared secret:** if it leaks from one service, all service-to-service
calls are compromised, and there's no way to tell which service a leaked token came from.

**Planned model:** each caller service gets its own credentials in a `ServiceClient` table:

```
ServiceClient { id: "flownau",        secretHash: <bcrypt> }
ServiceClient { id: "nauthenticity",  secretHash: <bcrypt> }
ServiceClient { id: "zazu",           secretHash: <bcrypt> }
```

Each service would store its own secret in its own env var
(`FLOWNAU_SERVICE_SECRET`, etc.), sign with that instead of the shared `AUTH_SECRET`, and the
receiver would look up the expected secret by the token's `iss` claim rather than using one
secret for every caller. Add a `jti` claim and a short-TTL Redis cache on the receiver to reject
replays. None of this exists yet.

Full planned verification (would replace the real §4.1 guard above):

```
1. Parse Bearer token from Authorization header.
2. Decode header to get `iss` claim.
3. Lookup ServiceClient by iss. If not found or !isActive → 401.
4. Fetch secretHash; verify token signature using plaintext secret (from env lookup keyed by iss).
5. Verify aud === own service name.
6. Verify exp > now.
7. Verify jti not in recent-replay cache (Redis, 10min TTL).
8. If all pass → attach { service: iss } to request and proceed.
```

Rotation under this planned model, for reference:

```
1. Generate new secret.
2. INSERT new ServiceClient row with same id but new secretHash — KEEP the old one temporarily.
3. Deploy the new secret to the caller service first.
4. Verify calls are succeeding with the new secret.
5. Remove the old secretHash.
```

Rotating the actual shared `AUTH_SECRET` today has no such overlap window — it's one value, so
rotating it means a coordinated deploy across every service at once, or a brief window where some
services reject the others' tokens.

---

## 5. Cron auth

Cron routes (in flownaŭ: `/api/cron/*`) are hit by external schedulers, not by any user or platform service.

```
Authorization: Bearer <CRON_SECRET>
```

`CRON_SECRET` is a single secret shared between the scheduler and flownaŭ. Industry-standard for this class of job. Rotated annually.

Validation via ``nau-auth`/validateCronSecret()` — single helper, same across any app that has cron routes.

---

## 6. Authorization model (permissions)

Identity (authn) answers "who are you?" Authorization (authz) answers "are you allowed?".

### 6.1. What's actually implemented: per-request DB check, not token scopes

The access token carries no scopes or permissions — just `sub` (user id), as shown in §2.2. Every
route that needs authorization calls `assertMembership(userId, workspaceId)` (real method,
`apps/api/src/workspaces/workspaces.service.ts`), which queries `WorkspaceMember` directly on
every request rather than trusting anything embedded in the JWT. The scopes-in-the-token design
in §6.2 below was planned but never built — confirmed by grep: no `requireScope` decorator, no
`scope` claim, anywhere in the real code.

This is simpler than the planned model and has one real cost: every authorized request is a DB
read, not a JWT parse. For this app's traffic that tradeoff was never worth revisiting.

### 6.2. The originally-planned scope-based model (not built)

Kept as design intent. Access tokens would carry **scopes** (OAuth-style), not role names:

```ts
// Example scopes in access token
scope: "workspace:cmo4...:owner workspace:cmo5...:admin brand:cmb7...:write"
```

Each API route would declare required scopes, enforced by a decorator:

```ts
@requireAuth()
@Controller('/workspaces/:id/brands')
class BrandsController {
  @Delete(':brandId')
  @requireScope('workspace:{{id}}:owner')   // only workspace owners can delete brands
  deleteBrand(...) { ... }
}
```

### 6.3. Role → scope mapping (as planned, not current behavior)

| WorkspaceRole | Scopes granted for that workspace |
|---|---|
| `OWNER` | `workspace:<id>:owner workspace:<id>:admin workspace:<id>:member brand:<all brandIds>:write brand:<all brandIds>:read` |
| `ADMIN` | `workspace:<id>:admin workspace:<id>:member brand:<all brandIds>:write brand:<all brandIds>:read` |
| `MEMBER` | `workspace:<id>:member brand:<all brandIds>:read` |

Members can read brands and use the platform; only admins/owners can modify brands. Only owners can delete workspace or change ownership.

### 6.4. Brand-level membership (future)

Currently permissions are workspace-scoped. For SaaS teams where different people manage different brands within a workspace, a future `BrandMember` table is documented in [../future/brand-collaboration.md](../future/brand-collaboration.md).

---

## 7. The [`nau-auth`](https://github.com/samuelaure/nau-auth) package

Single shared library, published to GitHub Packages, consumed by every service that verifies
tokens. Real exports, by entry point (verified against the package's own `src/`, not the
originally-planned API surface):

```ts
// Core (@samuelaure/nau-auth)
verifyAccessToken(token, secret)
signServiceToken({ iss, aud, secret, ttlSeconds })
verifyServiceToken(token, secret, expectedAudience?)
extractBearerToken(authorizationHeader)
generateCsrfToken()   // exists, unused by any real consumer — see §3.2
verifyCsrfToken()     // same

// Cookies (@samuelaure/nau-auth)
buildAccessTokenCookie(token, opts)
buildRefreshTokenCookie(token, opts)
buildClearCookies(opts)

// NestJS (@samuelaure/nau-auth/nestjs)
JwtAuthGuard, ServiceAuthGuard  // real, used by apps/api
CurrentUser, CurrentService     // param decorators

// Next.js (@samuelaure/nau-auth/nextjs)
getSession(request), requireSession(request)
getSessionFromCookieStore(cookieStore)
getOrRefreshSession(request), getOrRefreshSessionFromCookieStore(cookieStore)
```

No `createAccessToken`/`createRefreshToken`/`hashRefreshToken` exports here at all — `apps/api`'s
own `AuthService` (this repo) signs access tokens directly via NestJS's own `JwtService`
(`this.jwt.sign(...)`), not through `nau-auth`. The shared package only ever VERIFIES tokens
(`verifyAccessToken`) — issuance is the API's own concern, which makes sense: it's the only
service that ever needs to issue one. `validateCronSecret()` doesn't exist in this package
either; cron auth (§5) is a plain string comparison inline in the cron route itself, wherever one
exists.

The package is HS256-only today — no JWKS/RS256 support, despite what an earlier version of this
doc said. The planned upgrade path (not scheduled, no target date):

1. Deploy new `api` version that signs with a private key + exposes JWKS at `/.well-known/jwks.json`.
2. Bump `nau-auth` to a version that verifies via JWKS, with fallback to HS256 during overlap.
3. Rolling-update all consumer services.
4. Remove the HS256 fallback.

---

## 8. Security principles

Marked ✅ where verified against real code, ⏳ where still just the plan.

1. ✅ **Never log tokens.** Access, refresh, service — redacted in logs. (CSRF tokens don't apply yet, since CSRF itself isn't wired up — see §3.2.)
2. ✅ **Never pass tokens in URLs.** No `?token=` query params. Ever.
3. ✅ **Never store refresh tokens in plaintext.** Only bcrypt hashes in DB (`Session.refreshTokenHash`).
4. ✅ **HttpOnly + Secure + SameSite on every auth cookie.** Verified in `nau-auth`'s `cookies.ts`.
5. ✅ **Short-lived access tokens.** 1 hour (`AuthService.login` returns `expiresIn: 3600` — not the 15 minutes an earlier version of this doc specified; that shorter value was the plan, never shipped). The refresh mechanism handles UX.
6. ✅ **One-time refresh tokens.** Rotated on every use (confirmed in `AuthService`'s refresh flow).
7. ⏳ **Per-service secrets.** Still one shared `AUTH_SECRET` for every service-to-service call — see §4.1.
8. ⏳ **CSRF guards on state-changing cookie-authenticated routes.** Not wired up anywhere — see §3.2.
9. ✅ **Rate limiting on auth routes.** `@Throttle` on login (5/15min) and register (9/15min) in `auth.controller.ts`, via `@nestjs/throttler` — not the "10 per IP per 15 min" an earlier version of this doc guessed at, the real limits differ per route.
10. ⏳ **Audit log of token events.** No `AuthAuditLog` table exists.

---

## 9. Migration from the previous model (historical)

For reference — not active practice.

| Old | New |
|---|---|
| `nau_token` cookie (30-day access-only JWT) | `nau_at` (15m access) + `nau_rt` (30d refresh) |
| Single `NAU_SERVICE_KEY` for all service calls | Per-service `ServiceClient` entries with per-caller secrets |
| Tokens forwarded via `?token=...` in redirect URLs | Cookies on `.9nau.com` only, no URL tokens |
| `jwt.decode()` (signature NOT verified) in nauthenticity | `jwtVerify()` via `nau-auth`, algorithm-agnostic |
| `document.cookie` write on `accounts.9nau.com` login | Server-side `Set-Cookie` with HttpOnly from accounts server action |

---

## 10. Related docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — where auth sits in the bigger picture
- [API-CONTRACT.md](API-CONTRACT.md) — auth requirements per endpoint
- [ENTITIES.md](ENTITIES.md) — User, Session, ServiceClient schemas
- [../packages/auth.md](../packages/auth.md) — `nau-auth` package reference
- [../decisions/ADR-004-auth-model.md](../decisions/ADR-004-auth-model.md) — why this model
- [../future/rs256-jwks-migration.md](../future/rs256-jwks-migration.md) — future asymmetric JWT upgrade
