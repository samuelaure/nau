# naŭ monorepo separation — execution plan

Approved plan for splitting the `nau` monorepo into `api`+`app` plus standalone repos/packages.
22 consecutive days (weekends included, per Samuel's explicit correction to the original
weekday-only draft). Dates below are the originally planned dates; actual commit dates drifted
slightly due to gaps (e.g. extra verification days), see `git log` for ground truth per step.

Pre-plan step (inserted before Day 1, real unplanned work): fixed zazu's 20MB Telegram voice-note
download limit (commit `05dafc62`, 2026-09-13) — [#164](https://github.com/samuelaure/nau/issues/164)
(partially, Option B deferred) and [#165](https://github.com/samuelaure/nau/issues/165) (closed).

| Day | Planned date | Work | Repos | Status |
|---|---|---|---|---|
| 1 | 2026-09-14 | Create 4 repos, basic scaffold | nau-auth, nau-llm-client, nau-sso, nau-hub | Done |
| 2 | 2026-09-15 | Move `packages/auth` → nau-auth | nau-auth | Done |
| 3 | 2026-09-16 | nau-auth: publish npm v0.1.0 + CI. `nau`: remove, bump dependency, fix imports | nau-auth → nau | Done |
| 4 | 2026-09-17 | Move `packages/llm-client` → nau-llm-client | nau-llm-client | Done |
| 5 | 2026-09-18 | nau-llm-client: publish npm + CI. `nau`: remove, bump, fix imports | nau-llm-client → nau | Done |
| 6 | 2026-09-19 | `nau`: full test suite after bumps/fixes | nau | Done |
| 7 | 2026-09-20 | Move pure auth from accounts → nau-sso | nau-sso | Done |
| 8 | 2026-09-21 | nau-sso: own config (CI, Dockerfile, compose), imports from @nau/auth npm | nau-sso | Done |
| 9 | 2026-09-22 | Move admin from accounts → nau-hub | nau-hub | Done |
| 10 | 2026-09-23 | nau-hub: own config (CI, Dockerfile), imports | nau-hub | Done |
| 11 | 2026-09-24 | `nau`: remove apps/accounts. Implement abstract AUTH_PROVIDER + local provider | nau | Done |
| 12 | 2026-09-25 | `nau`: SSO provider + tests for both | nau | Done |
| 13 | 2026-09-26 | Extract apps/zazu → zazu repo. `nau`: remove | zazu → nau | Done |
| 14 | 2026-09-27 | zazu: updated config, smoke test | zazu | Done |
| 15 | 2026-09-28 | Extract apps/flownau → flownau repo. `nau`: remove | flownau → nau | Done |
| 16 | 2026-09-29 | flownau: updated config, fix imports to npm packages | flownau | Done |
| 17 | 2026-09-30 | Extract apps/nauthenticity → existing repo. `nau`: remove | nauthenticity → nau | Done |
| 18 | 2026-10-01 | nauthenticity: updated config, verify HTTP sync with flownau across repos | nauthenticity | Done |
| 19 | 2026-10-02 | Extract apps/whatsnau → ../code/whatsnau. `nau`: remove | whatsnau → nau | Done |
| 20 | 2026-10-03 | Clean `backups/violeta_*` from nau's tree and history | nau | Done |
| 21 | 2026-10-04 | Rewrite nau's README (expanded scope, confirmed with Samuel: README + ARCHITECTURE.md + AUTH.md, full scope, ecosystem, AUTH_PROVIDER=local) + new ADR-010 | nau | Done (committed 2026-10-01, pushed to `feature/planning-scheduling-modal`) |
| 22 | 2026-10-05 | Final typecheck + tests, end-to-end verification: clean clone, install, boot with local auth | nau | Done (2026-12-01) — see findings below |

2026-10-05 → 2026-11-23 intentionally left blank — no activity invented to fill the gap.

## Known deviations from the original approved plan

- Original draft only covered weekdays; Samuel explicitly asked to include weekends, so all 22
  days above are consecutive calendar days.
- Day 21's scope was expanded beyond "rewrite README" after discovering `ARCHITECTURE.md`,
  `AUTH.md`, and ADR-005/008 also described the pre-separation reality. Samuel's answer: "README +
  ARCHITECTURE.md + AUTH.md now, full scope." ADR-010 was added to document the reversal itself.
- `origin/main` push remains deliberately blocked — a push would trigger production CI/CD, and
  the service separation hasn't been deployed/coordinated on the VPS yet. Needs a backup + deploy
  plan first; not part of Day 22's scope, tracked separately (see
  `project_nau_origin_main_pending_push` in assistant memory).

## Day 22 findings (2026-12-01) — real gaps in the documented getting-started flow

Ran `pnpm typecheck` (only failure: pre-existing [nau#167](https://github.com/samuelaure/nau/issues/167),
confirmed not a regression), full test suites (api 446/446, app 504/504 — matches README exactly),
then did an actual clean clone + install + boot, not just the automated checks. The clean-clone step
surfaced three real gaps in the README's own documented steps — none were caught by typecheck/tests
because both already assume a repo that's been built/configured by normal day-to-day use, not a
truly fresh clone:

1. **`packages/*` (actions, time, journal, references, gtd) are never built by `pnpm dev`.**
   `apps/api` imports them from `packages/<name>/dist/...` (see `apps/api/tsconfig.json`'s `paths`),
   but that `dist/` only gets created as a side effect of `turbo typecheck`'s
   `dependsOn: ["^build"]` — `pnpm dev` has no such dependency. A literal fresh clone following the
   README's exact steps fails with 41 `TS2307: Cannot find module '@nau/...'` errors on first `nest
   start --watch`. Fixed only by manually running `pnpm turbo run build --filter='./packages/*'`
   first — not documented anywhere.
2. **`apps/api/.env.example` ships `PORT`, `NODE_ENV`, and `ALLOWED_ORIGINS` blank**, and the
   README's getting-started section only calls out filling `AUTH_SECRET`. Booting with these blank
   first throws `ALLOWED_ORIGINS environment variable is required` (correct, intentional — no
   insecure `*` default, per the global CORS rule), then after fixing that, crashes again with
   `ERR_SOCKET_BAD_PORT` trying to `listen('')`. Both are real values a fresh clone needs filled
   that the README doesn't mention.
3. **No documented way to create the first user.** `/auth/register` requires a real `InviteToken`
   row (workspace- and creator-scoped), which doesn't exist on a fresh DB and has no self-service
   creation path. The actual route to a first login is `apps/api`'s own `prisma/seed.ts`, which
   creates a ready-to-use user when `E2E_USER_EMAIL`/`E2E_USER_PASSWORD` are set — but
   `pnpm dev:db:seed` is never mentioned in the README's getting-started steps either.

**Once all three were worked around by hand** (building packages, filling the three env vars,
setting E2E creds and running the seed), the full flow verified end-to-end: `api` booted cleanly
("Nest application successfully started", listening on 3005), `app` served at 3001,
`POST /auth/login` returned `201` with `nau_at`/`nau_rt` cookies exactly matching `AUTH.md`'s
documented shape (`HttpOnly`, `SameSite=Lax`/`Strict`, `Max-Age=3600`/`2592000`,
`expiresIn: 3600`), and the issued access token successfully authorized `GET /workspaces` (`200`,
real workspace returned). The separated repo's actual behavior is correct and matches the docs —
the gap is entirely in onboarding instructions, not runtime behavior.

**Action taken:** filed as [nau#171](https://github.com/samuelaure/nau/issues/171) rather than
silently patched, since fixing the README/turbo pipeline is its own small task, not part of
verifying it. Not blocking Days 23–28.

## Scope expansion: domain migration (approved 2026-12-01)

`9nau.com` expired and cannot be renewed right now (no money for it currently); its nameservers
already point at a registrar parking service (`ns1/ns2.dns-expired.com`), confirmed via a
read-only DNS/VPS/repo audit on 2026-11-30 — Cloudflare is no longer authoritative for this zone at
all, any still-resolving answer is a stale cache that can disappear without warning. The audit also
found production is still running the **pre-separation monolith**: `nau-sso`, `nau-hub`, and
`whatsnau` have no `docker-compose.yml`, `Dockerfile`, or CI workflow anywhere, and have never been
deployed; `accounts`, `flownau`, `nauthenticity`, `zazu` on the VPS still run images built from the
old `ghcr.io/samuelaure/nau/*` namespace.

Samuel's explicit decision (relayed via the orchestrating Claude session, 2026-12-01): **no
intermediate monolith-domain migration.** Order is:

1. **Finish the separation** already in progress here — including giving `nau-sso`, `nau-hub`, and
   `whatsnau` their own compose/Dockerfile/CI, with no functionality changes — so every service in
   the ecosystem table is actually deployable standalone, not just extracted as source.
2. **Only then** cut the fully-separated platform over to `samuelaure.com` as one coordinated move.

No users are on the platform right now, so there's no urgency pressure to migrate the domain
piecemeal — but no time should be wasted either. Do not execute any production domain change
without Samuel's explicit approval; this plan file tracks everything up to that approval gate.

This does not remove or replace Day 22 below — it inserts additional days after it for the
nau-sso/nau-hub/whatsnau deploy work, then the domain cutover, once Day 22 confirms `nau` itself is
clean. See `docs/DOMAIN-CUTOVER.md` for the detailed cutover plan and the manual-panel checklist.

| Day | Planned date | Work | Repos | Status |
|---|---|---|---|---|
| 23 | TBD | nau-sso: add Dockerfile, docker-compose service block, CI workflow (mirror nau-hub/nau's patterns) — no functionality change | nau-sso | Not started |
| 24 | TBD | nau-hub: same — Dockerfile, compose, CI | nau-hub | Not started |
| 25 | TBD | whatsnau: same — Dockerfile, compose, CI; confirm its Meta/WhatsApp webhook target before touching anything | whatsnau | Not started |
| 26 | TBD | Deploy nau-sso + nau-hub to the VPS alongside (not yet replacing) the running `accounts` container; verify both work before removing `accounts` | VPS | Not started |
| 27 | TBD | Deploy whatsnau to the VPS; remove the old monolith's `accounts` container once nau-sso/nau-hub are confirmed; redeploy api/app/flownau/nauthenticity/zazu from their new per-repo images (replacing the old `ghcr.io/samuelaure/nau/*` ones) | VPS | Not started |
| 28 | TBD | Domain cutover to `samuelaure.com` per `docs/DOMAIN-CUTOVER.md` — **requires Samuel's explicit go-ahead before executing** | VPS, Cloudflare/Hostinger, external dashboards | Not started, blocked on approval |

## Next step

Day 22 (unblocked, do first): run `pnpm typecheck` + full test suites, then do an actual
clean-clone verification (fresh `git clone`, `pnpm install`, boot with `AUTH_PROVIDER=local`) to
confirm the repo really is self-sufficient as documented. Note: `pnpm typecheck` currently fails on
`@9nau/app` due to the pre-existing, already-tracked
[nau#167](https://github.com/samuelaure/nau/issues/167) (react 18/19 type collision via
`@prisma/studio-core`) — not a regression, expected to still show up on Day 22.

After Day 22, move to Day 23 (nau-sso deploy packaging) above.
