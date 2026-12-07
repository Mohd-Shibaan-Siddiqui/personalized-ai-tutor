# Module Status

> Updated at the end of every phase and on integration Fridays (development-roadmap § 7.2).
> **Last updated:** 2026-12-08 · **Current phase:** Phase 2 (academic structure + syllabus extraction): build steps 1–8 done on `feature/phase2-academics` (rebased onto `main`), **except the real-model extraction evaluation**, which waits for 3 real syllabi from the team; **Phase 2 is not complete until it is done**. Not pushed yet (no PR). Phase 1: **PR #1 merged** 2026-12-06; still open from its exit criteria: the blind model rating and the fresh-clone check by every member

**Legend:** ✅ done · 🟡 in progress · ⬜ not started · ⛔ blocked · ✂️ cut (see roadmap § 8)

---

## 1. Design documents

| Document | Status | Notes |
|---|---|---|
| `architecture.md` | ✅ v1.0 approved | AD-1…AD-14 |
| `database-schema.md` | ✅ v1.0 approved | 43 tables; includes changes from the knowledge, planner, exam and API docs |
| `ai-architecture.md` | ✅ v1.0 approved | LlamaIndex dropped; Qwen3-4B-Instruct default |
| `student-knowledge-model.md` | ✅ v1.0 approved | Golden example verified by script |
| `api-documentation.md` | ✅ v1.0 approved | Phases 1–5 in full; 6–10 outlined |
| `development-roadmap.md` | ✅ v1.0 approved | Decision log § 9 |
| `modules/01-learn-from-scratch.md` | ✅ v1.0 | |
| `modules/02-study-and-practice.md` | ✅ v1.0 | |
| `modules/03-exam-intelligence.md` | ✅ v1.0 approved | |
| `modules/04-study-planner.md` | ✅ v1.0 approved | |
| `setup-guide.md` | ✅ v1.0 (pre-implementation) | Commands finalized in Phase 1 |
| `CLAUDE.md` | ✅ v1.0 | Commands section filled in Phase 1 |
| `phase-plans/phase-1-plan.md` | ✅ approved 2026-12-05 | Foundation: auth slice, AI skeleton, CI, bake-off, Prisma spike |
| `phase-plans/phase-2-plan.md` | ✅ approved 2026-12-06 | Academic structure, documents + jobs (minimal), syllabus extraction |
| `model-evaluation.md` | 🟡 | Full bake-off measured 2026-12-06: qwen3.5:4b passes speed/TTFT/JSON (30/30), current default qwen3:4b-instruct fails JSON (27/30); 4B models exceed 11 GB only with ~8 GB of other apps open. Provisional pick qwen3.5:4b; **blind quality rating by two members pending** |

## 2. Pending information (not decisions; they only need facts)

| # | Item | Needed by | Effect while missing |
|---|---|---|---|
| ~~D1~~ | ~~Laptop GPU model(s)~~ **Resolved 2026-12-05:** NVIDIA RTX 3050 6 GB Laptop GPU, 11.7 GB RAM | — | The bake-off confirms that the model fits fully in VRAM |
| D22 | Semester dates, realistic hours/week per member | Phase 1 planning | Plan assumes 16 weeks × 12 h/member |
| D23 | Which member takes frontend / backend / AI | Phase 1 start | Ownership tables say "Member 1/2/3" |

## 3. Implementation by phase

| Phase | Scope | Frontend | Backend | AI/ML | Tests | Golden-path step |
|---|---|---|---|---|---|---|
| 0 | Setup, bake-off, collect PYQs | 🟡 | 🟡 | 🟡 | — | — |
| 1 | Foundation: repo, CI, auth, profile | 🟡 | 🟡 | 🟡 | 🟡 | 1 |
| 2 | Academic structure, syllabus extraction | 🟡 | 🟡 | 🟡 | 🟡 | 2 |
| 3 | Documents, ingestion, RAG | ⬜ | ⬜ | ⬜ | ⬜ | 3 |
| 4 | Learn From Scratch, diagrams | ⬜ | ⬜ | ⬜ | ⬜ | 4 |
| 5 | Practice: quizzes, evaluation | ⬜ | ⬜ | ⬜ | ⬜ | 5 |
| 6 | Knowledge model | ⬜ | ⬜ | — | ⬜ | 5 |
| 7 | PYQ extraction + analytics | ⬜ | ⬜ | ⬜ | ⬜ | 6 |
| 8 | Exam intelligence generation, revision | ⬜ | ⬜ | ⬜ | ⬜ | 7–8 |
| 9 | Planner, rescheduling | ⬜ | ⬜ | — | ⬜ | 9 |
| 10 | Progress analytics, integration | ⬜ | ⬜ | — | ⬜ | 10 |
| 11 | Hardening, Docker, docs, evaluation | ⬜ | ⬜ | ⬜ | ⬜ | Full |

## 4. Brief MVP capabilities (Tier 1)

| # | Capability | Status | Notes |
|---|---|---|---|
| 1 | Registration and onboarding | ✅ | All 4 onboarding steps (Phase 2 step 4); the syllabus upload is on the subject page instead of onboarding step 3 (§ 6) |
| 2 | Course and subject setup | ✅ | API (Phase 2 step 2) + screens: onboarding, Subjects page, dashboard cards, exams (Phase 2 step 4) |
| 3 | Syllabus upload and topic extraction | 🟡 | Manual tree editor, prerequisites, graph (steps 3–4); upload, worker, extraction, review, REPLACE/MERGE (steps 5–7), tested end to end in a browser with the AI in mock mode and in `dev:web:mock` (step 8). **Open:** extraction quality with the real model on 3 real syllabi (§ 5) |
| 4 | PDF upload and RAG with citations | ⬜ | |
| 5 | Learn From Scratch | ⬜ | |
| 6 | Flowchart and concept-map generation | ⬜ | |
| 7 | Doubt solving | ⬜ | |
| 8 | Quiz generation and answer evaluation | ⬜ | |
| 9 | Basic topic mastery tracking | ⬜ | |
| 10 | PYQ extraction and topic frequency | ⬜ | |
| 11 | Teacher profile | ⬜ | |
| 12 | Pattern-informed practice questions | ⬜ | |
| 13 | Quick revision notes | ⬜ | |
| 14 | Automatic study schedule | ⬜ | |
| 15 | Automatic rescheduling | ⬜ | |
| 16 | Visual progress validation | ⬜ | |

## 5. Evaluation results (filled in as measured)

| Measurement | Status | Result |
|---|---|---|
| Model bake-off (speed, memory, JSON validity, quality) | 🟡 | Speed, memory and JSON validity measured 2026-12-06 (`model-evaluation.md`); blind quality rating pending |
| Syllabus extraction on 3 real syllabi, live model (Phase 2) | ⛔ | Waiting for the team's real syllabi (DBMS, CN + one more); synthetic/test syllabi are not substitutes |
| Retrieval Recall@5 (RAG phases 1→4) | ⬜ | |
| Answer faithfulness / citation validity | ⬜ | |
| Diagram validity rate | ⬜ | |
| Quiz quality (team rating) | ⬜ | |
| AI vs human marking agreement | ⬜ | |
| PYQ extraction accuracy | ⬜ | |
| Priority backtest (marks coverage@K vs baselines) | ⬜ | |

## 6. Known issues / blockers

- **Uploaded files outlive a deleted account.** Deleting a user removes the rows by `ON DELETE CASCADE`, but the database can't delete files in `storage/{userId}/`. Not reachable yet (there is no account deletion); when it is added, it must also delete that folder. (Deleting a document does delete its file.)
- **Upload tests under jsdom:** jsdom's `File`/`FormData` don't work with Node's `fetch` (wrong `Content-Length`; MSW can't parse the multipart body). The mock upload tests run in Vitest's `node` environment (`src/mocks/handlers/documents.test.ts`, `syllabusImport.test.ts`). The upload form on the subject page (`SyllabusUpload`) therefore has no jsdom test; the review screen after it does, and the E2E (`apps/web/e2e/syllabus.spec.ts`, step 8) covers the click-through in a real browser.
- **Syllabus upload is on the subject page, not in onboarding step 3** (phase-2-plan § 8 put it in both): the review screen is a page of its own, which doesn't fit inside the wizard. Onboarding step 3 now points to the subject pages.
- **E2E on this laptop:** Playwright's own Chromium is not downloaded here; `PLAYWRIGHT_CHANNEL=msedge npm run test:e2e` runs it with Edge (setup-guide). CI uses Chromium.

- **PyMuPDF 2.x installs more than it needs:** `pymupdf` 2.2 depends on `onnxruntime`, `numpy`, `networkx`, `protobuf` and two empty shim packages (its layout analysis), about 180 MB on disk. `import pymupdf` doesn't load them (measured: +43 MB memory, none of these modules imported), and their licences are MIT/BSD/Apache. Not changed, because the plan approved `pymupdf>=1.26`; pinning `<2` is the alternative if disk space matters.
- **Syllabus documents stay `QUEUED`:** Phase 2 has no ingestion, so a syllabus document's `status` never changes (its `page_count` and `extraction_method` are set by the extraction job). Phase 3's ingestion sets `PROCESSING`/`READY`.
- **Live extraction is untested against the real model:** step 6 tests live mode with a scripted fake model. Its quality on real syllabi (phase-2-plan § 9 "Evaluation") is **blocked until the team provides 3 real syllabi**; Phase 2 stays open until it is measured and recorded in `model-evaluation.md`.

## 7. Changelog

| Date | Change |
|---|---|
| 2026-12-05 | Design phase complete; all recommendations accepted; status file created |
| 2026-12-05 | Phase 1 plan approved. Week 0 on the lead laptop: installed uv 0.13.13, Ollama 0.40.21, Docker Desktop 4.101.0, WSL2 engine; `.wslconfig` memory cap 3 GB; Ollama env vars set; local git repo initialized (`main`, no commits yet). **Pending:** Windows restart, Docker first start, model pulls, GitHub remote |
| 2026-12-06 | Phase 1 step 1 done (branch `feature/phase1-foundation`): monorepo root, ESLint/Prettier/TypeScript 6.0 tooling, Docker Postgres 16 + pgvector 0.8.7 on port 5433, three DB roles + `ai_tutor`/`ai_tutor_test` databases, `db:verify` checks (incl. negative test). All three bake-off models pulled. Note: npmjs.org was blocked on the lead laptop's wired network; installs worked on another network |
| 2026-12-06 | Phase 1 step 2 done: `apps/api` Express 5 foundation (Zod config, pino with redaction, request IDs, helmet, standard errors, body validation, `/health`), Prisma 7.10.1, migration `20261206000000_identity` (users, refresh_tokens, student_profiles + CHECKs + role grants) applied to dev and test DBs, demo-student seed, `setup:env` script. 40 tests passing. `effect` overridden to 3.22.6 (ReDoS advisory in a Prisma CLI dependency) |
| 2026-12-06 | Phase 1 step 3 done: Prisma raw-SQL spike (branch `spike/prisma-raw-sql`, not merged). Pattern documented in `docs/prisma-migrations.md`; `npm run db:drift` added. Findings: CHECK/partial/expression indexes/grants survive; NULLS NOT DISTINCT, GIN and generated columns must be declared; HNSW can't be declared (not needed for MVP); pgvector is not trusted (no CREATE EXTENSION in migrations). `prisma migrate reset` left untested by team decision and banned. Scratch DBs `ai_tutor_spike`, `ai_tutor_spike2` left in the local container |
| 2026-12-06 | Phase 1 step 4 done: auth (register, login, refresh rotation with reuse detection, logout, me) and profile (GET/PUT, onboarding complete) APIs; jose HS256 tokens, httpOnly SameSite=Strict cookie, Origin check, per-IP+email rate limits, timing-safe login, strict Zod schemas, protected router. 106 tests passing; 3 mutation checks caught; manual curl flow against the dev server verified |
| 2026-12-06 | Phase 1 step 5 done (Node side): Zod response schemas, OpenAPI 3.1 generation (`packages/contracts/api.openapi.yaml`), TypeScript types via openapi-typescript (own TypeScript 5.9 in `packages/contracts`), `contracts:generate` / `contracts:check`, contract tests validating every response. 114 tests passing. Python side (`ai.openapi.json`) follows in step 7 |
| 2026-12-06 | Phase 1 step 6 done: React app (Vite 8, React 19, React Router 8, TanStack Query, React Hook Form + Zod, Tailwind 4). Login/register, session restore on reload, in-memory access token with single-flight refresh (Web Locks across tabs) and one retry on 401, route guards with open-redirect-safe `returnTo`, onboarding wizard (steps 1 and 4; 2 and 3 placeholders), dashboard shell with phase-tagged module links, Settings. MSW mocks shared by `dev:web:mock` and tests. 36 web tests; 5 mutation checks caught; golden path verified through the Vite proxy against the real API. **Not yet verified by clicking in a real browser** (no browser tool in this session; Playwright E2E is step 8) |
| 2026-12-06 | Phase 1 step 7 done: Python AI service skeleton in `services/ai` (FastAPI app factory, `X-Internal-Token` on every route, request IDs, JSON logs, camelCase Pydantic models, Ollama and mock LLM providers with schema-validated structured output and one retry, priority scheduler with concurrency 1 and `AI_BUSY`, mock 384-dim embeddings, `/health`, startup warm-up). `ai.openapi.json` + types in `packages/contracts`; Node `aiClient` and `ai` field in Node `/health` (degraded, still 200, when Python is down); `setup:env` syncs the token; root `dev:ai`, `test:ai`, `lint:ai`. Model bake-off harness in `services/ai/eval/bakeoff/`, smoke-tested on qwen3-4b-instruct (41.8 tok/s, TTFT 1.4 s, JSON 6/6, peak RAM 11.0 GB; `docs/model-evaluation.md`). The smoke run found that Ollama's `format` alone ignored a regex rule (diagrams 0/3 valid); the schema now also goes into the prompt (3/3). 34 Python tests (Ruff + strict mypy clean), 8 Python mutation checks caught; 122 API + 36 web tests. End to end: token required, Node request ID in Python's log, no token in either log, Python bound to 127.0.0.1 only. **Full bake-off not yet run** (needs ~1 h with other apps closed). `npm test` does not run pytest (use `npm run test:ai`; CI runs both from step 8) |
| 2026-12-06 | Phase 1 step 8 done: GitHub Actions CI (`.github/workflows/ci.yml`, 6 jobs: checks, web, api, ai, contracts, e2e; actions pinned to commit SHAs; read-only permissions) and a Playwright golden-path smoke test (`apps/web/e2e/smoke.spec.ts`: health incl. AI → register → onboarding 1–4 → reload stays logged in, no token in storage → logout → protected page redirects → log in again). E2E runs a production-like stack (compiled API with NODE_ENV=production, `vite build` + preview, AI in mock mode) on ports 5174/4100/8100 against `ai_tutor_test`. Deviations from plan § 11: the database is started with `docker compose` (same init scripts as laptops) instead of a CI service container, and repo-wide lint/format/typecheck got their own `checks` job (6 jobs, not 5); the api job also checks `db:drift` and the seed. **The E2E found a real bug:** Chromium-based browsers report India's zone as the legacy `Asia/Calcutta`; the web app now shows and saves current IANA names (`currentTimeZoneName`, 4 unit tests). Verified: every job's commands run in a fresh clone with an empty database (separate `ai-tutor-ci` compose project, port 5434); 4 E2E mutation checks caught (cookie path, logout, token mismatch, time zone). **Not yet verified on GitHub** (no remote yet), so branch protection is not set up; actionlint was not available (structure checked with a YAML parser instead) |
| 2026-12-06 | Full model bake-off run (`docs/model-evaluation.md`; provisional pick qwen3.5:4b, blind rating pending). Public repo created: https://github.com/Mohd-Shibaan-Siddiqui/personalized-ai-tutor. Before the first push, commit author emails were rewritten to the GitHub noreply address (file contents verified identical; one commit made while the shared laptop's git identity was set to another member was re-credited at the owner's request). `main` and `feature/phase1-foundation` pushed; **PR #1** opened; **first CI run green on GitHub: all 6 jobs in 69 s**, including E2E with Playwright's Chromium. Branch protection on `main`: PR + 1 approval (stale approvals dismissed), the 6 checks required, branch up to date, conversations resolved, applies to admins, no force pushes or deletion. `spike/prisma-raw-sql` stays local |
| 2026-12-06 | Phase 2 plan approved (`docs/phase-plans/phase-2-plan.md`, all choices in § 4). Work stacked on branch `feature/phase2-academics` (from the Phase 1 branch, rebased onto `main` once PR #1 merges). Step 1 done: migration `academic_structure` (9 tables, 9 enums; hand-written partial/expression uniques, `NULLS NOT DISTINCT` sibling titles, 27 CHECKs, job-queue partial indexes, column-level `tutor_ai` grants; `db:drift` clean). 21 new DB tests incl. the `tutor_ai` boundary (claim with `SKIP LOCKED`, forbidden columns/tables); 2 deliberate mutations caught. New env `TEST_AI_DATABASE_URL`; dev deps `pg`, `@types/pg` |
| 2026-12-06 | Phase 2 step 2 done: courses, subjects and exams API (13 endpoints, OpenAPI, contracts, MSW mocks with the same rules). One active course per student (switched in one transaction), case-insensitive subject names (409), palette colours, exam units checked against the subject (422 `UNIT_NOT_IN_SUBJECT`), malformed URL IDs → 400. Seed gives the demo student a course with DBMS + CN. 43 new API tests + 3 mock tests; 3 deliberate mutations (owner filter, active-course switch, unit check) caught; E2E green. The onboarding course/subject requirement moves to step 4 with the screens |
| 2026-12-06 | Phase 2 step 3 done: syllabus tree (units, topics up to depth 3, moves with the subtree, reorder of one complete sibling group) and prerequisites (cross-subject links, cycle check with the loop shown, ancestor rule, AI-suggestion confirm, graph view). 12 endpoints with OpenAPI, contracts and MSW mocks. Cycle check = breadth-first search in memory, under a per-student advisory lock (proved: removing it lets 2 simultaneous opposite links through). 27 unit tests (title normalization, path search, tree helpers) + 32 API tests + 3 mock tests; 4 deliberate mutations caught |
| 2026-12-06 | Phase 2 step 4 done: web screens. Onboarding steps 2 (course + subjects, required) and 3 (exams, optional); the API and the mock now refuse to finish onboarding without an active course with ≥ 1 subject. New **Subjects** page and subject page with tabs: **tree editor** (units; add, rename, delete with confirmation, move up/down, indent/outdent, move to unit; objectives, minutes, difficulty; prerequisites with strength, confirm, remove, loops refused with the path), **prerequisite graph** (React Flow `@xyflow/react` 13, read-only, our longest-path layered layout, dashed = suggested, plus a text list for keyboard/screen readers; clicking a topic highlights it in the tree) and **exams** (entered in the student's time zone, stored in UTC). Dashboard shows subject cards. 16 new web tests + 1 API test reworked; E2E extended (onboarding with course/subject/exam, tree, prerequisite, graph drawn in a real browser, reload keeps the tree). 8 deliberate mutations caught (one only after strengthening a too-weak outdent test) |
| 2026-12-06 | Phase 2 step 5 done: documents and jobs API. Syllabus upload (`multer` 2, streamed to disk, ≤ 25 MB, type decided from the content, SHA-256 duplicates → 409, stored as `{userId}/{uuid}.{ext}` under `STORAGE_DIR`, which defaults to the repo's `storage/`), document get/download (safe headers)/delete, job status with `links.resource`, and cancel (conditional update, so a running job's late result can't overwrite it). 30 uploads per student per hour. OpenAPI, contracts and MSW mocks. 11 file/storage unit tests + 21 API tests + contract checks + 3 mock tests; 10 deliberate mutations caught (one only after replacing a timing-dependent race test with a deterministic one) |
| 2026-12-06 | Phase 2 step 6 done: the Python job worker and syllabus extraction. `psycopg` 3.3 + `psycopg-pool` (as `tutor_ai`) and `pymupdf` 2.2 added (P2-4, P2-5). Worker: claim by type with `FOR UPDATE SKIP LOCKED`, lease renewed by progress, conditional writes (a cancel always wins), permanent failures with `result.error.code`, retries 30 s / 2 min, release on shutdown, expired leases re-queued. Extraction: PyMuPDF text layer with font size/bold/indent, TXT/MD pseudo-pages, scanned/encrypted/> 300 pages refused; units by regex; topics by rules (mock) or one LLM call per unit at BATCH priority (live, fallback to rules); prerequisites by containment (mock) or one LLM call; validation in code (merge duplicates, depth ≤ 3, ranges, ≤ 500 topics, prerequisite checks, warnings). `/health` checks the database. Uvicorn uses `--loop asyncio:SelectorEventLoop` (psycopg on Windows); the AI's database URLs use `127.0.0.1` (an async connect to `localhost` hung: the container listens on IPv4 only). New: `npm run db:migrate:test`; CI's `ai` job now starts the database. Contract fixtures in `packages/contracts/fixtures/`: the syllabus draft (from Python's tests) and title-normalization cases checked by **both** Node and Python. Tests: Python 137 (3 sample syllabi: TXT, Markdown, generated PDF; worker on the real test database), API 311; 19 deliberate mutations caught (two needed new tests: the whole-key match and a corrupted document row). Found on the way: Python tests could read the dev `DATABASE_URL` from `.env` (`Settings.model_validate` reads it), now forced off |
| 2026-12-06 | Phase 2 step 7 done: syllabus import. **API:** `POST …/syllabus/extract` (202 job; an unfinished job for the same document is reused), `GET …/syllabus/draft` (the worker's result parsed with Zod and checked with the confirm rules; `502 JOB_RESULT_INVALID` otherwise), `POST …/syllabus/confirm` (complete reviewed tree, depth limited by the schema itself, 1 MB body; REPLACE only into an empty subject; MERGE keeps matched topic IDs and hand-edited fields, adds new topics, lists missing ones; provenance from comparing with the stored draft; suggestions stored as AI_SUGGESTED with a cycle check over all the student's links; one transaction under the structure lock that also sets `finalized_at`). **Web:** "Upload your syllabus" on the subject page; review page `/subjects/:id/syllabus/review/:jobId` (progress bar polling 2 s then 5 s, stop, failure message, the draft in the same tree editor via local actions, warnings, suggested prerequisites to keep or drop, REPLACE/MERGE chosen from the subject's state, saved summary). The tree editor's actions became an interface (`TreeActions`): API mutations on the subject page, a local draft store (`draftTree.ts`) on the review page. MSW: extract, a job that finishes after three polls (a file named "…scan…" fails like a scanned PDF), the Python fixture as the draft, confirm. Title normalization now shared by web too (`lib/titles.ts`, checked against the fixture). Tests: API 343 (17 import integration, 12 schema/tree), web 92 (draft editing, review screen, mock flow), Python 137, E2E 2 (Edge); the real stack (Node + Python worker + Postgres) checked by a script: upload → worker → draft → REPLACE (63 topics) → second save 409 → revised upload → MERGE kept 63/63 IDs. 26 deliberate mutations caught (two needed new tests: re-importing a link the student already has, and a draft move that would exceed 3 levels) |
| 2026-12-06 | **PR #1 (Phase 1) merged into `main`** (approved; all 6 checks green). Still open from Phase 1's exit criteria: the blind model rating and the fresh-clone check by every member |
| 2026-12-08 | Phase 2 step 8 (all but the real-model evaluation). `feature/phase2-academics` **rebased onto `main`** after PR #1's merge: no conflicts, and the resulting files are byte-identical to before the rebase (`git diff` empty). **E2E:** new `apps/web/e2e/syllabus.spec.ts` against the real stack (compiled API, Python worker in mock mode, `ai_tutor_test`): upload a TXT syllabus → the worker's draft (5 units, 63 topics) → rename one topic, delete one, keep the suggestion → REPLACE (62 topics) → reload → graph (62 nodes, 1 dashed arrow) → upload a revised syllabus → drop its new suggestion → MERGE (5 added, 60 matched, 2 kept and listed) → **all 62 saved topic IDs unchanged** (compared through `GET …/syllabus`), graph 67 nodes / 1 arrow; a text-free PDF fails with the "scanned" message. This also proves the AI service's database connection on every run (removed from § 6). The E2E now gives the API and the AI service the **same `STORAGE_DIR` explicitly** (`storage/e2e/`, apart from dev uploads); before, they agreed only by default, and a `STORAGE_DIR` in one `.env` would have split them. CI: only the E2E step's name changed (the job name is a required check and stays). **Mock mode** (`dev:web:mock`) checked once with a temporary Playwright script (not committed): onboarding → upload → progress → review → REPLACE → reload → graph → MERGE → "scanned" failure, all passed. 3 deliberate mutations caught by the new E2E (MERGE not matching subtopics; the AI service reading another storage folder; the review screen saving an unticked suggestion). Tests: API 343, web 92, Python 137 (Ruff + mypy clean), E2E 4/4 (Edge), lint/format/typecheck/contracts/drift clean. Docs: CLAUDE.md, setup-guide (E2E, AI `/health` database, Vite lock troubleshooting), api-documentation changelog (no endpoint changes). **Open:** extraction evaluation on 3 real syllabi with the live model (waiting for the team's syllabi), then push + PR |
