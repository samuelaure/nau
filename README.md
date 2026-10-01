# naŭ

A personal "second brain" — notes, journal, habits, and actions (GTD-style), unified in one
editor with AI-assisted triage and synthesis. This repo is **`api` + `app`**: the backend and
web client of naŭ itself.

## Part of a larger ecosystem

naŭ started as this one product, then grew brand-intelligence and content-automation services
around it. Each of those now lives in its own repo, talking to this one over HTTP, not by
importing its code:

| Repo | What it is |
|---|---|
| **nau** (this repo) | naŭ itself — the Second Brain. `api` (NestJS) + `app` (Next.js). |
| [`nau-sso`](https://github.com/samuelaure/nau-sso) | Login, register, Telegram account linking — shared across the ecosystem. |
| [`nau-hub`](https://github.com/samuelaure/nau-hub) | Admin panel — LLM usage dashboard, zazŭ user/broadcast management. |
| [`flownau`](https://github.com/samuelaure/flownau) | Content engine — ideation → composition → video render → Instagram publish. |
| [`nauthenticity`](https://github.com/samuelaure/nauthenticity) | Brand intelligence — scraping, transcription, embeddings, comment suggestions. |
| [`zazu`](https://github.com/samuelaure/zazu) | Telegram bot — voice journal capture, triage, proactive delivery. |
| [`whatsnau`](https://github.com/samuelaure/whatsnau) | WhatsApp CRM. Independent product, no code coupling with the rest. |
| [`nau-mobile`](https://github.com/samuelaure/nau-mobile) | Mobile capture app (Expo), local-first. |

Five small packages are shared across the services that need them — JWT auth
([`nau-auth`](https://github.com/samuelaure/nau-auth)), canonical types
([`nau-types`](https://github.com/samuelaure/nau-types)), an LLM client with usage tracking
([`nau-llm-client`](https://github.com/samuelaure/nau-llm-client)), an R2 storage client
([`nau-storage`](https://github.com/samuelaure/nau-storage)), and a small design system
([`nau-ui`](https://github.com/samuelaure/nau-ui)) — published as real npm packages via GitHub
Packages, not symlinked workspace code. **This repo doesn't require any of the others to run.**
See [AUTH\_PROVIDER](#auth) below for how login works standalone.

## What's inside

| Path | What it is |
|---|---|
| `apps/api` | NestJS backend. Owns users, workspaces, blocks, journal entries, actions, references, time/scheduling. Issues JWTs. |
| `apps/app` | Next.js (App Router) web client — the block editor, journal view, actions inbox, search. |
| `packages/actions` | Domain rules for actionable items — actions, habits, projects, routines. |
| `packages/gtd` | The flow connecting naŭ's modules — trays and movement between them. |
| `packages/journal` | Journal domain rules — entry shape, synthesis shape. |
| `packages/references` | References domain rules — notes, organization, review intent. |
| `packages/time` | Time systems — periods, scales, recurrence. |
| `packages/nau-core` | Shared dashboard/schedule helpers used by `app`. |

Each `packages/*` here is domain logic specific to naŭ itself (not reused by the other
ecosystem repos) — that's why these stayed in this repo instead of becoming published packages.

## Stack

- **Backend:** NestJS · Prisma 7 · PostgreSQL · Redis (BullMQ)
- **Frontend:** Next.js 14 (App Router) · React 18
- **Tooling:** pnpm workspaces · Turborepo · TypeScript 5

## Getting started

Requires Node 22 and pnpm 10 (see `.nvmrc` / `packageManager` in `package.json`).

```bash
# Install dependencies
pnpm install

# Copy env templates and fill in AUTH_SECRET (any 32+ char string works for local dev)
cp .env.example .env.development
cp apps/api/.env.example apps/api/.env.development
cp apps/app/.env.development.example apps/app/.env.development

# Start local Postgres + Redis (Docker)
pnpm infra:up

# Apply migrations and generate the Prisma client
cd apps/api && pnpm dev:db:migrate:deploy && pnpm dev:prisma:g && cd ../..

# Run both api and app in dev mode
pnpm dev
# api → http://localhost:3005
# app → http://localhost:3001

# Typecheck everything
pnpm typecheck

# Run tests
pnpm --filter=@9nau/api test
pnpm --filter=@9nau/app test
```

### Auth without the rest of the ecosystem {#auth}

`app` ships with its own `/login` and `/register` — the actual auth logic (password check,
token issuance) lives entirely in `apps/api`, so no other service needs to be running to sign
in. This is controlled by `AUTH_PROVIDER` in `apps/app`'s env:

- `AUTH_PROVIDER=local` (default) — `app` renders its own login/register pages.
- `AUTH_PROVIDER=sso` — redirects to a separate [`nau-sso`](https://github.com/samuelaure/nau-sso)
  instance instead, for the real multi-app ecosystem deployment where login is shared across
  `app`, `nau-hub`, and future apps.

Either way, registration requires an invite token (`naŭ is currently by invitation only` — there's
no public sign-up flow yet).

### Credentials you don't need

Nothing in `apps/api` or `apps/app` requires third-party credentials (OpenAI, Telegram, Apify,
R2) to run or to pass the test suite — those integrations live in the other ecosystem repos.

## Tests

- `apps/api`: Jest, 446 tests.
- `apps/app`: Jest + Testing Library, 504 tests.

Both suites mock their external dependencies (Prisma, HTTP calls to sibling services) — no real
database or network access needed to run them.

## Architecture

See [`docs/platform/ARCHITECTURE.md`](docs/platform/ARCHITECTURE.md) for how this repo fits into
the naŭ ecosystem, entity ownership rules, and data flow diagrams.

Auth model: [`docs/platform/AUTH.md`](docs/platform/AUTH.md)
API contract: [`docs/platform/API-CONTRACT.md`](docs/platform/API-CONTRACT.md)
Decisions (ADRs): [`docs/decisions/`](docs/decisions/)
