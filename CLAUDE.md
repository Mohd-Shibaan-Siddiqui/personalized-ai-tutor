# CLAUDE.md: Personalized AI Tutor

Essential instructions for AI-assisted development of this project. Keep this file short; details live in `docs/`.
Full original brief: `prompt.txt`. Approved designs (v1.0, 2026-12-05): `docs/`.

## What this is
A three-member semester project: an AI tutor and academic productivity system for college students. It has four integrated modules (Learn From Scratch, Study & Practice, Exam Intelligence, Study Planner) built on **one shared student knowledge model**, one topic hierarchy and one document/RAG pipeline. It is **not** a PDF chatbot, a generic LMS or a to-do app.

## Current phase
**Phase 2 (academic structure + syllabus extraction)** per `docs/phase-plans/phase-2-plan.md`, built step by step on branch `feature/phase2-academics` (rebased onto `main`; not pushed yet); each step is approved before it starts. Steps 1–8 are done (schema, courses/subjects/exams API, syllabus tree + prerequisites API, web screens, documents + jobs API, Python job worker + syllabus extraction, syllabus import API + review screen, syllabus E2E + docs); implementation and automated tests are complete. Remaining: push + PR #2, CI green, review and merge. The **real-model extraction evaluation is deferred** (no representative real syllabi yet; 2026-12-08 team decision): a future validation task, not a blocker. Its procedure and measuring query are in `services/ai/eval/syllabus/`; never report results for it from mock mode, fixtures or synthetic syllabi (`docs/model-evaluation.md` § 5). **Phase 1** (foundation) is merged (PR #1); still open from its exit criteria: the blind quality rating that confirms the default model (`docs/model-evaluation.md` § 4) and every member running the stack from a fresh clone. Status: `docs/module-status.md`.

## How to work (rules from the brief)
- **Plan before implementing** every major feature (requirements, dependencies, DB changes, APIs, UI, AI integration, edge cases). **Wait for approval** before major architectural changes.
- Build **vertical slices** (DB → API → UI → tests), phase by phase (`docs/development-roadmap.md`). Never generate the whole app at once.
- **Explain** important decisions, relationships, algorithms and pipelines. The team is learning these technologies.
- **Never claim a feature works unless it has been tested.** Report failures honestly.
- Inspect existing code before changing it; avoid unnecessary rewrites; run regression tests.
- No added infrastructure (Redis, Kafka, Kubernetes, microservices) without a genuine requirement.
- Update the relevant `docs/` file, `docs/module-status.md` and this file when conventions change.

## Stack (decided; don't revert without a concrete technical reason)
- **Frontend** `apps/web`: React + TypeScript + Vite + Tailwind, React Router, Recharts, Mermaid, React Flow, MSW for mocks.
- **Backend** `apps/api`: Node.js + Express + TypeScript, Prisma, PostgreSQL 16 + pgvector, JWT + bcrypt, Zod, Luxon.
- **AI service** `services/ai`: Python + FastAPI + Pydantic, Ollama, sentence-transformers, PyMuPDF, python-pptx, Tesseract.
- **Models:** `qwen3:4b-instruct-2507` (Q4_K_M) via Ollama to start, with `qwen3.5:4b` as challenger (the bake-off decides); `BAAI/bge-small-en-v1.5` embeddings (384-dim); `BAAI/bge-reranker-base` optional and lazy-loaded.
- **Changed from the brief:** **LlamaIndex is not used** in the core RAG (it conflicts with Prisma-owned schema and citation control; see `docs/ai-architecture.md` § 16).
- **Forbidden:** Claude/OpenAI/Gemini or any paid inference API inside the product. MongoDB. ChromaDB.

## Architecture non-negotiables (`docs/architecture.md`)
- The browser talks **only to Node**. Python is internal (`X-Internal-Token`, localhost only) and **trusts the `userId` Node sends**.
- **Prisma owns every migration**, including pgvector columns and hand-written SQL. Python never runs DDL. **Read every generated migration SQL before applying it.**
- Python is **stateless** except for `document_chunks`, `processing_jobs` and document status columns, accessed through the restricted **`tutor_ai`** DB role.
- Slow AI work runs as **jobs** in `processing_jobs` (no Redis). Tutor output **streams via SSE**.
- **Mastery changes only from graded evidence**, inside the same transaction as the evaluation (`docs/student-knowledge-model.md`). Other modules use the knowledge module's interface and never touch mastery tables directly.
- Scheduling, mastery and priority are **deterministic, versioned formulas**, never LLM decisions.
- AI-extracted structure (syllabus topics, PYQ questions) is a **draft until the student confirms it**. Only confirmed data feeds analytics.

## AI rules (`docs/ai-architecture.md`)
- Every structured LLM output is requested as JSON, **validated with Pydantic**, retried once with errors, and otherwise fails visibly (`502 MODEL_OUTPUT_INVALID`). The JSON Schema goes **both** into Ollama's `format` and into the prompt text: `format` alone ignored rules like regex patterns (measured; ai-architecture § 2.6).
- **Citations are verified in code** against the chunks actually retrieved. Every answer carries a grounding label (`DOCUMENT` / `GENERAL` / `MIXED`).
- **Numbers and "why" explanations come from code**, never from the LLM ("appeared in 4 of 5 papers").
- Probable questions are always labelled *"Pattern-informed probable practice question"* with a certainty level. Hype phrases are filtered out.
- **Never execute LLM output.** No `eval`/`exec`/`sympify`. Numerical checks use the restricted AST arithmetic evaluator.
- Retrieved text is untrusted: wrap it in `<source>` tags, escape tag text, and give the model no tools.
- Diagrams: LLM → diagram JSON → validate → **code compiles Mermaid** (`securityLevel: 'strict'`, DOMPurify).
- Design for 12 GB RAM: one model loaded, `num_ctx` 8192, inference serialized, `AI_MODE=mock` for members without a model.

## Conventions
- API: `/api/v1` (public), `/v1` (internal). **camelCase JSON**, UUID ids, ISO-8601 UTC instants, `YYYY-MM-DD` local dates. **Prisma `Decimal` → JSON number.** Lists as `{ items, nextCursor? }`. Error body `{ error: { code, message, details?, requestId } }` (`docs/api-documentation.md` § 4).
- DB: snake_case tables mapped with `@@map`; every user-owned table has `user_id`; **every query filters by the current user** (another user's resource → **404**).
- Contracts: Zod and Pydantic are the source of truth. Regenerate `packages/contracts/*` and commit them. CI checks they are up to date.
- Raw SQL only via parameterized `$queryRaw`, never string concatenation.
- Secrets only in `.env` (git-ignored). Keep `.env.example` current.
- Endpoint checklist: `docs/api-documentation.md` § 10. Definition of Done: `docs/development-roadmap.md` § 7.3.
- **Node API structure** (`apps/api/src`): each feature is `modules/<name>/` with `*.schemas.ts` (Zod, **`z.strictObject`**), `*.service.ts` (logic + Prisma, created by a `create…Service(deps)` factory), `*.routes.ts` (HTTP only). Mount routers that need login on **`protectedApi`** in `app.ts` (it runs `authenticate()` first). Responses are built field by field with DTO functions typed by a **strict Zod response schema** (`.meta({ id })`), never by returning a Prisma row. Document every endpoint in `src/openapi/document.ts`. Throw `AppError(code, message)` for expected errors. A job result written by Python is input: parse it with Zod before use (`502 JOB_RESULT_INVALID` if it fails). Read IDs from the URL with **`pathId(req, name)`** (malformed → 400, never a 500 from Postgres); shared Zod pieces (`requiredText`, `optionalText`, `isoDate`, `hasAnyField` for PATCH) are in `lib/schemaHelpers.ts`. PATCH bodies change only the fields sent; `null` clears an optional field. Changes to a student's topic structure or prerequisite links run in one transaction that first calls **`lockStudentStructure(tx, userId)`** (`lib/locks.ts`): rules like "no cycle" are checked in code, and the lock stops two requests from breaking them together. Files go only through `integrations/storage/localStorage.ts` (keys built from IDs, never from filenames; `STORAGE_DIR`); an upload's type is decided from its content (`modules/documents/fileCheck.ts`).
- **Web app** (`apps/web/src`): call the API only through `api` + `unwrap` from `lib/apiClient.ts` (typed by `@ai-tutor/contracts`; adds the token, refreshes once on 401). The access token stays **in memory** (`lib/authSession.ts`), never in storage. Redirects after login/logout/onboarding happen only in `app/guards.tsx`. Every new endpoint gets an **MSW handler** in `src/mocks/handlers/` typed with the contract types (used by both `dev:web:mock` and the unit tests). Server data goes through TanStack Query hooks (`features/academics/api.ts`; keys in `app/queryClient.ts`); mutations invalidate the cached queries they affect instead of editing local copies. Dates/times are shown and entered in the **student's profile time zone** (`lib/time.ts`: `zonedToUtc`, `formatDateTime`), never the browser's. A field-level API error (`details` with `path`) shows next to the field via `showServerErrors` (`lib/forms.ts`). Destructive actions ask first with `ConfirmButton`. The tree editor (`TreeEditor`) takes its actions as `TreeActions`: API mutations on a saved syllabus, a local store (`features/subjects/draftTree.ts`) while reviewing a draft. jsdom lacks `ResizeObserver` (stubbed in `test/setup.ts` for React Flow), so the drawn graph is checked by the E2E.
- **Tests** (`apps/api`): integration tests use the `ai_tutor_test` DB via `tests/helpers.ts` (bcrypt cost 4). Add every new protected endpoint to `PROTECTED` in `tests/api/protected-endpoints.ts` (used by the security and contract tests).
- **AI service** (`services/ai`, Python 3.12 via **uv**): `app/main.py` `create_app(settings, services)` (a factory: run with `--factory`); `app/core/` (settings, errors, request IDs, token check, logging); `app/schemas/` (Pydantic models inherit **`CamelModel`**: camelCase JSON, `extra=forbid`); `app/llm/` (`LLMProvider` protocol, `OllamaProvider`, `MockProvider`, `InferenceScheduler`); `app/embeddings/`; `app/api/` (routers). Every route needs `X-Internal-Token` (set on the app). Raise `AppError` for expected errors. Call the model **only through `services.scheduler.slot(priority)`** (one inference at a time) and use `generate_structured()` for JSON, which validates and retries once. Database access (as `tutor_ai`) only through the psycopg pool (`app/db/pool.py`) and parameterized SQL in a repository; the **job worker** (`app/jobs/worker.py`) claims jobs with `FOR UPDATE SKIP LOCKED`, and every write after the claim says `WHERE status = 'RUNNING' AND locked_by = <worker>` (so a cancel always wins). A handler raises `JobFailed(code, message)` for permanent, student-safe failures; any other exception is retried. Uvicorn runs with **`--loop asyncio:SelectorEventLoop`** (psycopg's async mode can't use Windows' Proactor loop); use **`127.0.0.1`, not `localhost`**, in Python's `DATABASE_URL`. Tests run in mock mode (`tests/conftest.py`; `make_settings()` never uses the dev database); worker tests use `ai_tutor_test` (`npm run db:migrate:test` once; they fail instead of skipping in CI). Shared contract fixtures live in `packages/contracts/fixtures/` (the syllabus draft, title normalization cases); **Ruff and strict mypy must pass**. Node calls Python only via `apps/api/src/integrations/ai/aiClient.ts` (typed by `AiPaths` from the contracts).

## Repository layout and ownership
`apps/web` (Member 1) · `apps/api` (Member 2) · `services/ai` (Member 3) · `packages/contracts` (shared; the other side reviews) · `docs/` (all) · `infra/db/init` (DB roles). Member assignment: pending (roadmap D23).

**GitHub:** https://github.com/Mohd-Shibaan-Siddiqui/personalized-ai-tutor (public). `main` is protected: changes go through a **pull request** from a feature branch, need **1 approval** and all **6 CI checks** green, and the branch must be up to date with `main`; this applies to admins too, and force pushes are blocked. Commit with your **GitHub noreply email** (`git config user.email <id>+<login>@users.noreply.github.com`): the repo is public, and commit emails are visible. This laptop is shared, so check `git config user.name` before committing.

## Commands
Root (Windows PowerShell or any shell; Docker Desktop must be running):
- `npm run db:up` / `db:down` / `db:verify` / `db:logs`: database container (PostgreSQL 16 + pgvector on **localhost:5433**)
- `npm run db:reset`: recreate the database container and volume (**deletes all local data**; reruns `infra/db/init`)
- `npm run lint` · `npm run format` / `format:check`
- `npm run setup:env`: create missing `.env` files with generated, matching passwords
- `npm run db:migrate` / `db:status` / `db:seed`: Prisma migrations and demo data (`demo@student.local` / `demo-student-2026`)
- `npm run dev:api` · `npm test` · `npm run typecheck` · `npm run test:e2e` (Playwright: `e2e/smoke.spec.ts` golden path + `e2e/syllabus.spec.ts` upload → worker → review → REPLACE/MERGE; starts its own stack on ports 5174/4100/8100 against `ai_tutor_test`, uploads to `storage/e2e/` as both servers' `STORAGE_DIR`; needs `db:up` and, once, `npx playwright install chromium` in `apps/web`, or `PLAYWRIGHT_CHANNEL=msedge`)
- **CI** (`.github/workflows/ci.yml`) runs on every PR and on `main`: checks (lint, format, typecheck), web, api (fresh DB via `db:up`, migrations, `db:drift`, seed, tests), ai, contracts, e2e. Run the same commands locally before pushing. Actions are pinned to commit SHAs.
- New migration: edit `schema.prisma` → `npm run db:migrate:create -w @ai-tutor/api -- --name <name>` → **read and edit the SQL** (hand-written section at the end) → `npm run db:migrate` → `npm run db:drift` must say "No difference detected." **Rules and per-object patterns: `docs/prisma-migrations.md`.** Never edit an applied migration; never run `prisma migrate reset` (use `npm run db:reset`).
- **TypeScript is pinned to `~6.0`** because typescript-eslint does not yet support TypeScript 7.
- **Prisma 7:** config in `apps/api/prisma.config.ts`; the client is generated into `apps/api/src/generated/` (git-ignored) and uses the `pg` driver adapter. Relative imports in `apps/api` end in `.js`.
- Dependency install scripts must be approved (`allowScripts` in the root `package.json`).

- `npm run contracts:generate` after changing any request/response schema, `apps/api/src/openapi/document.ts` or a Python route/Pydantic model; it writes `api.openapi.yaml` (Node) and `ai.openapi.json` (Python, via `npm run ai:openapi`) plus their TypeScript types. Commit `packages/contracts/*`. `npm run contracts:check` (CI) fails if they're stale.
- AI service: `uv sync --directory services/ai` once · `npm run dev:ai` (port 8000, `AI_MODE=mock` by default) · `npm run test:ai` · `npm run lint:ai` (Ruff format + lint, mypy strict). `npm test` does **not** run pytest. uv/Ollama may be missing from an old terminal's PATH: open a new one. Model bake-off: `services/ai/eval/bakeoff/README.md`. Syllabus extraction evaluation (deferred, live model + real syllabi): `services/ai/eval/syllabus/README.md`.

- `npm run dev:web` (needs `dev:api`; Vite proxies `/api` to port 4000) · `npm run dev:web:mock` (UI against MSW mocks, no backend).

## Where to look
| Topic | Doc |
|---|---|
| Components, decisions AD-1…AD-14, security, folder structure | `docs/architecture.md` |
| Tables, constraints, roles, Prisma raw-SQL notes | `docs/database-schema.md`, `docs/prisma-migrations.md` |
| Models, ingestion, RAG, teaching engine, diagrams, quiz, evaluation | `docs/ai-architecture.md` |
| Mastery formula, weak topics, recommendations | `docs/student-knowledge-model.md` |
| Endpoints, SSE, jobs, internal API, contract workflow | `docs/api-documentation.md` |
| Modules 1–4 | `docs/modules/01-…04-*.md` |
| Phases, tiers, cut list, decisions, risks | `docs/development-roadmap.md` |
| Environment setup | `docs/setup-guide.md` |
