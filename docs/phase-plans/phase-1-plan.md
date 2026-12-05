# Phase 1 Implementation Plan: Foundation

> **Status:** APPROVED 2026-12-05 (all choices in § 4 accepted).
> **Duration:** Week 0 (setup) + Weeks 1–2 · **Effort:** ~70 team-hours (roadmap § 5)
> **Golden-path step delivered:** **1**: register → onboarding → logged-in app shell (development-roadmap § 2)

---

## 1. Goal

By the end of Phase 1 the team has a **working, tested skeleton** on which every later phase is built:

1. A monorepo that **each member can run** by following `setup-guide.md`.
2. The **authentication vertical slice**: database → API → UI → tests. Register, log in, stay logged in across reloads, log out, with refresh-token rotation and theft detection.
3. The **profile/onboarding slice** (profile and preferences steps; the course/subject steps arrive in Phase 2).
4. The **AI service skeleton**: FastAPI, internal-token auth, `/health`, provider interfaces with **mock** and **Ollama** implementations.
5. **Contracts** generated from Zod/Pydantic, with typed clients, and **CI** that keeps everything green.
6. Two de-risking experiments: the **model bake-off** (decides the default model) and the **Prisma raw-SQL spike** (decides how hand-written SQL lives alongside Prisma).

---

## 2. Facts established so far (this laptop, checked 2026-12-05)

| Item | Found | Consequence |
|---|---|---|
| GPU | **NVIDIA GeForce RTX 3050 6 GB Laptop GPU** | **D1 resolved.** A Q4 4B model (~2.5–3.4 GB) + 8k context should fit **entirely in VRAM**. The bake-off confirms this with `ollama ps` |
| RAM | 11.7 GB | As planned (architecture § 9.2) |
| Git | 2.56 ✅ | — |
| Node.js / npm | v24.20 / 11.19 ✅ | Node 24 LTS line; pinned in `.nvmrc` |
| Python | 3.13.7 (system) | `uv` manages the project's own Python. 3.13 is used if PyTorch + PyMuPDF wheels install cleanly in the spike, otherwise 3.12 |
| Docker Desktop | ❌ missing | Week 0 install (needs admin + restart) |
| uv | ❌ missing | Week 0 install |
| Ollama | ❌ missing | Week 0 install (this laptop is the natural **model machine**) |
| Tesseract | ❌ missing | Not needed until Phase 3 |

---

## 3. Scope

| In Phase 1 | Not in Phase 1 (later phase) |
|---|---|
| Repo, tooling, CI, Docker Postgres, DB roles | pgvector extension, `tutor_ai` grants (Phase 3) |
| Tables: `users`, `refresh_tokens`, `student_profiles` | Courses, subjects, topics (Phase 2) |
| Auth API + UI, profile API + UI, onboarding steps 1 and 4 | Onboarding steps 2–3 (courses, subjects, syllabus, exams: Phase 2) |
| App shell with navigation placeholders for the 4 modules | Module screens |
| AI service skeleton, mock/Ollama providers, `/health` | Ingestion, RAG, generation endpoints (Phase 3+) |
| Model bake-off harness + report | RAG evaluation sets (Phase 3) |
| Prisma raw-SQL spike (throwaway branch) | Real vector columns (Phase 3) |

Note: `POST /profile/onboarding/complete` (api-documentation § 7.2) requires an active course and subject. In Phase 1 it only requires the profile. **The course/subject requirement is added in Phase 2.**

---

## 4. Technical choices for Phase 1 (approve or change)

Everything below is free and open-source (MIT/Apache/BSD). Items marked **NEW** were not named in the brief. Each solves a concrete problem, explained in the "Why" column (Rule 7).

| # | Choice | Why | Alternative |
|---|---|---|---|
| P1-1 | **npm workspaces** monorepo (no Nx/Turborepo) | Simple; enough for 3 packages | — |
| P1-2 | **Express 5** | Current major. Async errors reach the error handler without wrappers | Express 4 |
| P1-3 | **Vite dev proxy** (`/api` → `localhost:4000`) so the browser sees **one origin** | No CORS or cross-site cookie problems in dev. Production also serves web + API from one origin. CORS is still configured strictly as a safety net | Cross-origin + CORS credentials |
| P1-4 | **`jose`** for JWT | Maintained, standards-compliant, lets us pin the algorithm (HS256) on verify | `jsonwebtoken` |
| P1-5 | **`bcrypt`** (native, prebuilt Windows binaries), cost 12 | Fast. Falls back to `bcryptjs` (pure JS) only if the native install fails on a member's machine | `argon2` (the brief names bcrypt) |
| P1-6 | **Vitest** for web **and** API tests; **Supertest** for HTTP tests | One test runner and syntax across both TypeScript apps; fast | Jest |
| P1-7 | **NEW: TanStack Query** (React) | Server-state caching, retries, and **job polling** (Phase 3 `refetchInterval`). Avoids hand-written loading/error/caching code in every screen | Hand-written hooks |
| P1-8 | **NEW: React Hook Form** + Zod resolver | Forms with validation (onboarding wizard, syllabus editor later) without re-render problems | Controlled components only |
| P1-9 | **NEW: Playwright**, one smoke test (register → onboarding → logout) | Proves the golden path works end-to-end on every PR; grows with each phase | Manual testing only |
| P1-10 | ESLint (flat config + typescript-eslint) + Prettier; **Ruff** (lint + format) + **pytest** + **mypy** (Python) | Consistent style, catches bugs early; enforced by CI. No git hooks, to keep setup simple | Pyright |
| P1-11 | **pino** + `pino-http` logging with redaction of `authorization`, `cookie`, `password*` | Structured logs that never contain secrets | morgan |
| P1-12 | **pydantic-settings** for Python config; **Zod** for Node env validation | Invalid config fails at startup, not later | — |
| P1-13 | Python packages via **uv** with a lockfile; **CPU PyTorch** for embeddings | Reproducible installs. The default Windows PyTorch wheel is CPU-only and much smaller than CUDA builds, and the embeddings run on CPU by design (AD-9) | pip + venv |
| P1-14 | **Public GitHub repository** (decision D7) under a name you choose | Needed for CI, PRs, branch protection; AGPL-compatible | — |

---

## 5. Repository scaffold (what Phase 1 creates)

```
ai-tutor/
├── .github/
│   ├── workflows/ci.yml
│   └── pull_request_template.md
├── .editorconfig  .gitignore  .gitattributes  .nvmrc  .env.example
├── CLAUDE.md  README.md  package.json  tsconfig.base.json  eslint.config.js  .prettierrc
├── docker-compose.yml                     # db service only in Phase 1
├── infra/db/init/01-roles.sh              # creates tutor_migrator, tutor_app, tutor_ai (passwords from env)
├── docs/                                  # existing design docs (moved in unchanged)
├── packages/contracts/
│   ├── package.json
│   ├── api.openapi.yaml                   # generated
│   ├── ai.openapi.json                    # generated
│   └── src/generated/{api.ts, ai.ts}      # generated TS types
├── apps/api/
│   ├── package.json  tsconfig.json  vitest.config.ts  .env.example
│   ├── prisma/
│   │   ├── schema.prisma
│   │   ├── migrations/0001_identity/migration.sql
│   │   └── seed.ts
│   └── src/
│       ├── server.ts  app.ts
│       ├── config/env.ts
│       ├── lib/{errors.ts, logger.ts, prisma.ts, serialize.ts}
│       ├── middleware/{requestId.ts, authenticate.ts, validate.ts, errorHandler.ts, rateLimits.ts}
│       ├── openapi/registry.ts            # collects Zod schemas → api.openapi.yaml
│       ├── modules/
│       │   ├── auth/   {auth.routes.ts, auth.controller.ts, auth.service.ts, token.service.ts,
│       │   │            password.service.ts, auth.repository.ts, auth.schemas.ts, *.test.ts}
│       │   ├── profile/{profile.routes.ts, … same pattern …}
│       │   └── health/health.routes.ts
│       └── integrations/ai/aiClient.ts    # typed client from ai.openapi.json (health only in Phase 1)
├── apps/web/
│   ├── package.json  vite.config.ts  tsconfig.json  index.html  .env.example
│   ├── playwright.config.ts  e2e/smoke.spec.ts
│   └── src/
│       ├── main.tsx
│       ├── app/{router.tsx, providers.tsx, AppLayout.tsx, RequireAuth.tsx}
│       ├── lib/{apiClient.ts, authSession.ts, errors.ts}
│       ├── components/ui/{Button, Input, Select, Card, Alert, Spinner, FormField}.tsx
│       ├── features/
│       │   ├── auth/{LoginPage, RegisterPage}.tsx
│       │   ├── onboarding/{OnboardingWizard, ProfileStep, PreferencesStep}.tsx
│       │   └── home/HomePage.tsx          # placeholder dashboard with module cards
│       ├── mocks/{browser.ts, handlers/auth.ts, handlers/profile.ts}   # MSW
│       └── test/setup.ts
└── services/ai/
    ├── pyproject.toml  uv.lock  .python-version  .env.example
    ├── app/
    │   ├── main.py
    │   ├── core/{settings.py, security.py, logging.py, request_id.py, errors.py}
    │   ├── api/health.py
    │   ├── schemas/common.py              # ErrorBody, Health, GenerationInfo
    │   ├── llm/{provider.py, ollama_provider.py, mock_provider.py, scheduler.py}
    │   └── embeddings/{provider.py, mock_embeddings.py}   # real model wired in Phase 3
    ├── scripts/export_openapi.py
    ├── tests/{test_health.py, test_security.py, test_providers.py}
    └── eval/bakeoff/{prompts/, schemas.py, run_bakeoff.py, make_rating_sheet.py, README.md}
```

---

## 6. Database: first migration

### 6.1 Roles (`infra/db/init/01-roles.sh`, runs once when the container is first created)
```
tutor_migrator  LOGIN, CREATEDB (Prisma needs a temporary "shadow database" in dev), owns schema public
tutor_app       LOGIN; via ALTER DEFAULT PRIVILEGES FOR ROLE tutor_migrator:
                  SELECT, INSERT, UPDATE, DELETE on tables; USAGE, SELECT on sequences
tutor_ai        LOGIN; no table privileges yet (grants arrive with the Phase 3 tables)
```
Passwords come from the root `.env`, never from SQL files.

### 6.2 Migration `0001_identity`

| Object | Details (database-schema § 5A) |
|---|---|
| Enums | `UserRole (STUDENT, ADMIN)` · `ExplanationLevel (BEGINNER, INTERMEDIATE, ADVANCED)` |
| `users` | id uuid PK default `gen_random_uuid()` · email varchar(254) UQ · password_hash · role · is_active · last_login_at · created_at · updated_at |
| `refresh_tokens` | id · user_id FK cascade · token_hash char(64) UQ · family_id uuid · expires_at · revoked_at · created_at · index (user_id), index (family_id) |
| `student_profiles` | user_id PK/FK cascade · full_name · institution · degree_program · timezone · explanation_language · default_explanation_level · preferred_session_minutes · break_minutes · max_daily_study_minutes · onboarding_completed_at · timestamps |
| **Hand-written SQL appended** | `CHECK` constraints: session 15–180, break 0–60, daily max 30–720, email = lower(email) |

`degree_program` is **nullable** at registration (registration only collects name, email and password) and required by the onboarding completion check.

### 6.3 Prisma raw-SQL spike (throwaway branch, Week 1, Member 2 + Member 3)
Before Phase 3 depends on it, verify on a scratch database:
1. A `CHECK` constraint, a **partial unique index** and an **expression index** added by hand-written SQL in a migration → make an unrelated schema change → run `prisma migrate dev` → **does Prisma try to drop the hand-written objects?**
2. `CREATE EXTENSION vector` + a model field `Unsupported("vector(384)")` → migrate → insert/query via `$queryRaw` with a parameterized vector.
3. A **generated `tsvector` column** declared as `Unsupported("tsvector")`.

**Output:** a short section in `setup-guide.md` + `CLAUDE.md`: "how to add hand-written SQL safely", with the exact workflow that works on the current Prisma version.

---

## 7. Authentication slice: how it will work

### 7.1 Register / login
- Validate with Zod (api-documentation § 7.1): password **10–64 characters**, email lowercased.
- `bcrypt.hash(password, 12)`. Store user + profile (`fullName`, defaults) **in one transaction**.
- **Login timing safety:** if the email doesn't exist, still run `bcrypt.compare` against a fixed dummy hash, so response time doesn't reveal which emails are registered.
- Issue an access token (15 min) + a refresh token (new `family_id`). Update `last_login_at`.

### 7.2 Refresh-token rotation and theft detection

```mermaid
flowchart TD
    A["POST /auth/refresh<br/>(cookie)"] --> B{"Origin header<br/>= WEB_ORIGIN?"}
    B -- no --> X1["403"]
    B -- yes --> C["hash = SHA-256(cookie)<br/>SELECT … FOR UPDATE"]
    C --> D{"Found?"}
    D -- no --> X2["401"]
    D -- yes --> E{"Already revoked?"}
    E -- yes --> F["REUSE DETECTED<br/>revoke the whole family"] --> X3["401 + clear cookie"]
    E -- no --> G{"Expired?"}
    G -- yes --> X4["401 + clear cookie"]
    G -- no --> H["Revoke this token<br/>insert a new one (same family)"]
    H --> I["200 { accessToken } + new cookie"]
```

**Why reuse revokes the family:** a refresh token should be used exactly once. If an already-used token comes back, either an attacker or the real user holds a copy, so the safe move is to end that login everywhere.

### 7.3 Client side (avoiding false "theft" alarms)
- Access token kept **in memory only** (`authSession.ts`).
- **Single-flight refresh:** concurrent 401s share one refresh promise. Across **browser tabs**, the **Web Locks API** (`navigator.locks.request('auth-refresh', …)`) ensures only one tab refreshes at a time. The other tabs then use the updated cookie. Without this, two tabs refreshing together would trigger reuse detection and log the user out.
- On app load: `POST /auth/refresh` → success means logged in.

### 7.4 Cookie settings
`httpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=7 days`. Browsers accept `Secure` cookies on `http://localhost`, so dev behaves like production.

### 7.5 Rate limits (in-memory, `express-rate-limit`)
login/register: 10 per 15 min per IP+email · refresh: 30 per 15 min · general: 300 per min (api-documentation § 7.8).

---

## 8. Frontend slice

| Screen | Behaviour |
|---|---|
| Register, Login | React Hook Form + Zod. Server errors mapped by `code` (`EMAIL_TAKEN` → field error on email; `INVALID_CREDENTIALS` → form error). Disabled submit while pending |
| `RequireAuth` guard | Shows a spinner while the session is restored; redirects to login with a return URL |
| Onboarding wizard | **Step 1 Profile** (name, institution, degree program, timezone auto-detected via `Intl` and editable) · **Step 4 Preferences** (language, depth, session/break/daily limit). Steps 2–3 are shown as "coming in the next update" placeholders. Each step saves on "Next" |
| App shell | Sidebar: Dashboard · Learn · Practice · Exam Intelligence · Planner · Documents · Settings (module items disabled with "Coming in Phase N") |
| Home | Welcome + onboarding progress + module cards |
| Accessibility basics | Labels on all inputs, visible focus, errors announced (`aria-live`), keyboard-navigable wizard |

**Mock mode:** `VITE_API_MOCK=true` starts MSW with handlers for every Phase 1 endpoint, using the examples from api-documentation.md. The Playwright smoke test runs against the **real** API in CI.

---

## 9. AI service skeleton

| Part | Phase 1 content |
|---|---|
| `core/security.py` | Dependency checking `X-Internal-Token` (constant-time compare) on **every** route, `/health` included |
| `core/request_id.py` | Reads/creates `X-Request-Id`, adds it to logs and responses |
| `core/errors.py` | Error body identical to api-documentation § 4.1; validation errors mapped to `VALIDATION_FAILED` |
| `llm/provider.py` | `LLMProvider` protocol: `generate`, `stream`, `generate_structured` (ai-architecture § 2.6) |
| `llm/ollama_provider.py` | Minimal: chat, streaming, `format=<JSON schema>`, per-call options (`num_ctx`, `temperature`) |
| `llm/mock_provider.py` | Deterministic outputs that satisfy any requested Pydantic schema (built from example values) |
| `llm/scheduler.py` | The priority semaphore (ai-architecture § 3.1): concurrency 1, interactive before background |
| `api/health.py` | `{ status, mode, model: {name, loaded}, embeddings: {loaded}, database, queue }` (database check is a no-op until Phase 3) |
| Tests | Token required (401 without it, 200 with it) · mock provider returns schema-valid output · scheduler ordering |

Node calls `/health` through the typed `aiClient.ts`, and Node's own `/health` reports `ai: ok | unavailable`. This proves the Node ↔ Python contract pipeline end-to-end in Phase 1.

---

## 10. Model bake-off (Week 0–2, Member 3, on this laptop)

Procedure from ai-architecture § 2.4, implemented in `services/ai/eval/bakeoff/`:

| Step | Detail |
|---|---|
| Models | `qwen3:4b-instruct-2507-q4_K_M` (default candidate) · `qwen3.5:4b` (challenger) · `qwen3.5:2b` (fallback) |
| Speed | Ollama's response fields `eval_count` / `eval_duration` → tokens/s. **Time to first token** measured from the stream with a ~3,000-token RAG-style prompt |
| Memory | Ollama `/api/ps` (`size`, `size_vram` show **how much is on the GPU**) + system RAM via `psutil` |
| KV cache | Each model run twice: default KV cache and `q8_0` |
| JSON validity | 30 structured prompts (diagram, quiz, rubric) with `format` schemas, validated by Pydantic |
| Quality | 15 explanation prompts → `make_rating_sheet.py` creates a **shuffled sheet with model names hidden** + a separate answer key. Two members rate 1–5 |
| Output | `docs/model-evaluation.md`: table of results, decision, `LLM_MODEL` value for `.env.example` |

Decision rule: best quality that passes ≥ 8 tokens/s, time to first token ≤ 8 s, ≥ 95% JSON validity, and keeps total RAM under ~11 GB.

---

## 11. Contracts and CI

**Contracts:** `npm run contracts:generate`:
1. Node: build the OpenAPI registry from the Zod schemas → `packages/contracts/api.openapi.yaml`
2. Python: `uv run python scripts/export_openapi.py` → `packages/contracts/ai.openapi.json`
3. `openapi-typescript` → `packages/contracts/src/generated/{api,ai}.ts`

**CI (`.github/workflows/ci.yml`, on every PR and on `main`):**

| Job | Steps |
|---|---|
| `web` | install → lint → typecheck → unit tests (Vitest + MSW) → build |
| `api` | install → lint → typecheck → **Postgres service container** (`pgvector/pgvector:pg16`) + roles script → migrate → unit + integration tests |
| `ai` | `uv sync` → Ruff → mypy → pytest (**mock mode**, no model download) |
| `contracts` | regenerate → `git diff --exit-code` (fails if someone forgot to regenerate) |
| `e2e` | start db + API + web (AI in mock mode) → Playwright smoke test |

Branch protection on `main`: PR required, 1 approval, all CI jobs green.

---

## 12. Tests required to finish Phase 1

| Area | Tests |
|---|---|
| Password service | Hash/verify; 64-character and multi-byte passwords; wrong password fails |
| Token service | Sign/verify; expired → `TOKEN_EXPIRED`; wrong algorithm/`alg: none` rejected; tampered token rejected |
| Register | 201 + cookie; duplicate → 409 `EMAIL_TAKEN`; validation errors list fields; email stored lowercase; profile created in the same transaction |
| Login | 200; wrong password and unknown email → **identical** 401 body; rate limit → 429 with `Retry-After` |
| Refresh | Rotation issues a new cookie; **old token reused → whole family revoked**; expired → 401; wrong `Origin` → 403 |
| Logout | Family revoked; refresh afterwards → 401 |
| Profile | GET/PUT own profile; invalid timezone → 400; ranges enforced (by Zod **and** the DB `CHECK`) |
| Authorization | Requests without or with invalid tokens → 401 on every protected route (checked by iterating the registered routes) |
| Serialization | No `passwordHash`/`tokenHash` in any response (snapshot of response keys) |
| Web | Auth session single-flight (two parallel 401s → one refresh call); forms show mapped errors; guard redirects |
| AI service | Internal token; health in mock mode; mock provider schema compliance; scheduler priority |
| E2E | Register → onboarding steps → reload (still logged in) → logout |

---

## 13. Work breakdown (Weeks 0–2)

Owners as **M1** (frontend), **M2** (backend), **M3** (AI/ML) until D23 assigns names. Hours are estimates.

### Week 0: setup (before coding)
| # | Task | Owner | h |
|---|---|---|---|
| 0.1 | Install Docker Desktop, uv, Ollama (+ `.wslconfig` cap) per setup-guide | All | 2 each |
| 0.2 | Create the **public GitHub repo**, add members, enable branch protection | M2 | 1 |
| 0.3 | Pull the bake-off models; first `ollama ps` check | M3 | 1 |
| 0.4 | Start collecting **real PYQs** (5+ per subject, 2–3 subjects) + own lecture notes for evaluation sets | All | ongoing |
| 0.5 | Learning: React + TS basics / Express + Prisma basics / FastAPI + Pydantic basics | Each | 4–6 |

### Week 1
| # | Task | Owner | h |
|---|---|---|---|
| 1.1 | Monorepo scaffold, tooling configs, `.gitignore`, `.env.example`s, README | M2 | 4 |
| 1.2 | `docker-compose.yml` + roles init script; verify the three roles | M2 | 3 |
| 1.3 | Prisma schema + migration `0001_identity` + seed (demo student) | M2 | 4 |
| 1.4 | Express app: config, logger, request ID, error handler, validate middleware, health | M2 | 5 |
| 1.5 | **Prisma raw-SQL spike** + written workflow | M2 + M3 | 4 |
| 1.6 | Vite + React + Tailwind + Router + TanStack Query scaffold, UI kit, app shell | M1 | 6 |
| 1.7 | MSW setup + Phase 1 handlers | M1 | 3 |
| 1.8 | FastAPI skeleton: settings, security, request ID, errors, health, tests | M3 | 5 |
| 1.9 | Provider interfaces + mock + Ollama providers + scheduler + tests | M3 | 5 |
| 1.10 | Bake-off harness (speed, memory, JSON validity) | M3 | 4 |

### Week 2
| # | Task | Owner | h |
|---|---|---|---|
| 2.1 | Auth module (register, login, refresh rotation, logout, me) + tests | M2 | 8 |
| 2.2 | Profile module + onboarding-complete endpoint + tests | M2 | 3 |
| 2.3 | OpenAPI registry + contracts generation (Node + Python) + typed clients | M2 + M3 | 3 |
| 2.4 | Auth pages, session handling (single-flight + Web Locks), guard | M1 | 6 |
| 2.5 | Onboarding wizard (steps 1 & 4) + home page | M1 | 5 |
| 2.6 | Bake-off run, rating sheet, `model-evaluation.md`, model decision | M3 (+ 2 raters) | 5 |
| 2.7 | CI workflow (5 jobs) + Playwright smoke test | M2 + M1 | 4 |
| 2.8 | Fresh-machine check of `setup-guide.md` by **another** member; fix gaps | M1 or M3 | 2 |
| 2.9 | Update `CLAUDE.md` commands, `setup-guide.md`, `module-status.md`; Phase 1 demo + retrospective | All | 2 |

**Total ≈ 70–75 h** (in line with the roadmap estimate).

---

## 14. Phase 1 exit criteria (all must be true)

- [ ] Every member runs the full stack from a fresh clone using `setup-guide.md` (AI in mock or live mode).
- [ ] In the browser, against the real API: register → onboarding (steps 1 & 4) → **reload stays logged in** → logout → login again.
- [ ] The same UI works with `VITE_API_MOCK=true`.
- [ ] All tests in § 12 pass; **CI is green on `main`**; branch protection is active.
- [ ] Node `/health` shows `db: ok` and `ai: ok` (Python reached via the generated client).
- [ ] `docs/model-evaluation.md` written; the default model is confirmed; `.env.example` updated.
- [ ] The Prisma hand-written-SQL workflow is documented and tested.
- [ ] `CLAUDE.md`, `setup-guide.md` and `module-status.md` are updated.

---

## 15. Risks specific to Phase 1

| Risk | Mitigation |
|---|---|
| Docker Desktop / WSL2 install problems on someone's laptop | Install in Week 0; fallback is native PostgreSQL 16 for that member (pgvector isn't needed until Phase 3) |
| Native `bcrypt` fails to install on a machine | Switch to `bcryptjs` (same API) |
| Prisma spike shows drift problems | Fall back to keeping hand-written objects in a separate, idempotent SQL file applied after `prisma migrate deploy`, documented in the setup guide |
| PyTorch/PyMuPDF wheels unavailable for Python 3.13 | Pin Python 3.12 via uv (one-line change) |
| Learning curve slows Week 1 | Week 0 learning tasks; pair on the first PR in each app |

---

## 16. How implementation will proceed once approved

I'll implement in **small, reviewable steps**, each ending with tests run and a short **explanation of what was built and why** (Rule 3):

1. Scaffold + tooling + Docker/roles (§ 5, § 6.1). *Needs Docker installed on this laptop first.*
2. Migration + seed + Express foundation (§ 6.2, 1.4).
3. Prisma spike (§ 6.3), reported back to you before Phase 3 relies on it.
4. Auth + profile backend with tests (§ 7, § 12).
5. Contracts pipeline (§ 11).
6. Frontend slice (§ 8).
7. AI skeleton (§ 9) + bake-off harness (§ 10). *Running the bake-off needs Ollama installed.*
8. CI + E2E (§ 11).

## 17. What I need from you to start

1. **Approval** of this plan, including the three NEW libraries (P1-7 TanStack Query, P1-8 React Hook Form, P1-9 Playwright) and the other choices in § 4, or changes to them.
2. **Install Docker Desktop, uv and Ollama** on this laptop (setup-guide § 2–4). I can run the `winget` commands for you if you'd like, but Docker Desktop needs an admin prompt and a restart.
3. **GitHub:** the repository name, and whether you'll create it (public) or want me to prepare everything locally first (`git init` here) and push once it exists.
4. **D22/D23** when known (semester dates, hours, roles); not blocking.
