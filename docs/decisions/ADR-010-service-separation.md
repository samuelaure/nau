# ADR-010 — Split the monorepo back into per-service repos

- **Status:** 🟢 Accepted
- **Date:** 2026-09-30

## Context

[ADR-005](ADR-005-monorepo-consolidation.md) and
[ADR-008](ADR-008-monorepo-consolidation.md) consolidated flownaŭ, nauthenticity, zazu, whatsnau,
and the identity app (`accounts`) into this repo in April 2026, for the reasons documented there
— shared tooling, a shared SDK, atomic cross-service refactors.

Five months later, with real usage of that structure, the actual outcomes didn't match the plan:

- **`@nau/sdk` never got adopted.** Zero real importers across any service, confirmed by grep —
  every app kept making plain `fetch` calls to sibling services instead. The monorepo didn't
  create the shared client it was partly justified by.
- **Development on flownau and nauthenticity continued in their own standalone repos in
  parallel**, not in the monorepo, for months after the consolidation (433 and 282 real commits
  respectively, verified via `git log`). The monorepo's own copies of those apps were a frozen
  snapshot from the migration date, not a living codebase — the "atomic cross-service refactor"
  benefit never materialized because the actual work wasn't happening here.
- **whatsnau had zero code coupling with anything else from day one** — no shared imports, its
  own npm workspace nested inside the pnpm one, its own Postgres/Redis. It was never a candidate
  for the benefits ADR-005 described; it just rode along.
- **The repo stopped reading as what it actually is.** naŭ is, at its core, a personal Second
  Brain (notes, journal, habits, actions) — that's `apps/api` + `apps/app`. A reviewer cloning
  this repo to understand that product instead found seven unrelated services bundled together,
  most of them further along in their own separate history than what was checked in here.

## Decision

**Pull flownau, nauthenticity, zazu, and whatsnau back out into their own repos.** Reconcile each
against its standalone repo's real history rather than discarding it — in every case checked, the
monorepo's content was the more current version (verified against the real production database's
`_prisma_migrations` table on the VPS before trusting either side's migration history, not
assumed from file dates), so each standalone repo was resynced forward to match, not overwritten
blind.

Split the identity app (`accounts`) in two along a real seam, rather than extracting it whole:

- **`nau-sso`** — the user-facing half (login, register, Telegram linking). Any user of any
  ecosystem app needs this.
- **`nau-hub`** — the operator-facing half (LLM usage dashboard, zazu admin). A different
  audience, a different access model (an `ADMIN_EMAIL` check, not a logged-in user).

Extract five shared packages that multiple services actually import (confirmed via grep, not
declared-but-unused) to their own repos, published to GitHub Packages as real npm dependencies:
`nau-types`, `nau-auth`, `nau-llm-client`, `nau-storage`, `nau-ui`. Two more (`@nau/config`,
`@nau/logger`) were declared as shared but had at most one real consumer — internalized into that
one consumer's own repo instead of becoming a sixth and seventh tiny package. `@nau/sdk` was
dropped outright, matching its own zero-importers finding above.

Add `AUTH_PROVIDER=local` to `apps/app` so this repo can run standalone without `nau-sso` at
all — the actual login logic already lived entirely in `apps/api`; `accounts` (now `nau-sso`) was
only ever a UI calling it over HTTP, so giving `app` its own login/register pages was a UI
addition, not new auth logic.

## Consequences

- This repo now contains exactly what the README says it does: a personal Second Brain, nothing
  more. Someone cloning it to evaluate that product doesn't wade through six unrelated services
  first.
- flownau↔nauthenticity's real integration (profile sync when a `SocialProfile` changes category)
  crosses a repo boundary now instead of a package boundary — it was already an HTTP call with a
  signed service JWT, not a DB join or a shared-code call, so this changes nothing about how it
  actually works, only where the two sides' code lives.
- Each repo needs its own CI/CD, its own `.env.example`, its own README — more files to keep
  consistent than one shared `tsconfig.base.json` and one set of workflows. Accepted as the
  tradeoff for the repo accurately representing one product.
- `origin/main` on this repo had not been pushed in months before this separation and still
  hasn't been as of this ADR — the separation work happened on a feature branch, verified
  standalone (typecheck + tests) at every step, and `main`'s push is deliberately held until a
  deploy plan exists for migrating the already-running production services without downtime.
