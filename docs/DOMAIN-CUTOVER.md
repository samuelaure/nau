# Domain cutover plan — 9nau.com → samuelaure.com

Status: **drafted, not executed.** No production domain change happens without Samuel's explicit
go-ahead. This file is the detailed plan referenced from `docs/SEPARATION-PLAN.md` Day 28.

Context: `9nau.com` expired and its nameservers already point at a parking service
(`dns-expired.com`) — Cloudflare is no longer authoritative for the zone. No users are on the
platform right now, so there's no live-traffic risk, but the plan assumes this happens only after
the full separation (nau-sso, nau-hub, whatsnau deployed with their own compose/Dockerfile/CI,
all services redeployed from their new per-repo images) is done and verified — see
`SEPARATION-PLAN.md` Days 23–27.

## 1. Subdomain map under `samuelaure.com` — mixed scheme (per Samuel's correction, 2026-12-01)

Revised from the original all-`.nau.`-nested proposal. Samuel's instruction: user-facing surfaces
get a flat `samuelaure.com` subdomain; anything that is not user-facing (internal API, admin, media
origin, webhooks, internal services) goes under `*.nau.samuelaure.com`.

| Service | User-facing? | Old (9nau.com) | New hostname | Notes |
|---|---|---|---|---|
| `nau` — app | Yes | `app.9nau.com` | `app.samuelaure.com` | the Second Brain UI |
| `nau-sso` | Yes | `accounts.9nau.com` | `login.samuelaure.com` | user-facing login/register/Telegram-link |
| `flownau` | Yes | `flownau.9nau.com` | `flownau.samuelaure.com` | content engine UI |
| `nauthenticity` | Yes | `nauthenticity.9nau.com` | `nauthenticity.samuelaure.com` | brand intelligence UI |
| `whatsnau` | Yes | — (never deployed) | `whatsnau.samuelaure.com` | WhatsApp CRM UI |
| `bjj-app` | Yes | — (separate project, already live) | `bjj.samuelaure.com` | **already deployed** — see below, not part of this cutover, included only to check for collisions |
| `nau` — api | No | `api.9nau.com` | `api.nau.samuelaure.com` | internal API, called by the above, not browsed directly by end users |
| `nau-hub` | No | — (never deployed) | `hub.nau.samuelaure.com` | operator-only admin panel (`ADMIN_EMAIL`-gated, not a logged-in user) |
| `zazu` dashboard | No | `zazu.9nau.com` | `dashboard.nau.samuelaure.com` | audit found this live despite being marked "retired" in an older memory note — it's an internal/admin surface, not end-user facing, so it goes under `.nau.` even though it's a browsable dashboard |
| R2 media origin | No | `media.9nau.com` | `media.nau.samuelaure.com` | CDN/storage origin, not a product surface — see §5 |
| Webhooks (Meta/WhatsApp callback paths) | No | n/a — paths on `whatsnau`'s own host today | served from `whatsnau.samuelaure.com` itself (user-facing host), **not** moved under `.nau.` | webhook *paths* live on the same host as the product they belong to; "internal" here means internal *services*, not every non-human-browsed URL. Flag to Samuel: if you'd rather webhooks hit a dedicated `.nau.` host instead of riding on the public app domain, that's a one-line change, but it adds a redirect hop Meta has to also tolerate |

**Open question for Samuel:** is `zazu`'s dashboard actually internal/operator-only, or does it have
real end users who'd expect a `samuelaure.com` host? The audit didn't establish who uses it — I
classified it as internal by analogy to `nau-hub`, but confirm before this table is final.

### bjj-app collision check (§3 of the request)

No collision. `bjj.samuelaure.com` is already live/planned per
`bjj-app/docs/plan-demo.md:14,22-23` — DNS at **Hostinger**, a plain `A` record to the VPS,
unproxied (confirmed via `bjj-app/infra/compose.app.yml:75`,
`traefik.http.routers.bjj-${BJJ_ENV}.rule=Host(\`${APP_HOST}\`)`). That doc explicitly notes it was
placed on `samuelaure.com` specifically *because* `9nau.com` had already expired
([nau#170](https://github.com/samuelaure/nau/issues/170)) — so `bjj.` is a precedent for exactly
this kind of flat subdomain, not a conflict with one. No proposed hostname above uses `bjj`,
`app`-bare-apex, or `www`, so there's no name collision with it or with the personal site's apex/
`www` (also on Hostinger, confirmed via `websites/samuelaure-web/package.json:8`).

**Consequence worth flagging:** `bjj.samuelaure.com`'s DNS already lives at Hostinger, unproxied,
pointed straight at the VPS. If `samuelaure.com`'s zone moves to Cloudflare (§4), that record needs
to be recreated there too (same A-record-to-VPS shape, decide proxied or not) as part of the same
cutover — it's a second real service depending on this domain's DNS, not just nau's services.

## 2. COOKIE_DOMAIN — the real cost of the mixed scheme

The original plan (everything under `.nau.samuelaure.com`) made this easy: one cookie domain,
contained, no leak risk. **The mixed scheme breaks that.** `app`, `nau-sso` (`login.`), `flownau`,
`nauthenticity`, and `whatsnau` are now on flat, sibling subdomains of `samuelaure.com` — a cookie
can only be shared across them if it's scoped to the bare `.samuelaure.com`, and a cookie scoped
there is sent to **every** subdomain of `samuelaure.com`, present and future: the personal site,
`bjj.samuelaure.com`, any client site or new product that ever lands there. That's not a theoretical
risk — `bjj-app` handles minors' data (per the vps-ops skill), and a different app's session cookie
arriving on every request to that domain is exactly the kind of cross-application leak the
`SameSite`/`Domain` cookie model exists to prevent. It also means the bjj-app's own cookies (if it
ever sets any scoped to `.samuelaure.com`) would be visible to naŭ's services too — the leak runs
both directions.

**Recommendation: do not widen `COOKIE_DOMAIN`. Move to redirect-based SSO instead of a shared
cookie.** Concretely:

- `nau-sso` (`login.samuelaure.com`) keeps its own session cookie scoped to **its own host only**
  (`login.samuelaure.com`, no leading dot) — never shared.
- Each user-facing app (`app.`, `flownau.`, `nauthenticity.`, `whatsnau.`) gets its own
  **first-party, host-only session cookie**, issued by that app itself after a redirect-based login
  flow: unauthenticated request → redirect to `login.samuelaure.com/authorize?redirect_uri=...` →
  user logs in once at `nau-sso` → `nau-sso` redirects back to the originating app with a
  short-lived, signed one-time code in the URL → that app's own backend exchanges the code for a
  session (server-to-server call to `nau-sso` or to `api.nau.samuelaure.com`, reusing the existing
  service-to-service JWT mechanism in `nau-auth`) and sets its **own** cookie. This is the same
  shape as "log in with Google" — nothing novel, and it reuses machinery (`verifyServiceToken`,
  `signServiceToken`) already in `nau-auth` today.
- A user still only logs in once per browser *session* in practice, because `nau-sso` itself stays
  logged in (its own host-only cookie) and can silently re-issue a code on the next app's redirect
  without showing the login form again — the UX cost is one extra redirect hop per app on first
  visit, not a login prompt per app.

**Implementation cost, honestly stated:** this is real work, not a config change like the rest of
this document — plan it as its own days in `SEPARATION-PLAN.md`, not folded into Day 28:
1. `nau-sso`: add an `/authorize` + `/callback`-issuing flow (OAuth-authorization-code-shaped, but
   doesn't need to *be* OAuth — a signed short-lived code is enough given every party is one
   person's own services). Rough size: comparable to the `AUTH_PROVIDER=sso` work already done.
2. Each of `app`, `flownau`, `nauthenticity`, `whatsnau`: add the redirect-out-on-401 and
   code-exchange-on-callback logic. `app` already has an `AUTH_PROVIDER` abstraction
   (`local`/`sso`) from the separation work — this becomes a third provider value
   (`AUTH_PROVIDER=redirect-sso` or similar) rather than a new concept; the other three apps need
   the equivalent wired in from scratch, since they never had `app`'s provider toggle.
3. Tests per app for the redirect/exchange flow, plus an end-to-end manual check logging in once
   and confirming it silently carries across to a second app's first visit.

**Cheaper alternative, if the above is more than you want to build right now:** keep
`COOKIE_DOMAIN` as a single shared value but accept it has to be the bare `.samuelaure.com`, and
mitigate the leak with a **distinct cookie name per product line** (e.g. `nau_at`/`nau_rt` only ever
read/written by naŭ's own services, `bjj_at`/`bjj_rt` for bjj-app, never reused) plus `SameSite=Lax`
and `Path=/` scoping already in place. This does **not** stop the cookie from being *sent* to every
subdomain — a differently-named cookie from an unrelated app is still transmitted on every request
to any `*.samuelaure.com` host, it's just ignored by apps that don't recognize its name — so it's a
mitigation, not a fix, and still means bjj-app's requests carry naŭ's session cookie on the wire
(readable by anything between the browser and bjj-app that isn't fully trusted, e.g. a future CDN
rule or compromised dependency on that other app). I'd only pick this if the redirect-SSO cost is
genuinely not worth it right now — flag which one you want before Days 23–28 proceed, since it
changes what nau-sso needs to expose.

Every place `COOKIE_DOMAIN`'s *current* value lives needs updating regardless of which option is
chosen (just to a different new value): `nau/apps/api/.../auth.controller.ts:30`,
`nauthenticity/.../auth-callback.controller.ts:125`, `nau-sso/src/app/actions.ts:12`, plus the real
`.env`/GitHub secret in every service (per the global env-var rule: `.env.example`, local
`.env.production`, the server's `~/apps/<service>/.env`, and the GitHub secret, together).

## 3. TLS / cert resolvers

Today: all 6 live routes use Traefik's `letsencrypt` resolver (TLS-ALPN-01) — works only because DNS
already points here; no Cloudflare token needed. A second resolver, `letsencrypt-dns` (DNS-01 via
Cloudflare, configured but unused), already exists in the gateway config.

Plan: **switch every router to `letsencrypt-dns` during this cutover**, not just carry
`letsencrypt` forward with new hostnames. Reasoning: TLS-ALPN-01 requires the domain to already
resolve to this server before a cert can issue — fine when DNS has been stable for a while, but it
means the first-ever request for a brand-new hostname needs DNS propagated *and* port 443 reachable
simultaneously, with no second path if anything's off. DNS-01 via Cloudflare has no such ordering
dependency and is also what the rest of your R2/Cloudflare-fronted infrastructure already assumes.
This is a Traefik label change per service (`acme.tlschallenge` → the DNS-01 resolver name) with
no code change — low risk, worth doing once while touching every router anyway rather than as a
separate future migration.

Requires `CLOUDFLARE_DNS_API_TOKEN` to be valid for whichever account holds `samuelaure.com`'s zone
— see point 4 below on where that zone actually needs to live.

## 4. samuelaure.com DNS: stay on Hostinger or move to Cloudflare?

**Move it to Cloudflare.** Current state (from the audit): `samuelaure.com` and `www` are on
Hostinger DNS, pointing at Hostinger's own hosting for the personal site — not the Hetzner VPS.
Reasons to move the zone rather than add VPS records on top of Hostinger's DNS:

- DNS-01 cert issuance (point 3) needs the `CLOUDFLARE_DNS_API_TOKEN` to control the zone that's
  being challenged. If `samuelaure.com`'s zone stays on Hostinger, DNS-01 for the new `*.nau.`
  subdomains isn't available at all, and every router falls back to TLS-ALPN-01 — reintroducing
  the exact first-request ordering fragility point 3 is trying to retire.
- Every other domain you operate (per `cloudflare-ops`) is already in the same Cloudflare account,
  same proxy/CDN behavior, same token scoping conventions. Keeping `samuelaure.com` on a different
  registrar's DNS forever is the kind of inconsistency the global rules already warn against
  ("prefer the boring, existing stack").
- The personal site's current Hostinger-hosted records (apex + `www`) can be recreated identically
  in Cloudflare before the cutover and verified before the old ones are removed — this is a
  DNS-provider move, not a hosting move; nothing about where `samuelaure-web` is actually served
  needs to change unless you want it to.

Mechanically: add `samuelaure.com` as a zone in the same Cloudflare account, copy the existing
apex/`www` records into it (verify they resolve identically from Cloudflare's nameservers before
switching), then update the nameservers at the registrar (Hostinger or wherever it's registered) to
Cloudflare's. This has its own propagation window (can take up to 24-48h depending on the
registrar/TTL) — do this step first and independently, well before touching any platform routing,
so it's already settled by the time the service cutover happens.

**One existing record this move must also carry over:** `bjj.samuelaure.com` is already a live/
planned Hostinger `A` record straight to the VPS, unproxied (§1 collision check) — it needs the
same record recreated in Cloudflare (same target, same proxy-off choice unless Samuel wants to
change that too) as part of this same zone move, not forgotten because it's a different repo's
concern.

## 5. R2 / `media.` — not exposing the bucket

Today: `media.9nau.com` is bound to `nau-storage`, which (per `cloudflare-ops`) also holds private
content (zazu voicenotes, mobile captures) — binding a custom domain to a bucket publishes **every**
object in it, confirmed as a real incident (`nau-storage/backups/` was world-readable for three
months previously). Do not just re-bind `media.nau.samuelaure.com` to the same bucket and call it
migrated — that repeats the exposure risk under a new name.

Plan:
1. Before cutover, split `nau-storage` into two buckets: one for content that is genuinely meant to
   be public (served via `media.`) and a separate, un-bound bucket for anything private (voicenotes,
   captures, anything currently reachable under a path like `backups/` or similar inside
   `nau-storage`). This needs an actual audit of `nau-storage`'s contents first — don't assume the
   current layout is "mostly public, some private" without checking which prefixes exist and what's
   in each.
2. Bind `media.nau.samuelaure.com` only to the bucket that's confirmed public-only.
3. Point the old public asset URLs' replacement at the new bucket/domain; nothing private gets a
   custom domain, full stop.
4. After cutover, purge Cloudflare's cache for anything that was served under `media.9nau.com` and
   re-verify with a `GET` (not just `HEAD` — they cache separately, per `cloudflare-ops`) that
   nothing old is still being served from a dangling cache entry.

This is real scoping work, not a DNS flip — flag it as its own sub-task in Days 23–27 rather than
something Day 28 can absorb at the last minute.

## 6. OAuth redirect URIs / webhooks

All of these are env-driven in code (no hardcoded domain in the repos themselves — confirmed in the
audit), so the code change is just the env var. But each one has a **second half that lives in an
external dashboard** and won't update itself:

- **Meta/Instagram OAuth** (flownau): redirect URI becomes
  `https://flownau.samuelaure.com/api/auth/instagram/callback` (flat hostname — flownau is
  user-facing per the mixed scheme in §1). Must be added to the Meta Developer Console's allowed
  redirect URIs for that app *before* the env var changes in production, so there's no window
  where the registered URI and the live one disagree.
- **WhatsApp Business webhook** (whatsnau): webhook URL becomes
  `https://whatsnau.samuelaure.com/<webhook-path>` (flat hostname, same reasoning — exact path per
  `webhook.controller.ts`, confirm when whatsnau is actually deployed in Days 25/27, since it isn't
  live today and its current registered URL in Meta's dashboard is unverified). Needs the same
  "register new URL first" ordering, plus re-verifying `WHATSAPP_VERIFY_TOKEN` still matches.
- **Telegram/zazu**: no `setWebhook` call found in the audit (looks like polling mode) — likely
  needs no BotFather change, but confirm zazu's actual transport mode when redeploying it, rather
  than assuming.

## 7. `privacy@9nau.com`

Hardcoded in `whatsnau/packages/frontend/.../PrivacyPolicy.tsx:46,122`, likely required by Meta for
WhatsApp Business verification. This is a real inbox dependency, not a cosmetic URL:
1. Decide the new address (`privacy@samuelaure.com`? a platform-specific one?) with Samuel.
2. Confirm mail actually routes to it before changing the code — Meta or any user clicking the link
   should not hit a dead address even for a day.
3. Update the two code references and redeploy whatsnau.
4. Keep `privacy@9nau.com` forwarding (if even possible given the domain is parked) is likely not
   an option — flag to Samuel that there may be a gap where old links (if any exist anywhere
   external, e.g. cached by Meta) point at a dead address with no forwarding possible.

## Sequencing summary

1. (Independent, can start anytime) Move `samuelaure.com`'s DNS zone to Cloudflare — §4.
2. (Part of Days 23–27) Finish nau-sso/nau-hub/whatsnau packaging and deploy the fully-separated
   platform — not part of this file's scope, tracked in `SEPARATION-PLAN.md`.
3. (Part of Days 23–27) Audit and split `nau-storage` bucket contents — §5.
4. **Approval gate** — confirm with Samuel: subdomain names (§1), new `privacy@` address (§7), and
   that the separated platform is verified working before any DNS cutover.
5. Register new OAuth/webhook URLs in Meta's dashboard (§6) — before flipping env vars.
6. Flip `COOKIE_DOMAIN` and all service URL env vars, redeploy (§2).
7. Switch Traefik routers to the new hostnames + `letsencrypt-dns` resolver (§3).
8. Bind `media.nau.samuelaure.com` to the verified-public-only bucket only (§5).
9. Purge Cloudflare cache for old `media.9nau.com` paths, verify with GET (§5).
10. Confirm every service reachable end-to-end on the new domain before calling this done.

## Manual changes only Samuel can do (checklist)

- [ ] Confirm or correct the mixed subdomain map (§1) — specifically whether zazu's dashboard is
      really internal-only (`dashboard.nau.samuelaure.com`) or needs a user-facing flat host.
- [ ] Decide: redirect-based SSO (real work, no cookie leak) vs. shared `.samuelaure.com` cookie
      with per-product cookie names (cheap, partial mitigation only) — §2. This decision changes
      what gets built in Days 23–28, so it blocks scheduling those days, not just the final cutover.
- [ ] Move `samuelaure.com`'s DNS zone from Hostinger to Cloudflare, update nameservers at the
      registrar (§4) — needs registrar/Cloudflare account access only Samuel has. Must also carry
      over the existing `bjj.samuelaure.com` record (§4).
- [ ] Add the new Instagram OAuth redirect URI in Meta's Developer Console (§6).
- [ ] Add/update the WhatsApp Business webhook URL and re-verify the verify token in Meta's
      dashboard (§6), once whatsnau is actually deployed.
- [ ] Decide the new `privacy@` address and confirm it actually receives mail (§7).
- [ ] Give final go-ahead to execute the production DNS/Traefik cutover (approval gate above).
