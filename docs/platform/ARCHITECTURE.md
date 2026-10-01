# naŭ — Architecture

> The big picture: what the ecosystem does, how services cooperate, and who owns which data.
>
> This file describes the **naŭ ecosystem**, not just this repo. This repo (`nau`) is one of
> several — see the table in the [README](../../README.md) for the full list. Historically all
> of this lived in one monorepo (see [ADR-005](../decisions/ADR-005-monorepo-consolidation.md)
> and [ADR-008](../decisions/ADR-008-monorepo-consolidation.md)); as of
> [ADR-010](../decisions/ADR-010-service-separation.md) each service was split back out into its
> own repo, communicating over HTTP instead of shared code.

---

## 1. Ecosystem purpose

naŭ started as — and remains, at its core — a **personal Second Brain**: notes, journal, habits,
and GTD-style actions, unified in one editor with AI-assisted triage. That's this repo.

Brand-intelligence and content-automation services were built around it later, for a different
use case (creators managing a fleet of social-media brands):

- **Centralized identity** (this repo's `api`) — one account, one workspace, accessed from every app.
- **Second Brain** (this repo's `app`) — the personal productivity block editor.
- **Content automation** (flownaŭ) — ideation → composition → render → publish, per owned social profile.
- **Brand intelligence** (nauthenticity) — scraping, transcription, semantic search, competitor benchmarking.
- **Comment engagement** (nauthenticity + zazu) — AI-generated comment suggestions delivered via Telegram.
- **Mobile capture** (naŭ mobile) — in-context Instagram overlay, separate repo, local-first.
- **WhatsApp CRM** (whatsnaŭ) — standalone, no coupling with the rest.

Whether this is "one platform" or "several products under one name" depends on which piece you're
looking at: the identity layer (`api` + `nau-sso`) is genuinely shared infrastructure; whatsnaŭ is
an unrelated product that happens to live in the same account.

---

## 2. Services and responsibilities

| Service | Repo | Type | Role | Tech |
|---|---|---|---|---|
| **naŭ API** (`api.9nau.com`) | this repo, `apps/api` | Backend | **Ecosystem control plane.** Owns User, Workspace, Block, JournalEntry, Action, Reference, Session. Issues JWTs. Authoritative for identity. | NestJS, PostgreSQL, Prisma |
| **naŭ app** (`app.9nau.com`) | this repo, `apps/app` | Frontend | The Second Brain UI — blocks, journal, actions, references, search. Has its own login (`AUTH_PROVIDER=local`) or defers to `nau-sso`. | Next.js 14 |
| **nau-sso** (`accounts.9nau.com`) | [`nau-sso`](https://github.com/samuelaure/nau-sso) | Frontend | SSO identity provider UI for the ecosystem. Login, register, Telegram linking. Owns zero data — proxies to naŭ API. | Next.js 14 (server actions) |
| **nau-hub** | [`nau-hub`](https://github.com/samuelaure/nau-hub) | Frontend | Admin panel — LLM usage dashboard, zazŭ user/broadcast management. | Next.js 14 |
| **flownaŭ** (`flownau.9nau.com`) | [`flownau`](https://github.com/samuelaure/flownau) | Full-stack | Content engine: ideation, composition, video rendering (Remotion), Instagram publishing. Owns Assets, Compositions, Templates, RenderJobs. | Next.js, PostgreSQL, Prisma, BullMQ, Remotion |
| **nauthenticity** (`nauthenticity.9nau.com`) | [`nauthenticity`](https://github.com/samuelaure/nauthenticity) | Full-stack | Brand intelligence: Instagram scraping (Apify), transcription, semantic search, InspoBase, comment generation. | NestJS, PostgreSQL + pgvector, Prisma, BullMQ |
| **zazŭ** | [`zazu`](https://github.com/samuelaure/zazu) | Backend | Telegram bot for voice journaling, daily briefs, comment suggestions, platform commands. | Node.js, Telegraf |
| **whatsnaŭ** | [`whatsnau`](https://github.com/samuelaure/whatsnau) | Standalone | WhatsApp CRM. No integration with the rest of the ecosystem — zero shared code, own database. | Node.js, Prisma, React/Vite |
| **naŭ mobile** | [`nau-mobile`](https://github.com/samuelaure/nau-mobile) | Mobile | Instagram capture overlay, voice capture, mobile access to the Second Brain. Local-first. | Expo / React Native |

---

## 3. Entity ownership — the central table

Every entity has exactly one owning service. When in doubt, this table wins.

| Entity | Owned by | Referenced by |
|---|---|---|
| `User` | naŭ API | All services (via `sub` claim in JWT) |
| `Session` | naŭ API | — |
| `Workspace` | naŭ API | flownaŭ, nauthenticity, zazu (as `workspaceId` string) |
| `WorkspaceMember` | naŭ API | — |
| `Brand` | naŭ API | flownaŭ, nauthenticity, zazu (as `brandId` string) |
| `SocialProfile` | naŭ API | flownaŭ, nauthenticity, zazu (as `socialProfileId` string) |
| `Prompt` | naŭ API | flownaŭ, nauthenticity, zazu (consumed by `ownerType` + `ownerId` + `type`) |
| `Block`, `JournalEntry`, `Action`, `Reference`, `Planning` | naŭ API (Second Brain subsystem, this repo) | naŭ app, naŭ mobile |
| `SocialProfileCredentials` (OAuth tokens for OWNED profiles) | flownaŭ | — |
| `Asset`, `Template`, `Composition`, `RenderJob`, `ContentPlan`, `ContentIdea` | flownaŭ | — |
| `Post`, `Media`, `Transcript`, `Embedding`, `ScrapingRun` | nauthenticity | — |
| `InspoItem`, `BrandSynthesis`, `CommentFeedback` | nauthenticity | — |
| `Message`, `Voicenote`, `NotificationQueue` | zazu | — |

See [ENTITIES.md](ENTITIES.md) for field-by-field schemas (Second Brain entities; the other
repos keep their own entity docs now).

---

## 4. Rules of the ecosystem

These are non-negotiable invariants, verified against the real code as of this repo's current
state — not aspirational.

1. **Identity centralization.** User, Workspace, Brand, SocialProfile, and Prompt are owned by
   naŭ API. No other service creates or duplicates these tables.
2. **Reference by ID, never by value.** Downstream services store `workspaceId`, `brandId`,
   `socialProfileId` as strings. They never clone name, timezone, voicePrompt, etc.
3. **One entity per concept, even across roles.** A `SocialProfile` is a `SocialProfile` whether
   it's owned for publishing or monitored for benchmark. The `role` field distinguishes, not a
   separate table.
4. **One prompt table for all prompts.** No per-feature prompt tables. `Prompt.ownerType` +
   `Prompt.type` covers every use case.
5. **One auth vocabulary.** All JWTs verified via the shared [`nau-auth`](https://github.com/samuelaure/nau-auth)
   package. See [AUTH.md](AUTH.md) for what's actually implemented versus still a shared secret.
6. **Per-service databases.** Each service owns its own Postgres instance. Cross-service reads
   happen via API, not DB JOINs.
7. **Domain boundaries are enforced in code.** If service A needs data owned by service B, it
   calls service B's API. No direct DB access across boundaries.

**On rule 6 of the old version of this doc** ("all apps consume the API via `@nau/sdk`"): that
package existed in the monorepo with zero real importers — confirmed by grep before the
separation, not assumed. It was never adopted; every app makes plain `fetch` calls to sibling
services instead. Dropped from this list rather than carried forward as aspirational.

---

## 5. Data flow

### 5.1. User-initiated brand creation

```
User at flownau.9nau.com/dashboard
    │ clicks "Create brand"
    ▼
flownau Next.js server action
    │ fetch to api.9nau.com
    ▼
api.9nau.com  POST /workspaces/:id/brands
    │ JWT user auth
    │ assertMembership(user, workspace)
    │ create Brand row
    ▼
return { brand }
    │
    ▼ (async, lazy)
nauthenticity + flownaŭ create domain rows on first query — Brand is addressable
by id, domain rows are optional until needed
```

### 5.2. Content idea ingestion from mobile capture

```
User taps "Send to InspoBase" on naŭ mobile (Instagram overlay)
    │
    ▼
POST api.9nau.com/triage  (user JWT)
    │ classify capture → InspoBase intent
    ▼
POST nauthenticity.9nau.com/api/v1/brands/:id/inspo  (service JWT)
    │ create InspoItem { brandId, sourceUrl, status: PENDING }
    ▼
ingestion worker picks up → scrape via Apify → create Post → transcribe → embed
    │
    ▼
(later) flownaŭ reads InspoBase → generates ContentIdea → Composition → ...
```

### 5.3. Daily content ideation cron

```
flownaŭ cron /api/cron/ideation (CRON_SECRET)
    │ for each Brand with automaticAutoApprove
    │ fetch Brand + Prompts (VOICE, IDEAS_FRAMEWORK, CONTENT_PERSONA) from api.9nau.com
    │ fetch InspoBase digest from nauthenticity
    │ generate ideas via OpenAI
    │ persist ContentIdea rows
    ▼
(next cron) composer → select template → build Composition
    ▼
(next cron) renderer → Remotion render → upload to R2
    ▼
(next cron) publisher → Instagram Graph API
```

### 5.4. Comment suggestion (reactive)

```
User taps "Suggest comment" on naŭ mobile (for a target post)
    │
    ▼
POST nauthenticity.9nau.com/api/v1/brands/:id/comment-suggestions  (user JWT)
    │ body: { postUrl }
    │ scrape post, fetch Brand + commentStrategy prompt from naŭ API
    │ generate suggestions via OpenAI
    │ deliver via Telegram through zazu
    ▼
User taps "Use this comment" → feedback logged in CommentFeedback
```

### 5.5. Brand benchmark chat

```
User opens nauthenticity.9nau.com/brands/:id/benchmark/:profileId/chat
    │
    ▼
User asks "What tone does @nike use in reels?"
    │ embed query via OpenAI
    │ pgvector cosine search over Embeddings for (platform='instagram', platformId=@nike)
    │ retrieve top-K chunks
    │ feed to LLM with system prompt from Prompt table
    ▼
answer streamed back
```

---

## 6. Dependency graph

```
                                 ┌─────────────────┐
                                 │  naŭ API         │
                                 │  (this repo)     │
                                 │  Identity SoT    │
                                 └────────┬─────────┘
                                          │ JWT verify / HTTP calls
            ┌─────────────────────────────┼─────────────────────────────────┐
            │                             │                                 │
            ▼                             ▼                                 ▼
    ┌──────────────┐             ┌──────────────┐                  ┌──────────────┐
    │ nau-sso      │             │  flownaŭ     │◄──────sync───────│ nauthenticity│
    │ nau-hub      │             └──────────────┘                  └──────────────┘
    └──────────────┘

    ┌──────────────┐             ┌──────────────┐
    │ naŭ mobile   │             │    zazu      │──── Telegram Bot API
    │ (own repo)   │             │  (Telegraf)  │
    └──────────────┘             └──────────────┘

    ┌──────────────┐
    │ whatsnaŭ     │  (standalone — no arrows to anything above)
    └──────────────┘
```

Legend:
- Solid arrows: HTTP/API dependency.
- Every arrow terminating at naŭ API carries either a user JWT or a service JWT.
- The flownaŭ↔nauthenticity sync is a real, deliberate integration (a `SocialProfile` changing
  category between OWNED and BENCHMARK_TARGET needs to notify the other side) — not an accident
  of the old monorepo structure. See `nauthenticity`'s own `flownau-sync.service.ts`.
- naŭ mobile works with no account and no network, and only talks to the API once the user links
  an account.

---

## 7. Deployment topology

Single Hetzner VPS. Traefik reverse proxy terminates TLS on:

- `api.9nau.com` → this repo's `api`
- `app.9nau.com` → this repo's `app`
- `accounts.9nau.com` → `nau-sso`
- `flownau.9nau.com` → `flownau`
- `nauthenticity.9nau.com` → `nauthenticity`
- `whatsnau.9nau.com` → `whatsnau`
- zazu and nau-hub have no public subdomain of their own

Each service has its own Postgres (per-service isolation) and its own Redis instance for BullMQ.
Media in Cloudflare R2.

---

## 8. Related docs

- [ENTITIES.md](ENTITIES.md) — data model spec (Second Brain entities, this repo)
- [AUTH.md](AUTH.md) — auth model spec
- [API-CONTRACT.md](API-CONTRACT.md) — endpoint catalog
- [NAMING.md](NAMING.md) — naming rules
- [../decisions/](../decisions/) — architectural decisions (ADRs)
