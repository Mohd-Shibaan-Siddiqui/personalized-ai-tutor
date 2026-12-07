# Phase 2 Implementation Plan: Academic Structure + Syllabus Extraction

> **Status:** APPROVED 2026-12-06 (all choices in § 4 accepted). **COMPLETE 2026-12-08:** merged into `main` via PR #2, all exit criteria in § 11 met. **Amended 2026-12-08 (team decision):** the real-model extraction evaluation on 3 real syllabi is **deferred** (no representative real syllabi are available yet). It is a future validation task, no longer a Phase 2 exit criterion; see §§ 9–11 and `services/ai/eval/syllabus/README.md`.
> **Duration:** Weeks 3–4 · **Effort:** ~55 team-hours (roadmap § 5), plus ~10 for the job infrastructure pulled forward from Phase 3 (§ 3)
> **Golden-path step delivered:** **2**: create "DBMS" → upload the syllabus PDF → review and confirm the extracted topic tree + prerequisites (development-roadmap § 2)
> **Starts after:** PR #1 (Phase 1) is merged. Phase 2 branches from `main`.

---

## 1. Goal

By the end of Phase 2 a student can:

1. Finish onboarding properly: **steps 2 and 3 become real** (active course, subjects with familiarity, optional syllabus upload, upcoming exams). Completing onboarding now **requires an active course with at least one subject** (api-documentation § 7.2).
2. Manage the **academic structure**: courses, subjects, units, a topic tree up to depth 3, upcoming exams.
3. Build or edit the **topic tree by hand**, and draw **prerequisites**, with cycles refused (`422 PREREQUISITE_CYCLE` showing the path).
4. **Upload a syllabus**, let the AI service extract a **draft** tree with suggested prerequisites in the background, **review and edit** it, and **confirm** it (`REPLACE` the first time, `MERGE` on re-upload, keeping existing topic IDs).
5. See the subject's **topic tree and prerequisite graph** (React Flow, read-only), drawn from confirmed data without the LLM (module 01 § 3.3).

Every later phase hangs its data on these topics: chunks (Phase 3), lessons (4), questions (5), mastery (6), PYQ mapping (7), the planner (9).

---

## 2. Facts established so far

| Fact | Effect on this plan |
|---|---|
| CI, contracts, MSW mocks and the E2E harness exist and run on every PR | Phase 2 extends them; no new infrastructure |
| The three DB roles exist; `tutor_ai` has **no grants yet** | Phase 2 is the first time Python touches the database, so the `tutor_ai` grants arrive now (database-schema § 7 said "mandatory from Phase 3"; it moves forward with the job worker) |
| Bake-off: `qwen3:4b-instruct` was 27/30 on first-try JSON; `qwen3.5:4b` was 30/30. Blind rating pending | Extraction is built and tested against **whatever `LLM_MODEL` says**. The extraction evaluation (§ 11) runs on the model the team picks; the per-step retry covers occasional invalid JSON |
| This laptop's network drops large downloads | No new large dependencies in this phase (PyMuPDF wheel ≈ 20 MB is the largest) |

---

## 3. Scope

The important line to draw: syllabus extraction needs **a document upload, a job queue and a Python worker**, which the roadmap otherwise builds in Phase 3. The plan builds the **minimum of each that syllabus extraction needs**, and Phase 3 extends the same pieces. The alternative (manual trees only now, extraction in Phase 3) would push golden-path step 2 to Week 5 and leave the job infrastructure on the critical path (roadmap § 6).

| In Phase 2 | Not until later |
|---|---|
| Tables: `courses`, `subjects`, `syllabus_units`, `topics`, `topic_prerequisites`, `scheduled_exams`, `scheduled_exam_units`, `documents`, `processing_jobs` | `document_chunks` + pgvector, ingestion, embeddings (**Phase 3**) |
| Upload of **`SYLLABUS` documents only**: PDF, TXT, MD | Other document types, PPTX, OCR of scanned pages (**Phase 3**); images (Phase 7, if approved) |
| Jobs: `GET /jobs/{id}`, cancel; the Python **worker loop** (claim, lease, retry, back-off) | Node's **job finalizer** (first needed for ingestion follow-ups and answer evaluation) |
| `SYLLABUS_EXTRACTION` (text-layer PDFs) | Scanned syllabi (need OCR, Phase 3). Until then the student gets a clear message and can build the tree by hand |
| Prerequisite graph, read-only, laid out by our own code | Interactive editing in the graph; drag-and-drop in the tree (Tier 2) |
| Subject column `teacher_profile_id` | Added with `teacher_profiles` in **Phase 8** (a foreign key can't point at a table that doesn't exist yet) |

---

## 4. Technical choices (approve or change)

| # | Choice | Why | Alternative |
|---|---|---|---|
| P2-1 | **Pull the minimal document + job infrastructure into Phase 2** (§ 3) | Delivers golden-path step 2 on schedule, and the riskiest Phase 3 plumbing (worker, leases, grants) gets built and tested early | Manual trees only; extraction in Phase 3 |
| P2-2 | **NEW: `multer` 2** for multipart uploads (Express team, MIT) | Streams to disk with size limits; the standard choice for Express | `busboy` directly (lower level) |
| P2-3 | **Magic-byte checks written by us** for PDF (`%PDF-`) and TXT/MD (valid UTF-8, no NUL bytes) | Two formats don't justify a library. `file-type` is added in Phase 3 when PPTX arrives | `file-type` now |
| P2-4 | **NEW: `psycopg` 3** (async) + `psycopg_pool` in Python, as the `tutor_ai` role | The driver the docs already name (prisma-migrations § 4); async fits FastAPI; parameters, never string SQL | `asyncpg` |
| P2-5 | **PyMuPDF** for PDF text (already chosen; AGPL is fine because the repo is public, D7) | Text with block positions, so headings can be found | `pypdfium2` |
| P2-6 | **`@xyflow/react` (React Flow)** for the prerequisite graph (already in the stack), with **our own layered layout** (longest-path layering by prerequisite depth) | No layout library needed for a read-only DAG; the algorithm is ~40 lines and worth understanding | `dagre` / `elkjs` |
| P2-7 | **Fewer, larger LLM steps** than module 01 § 3.1: one call per unit returns topics **with** objectives, minutes and difficulty; one call for prerequisites | A 40-topic syllabus would otherwise need ~80 extra calls (~8 min); per-unit calls stay small enough for the model (bake-off: 6 s per structured answer) | Separate calls per topic for objectives and estimates |
| P2-8 | **Deterministic extraction in mock mode**: headings parsed by rules (units by regex, topics by line structure), no LLM | Tests, CI and the E2E get a realistic, repeatable tree from fixture syllabi; members without a model can work on the UI | MockProvider's generic schema example (valid but meaningless) |
| P2-9 | **Tree editing with buttons** (move up/down, indent/outdent, "move to…") instead of drag-and-drop | Accessible and simple; drag-and-drop is a Tier 2 item | A drag-and-drop library now |
| P2-10 | **`REPLACE` is only allowed while the subject has no topics**; otherwise the student must use `MERGE` | `REPLACE` on an existing tree would cascade-delete topics and, from Phase 6, their mastery history. Refused with `409 INVALID_STATE` | Allow `REPLACE` with a confirmation dialog |

---

## 5. Database: migration `academic_structure`

Tables exactly as database-schema § B and § C (`documents`, `processing_jobs`), with these Prisma-invisible parts in the **hand-written section** (prisma-migrations § 3):

| Object | Hand-written SQL |
|---|---|
| One active course per student | `CREATE UNIQUE INDEX … ON courses (user_id) WHERE is_active` |
| Subject names unique per course, case-insensitive | `CREATE UNIQUE INDEX … ON subjects (course_id, lower(name))` |
| No duplicate sibling topics, including at top level | Declared `@@unique`, then **edited** to `NULLS NOT DISTINCT` |
| Range and shape checks | `CHECK`s: semester 1–12, `ends_on >= starts_on`, `unit_number >= 1`, depth 0–3, difficulty 1–5, minutes > 0, weight > 0, `topic_id <> prerequisite_topic_id`, progress 0–100, non-blank names |
| Job polling | Partial index `(run_after) WHERE status = 'PENDING'` |
| `tutor_ai` grants | `SELECT, UPDATE` on `processing_jobs`; `SELECT` on `documents` + **column-level** `UPDATE (status, page_count, extraction_method, error_message, processed_at)`. Nothing else |

**Process (unchanged from Phase 1):** generate with `--create-only`, **show the SQL for review before applying**, apply, `npm run db:drift` must say "No difference detected." A test **logs in as `tutor_ai`** and checks that it can claim a job but **cannot** read `topics` or `users` (the grants are a security boundary, so they get a test).

---

## 6. API (Node) — api-documentation § 7.3, plus parts of § 7.4

| Area | Endpoints | Notes |
|---|---|---|
| Courses | `GET/POST /courses`, `PATCH/DELETE /courses/{id}` | Making a course active deactivates the previous one **in the same transaction** |
| Subjects | `GET/POST /courses/{id}/subjects`, `GET/PATCH/DELETE /subjects/{id}` | Familiarity 0–4, colour `#RRGGBB` |
| Tree | `GET /subjects/{id}/syllabus` | One query + `WITH RECURSIVE`, assembled into the § 7.3 shape |
| Units, topics | `POST /subjects/{id}/units`, `PATCH/DELETE /units/{id}`, `POST /subjects/{id}/topics`, `PATCH/DELETE /topics/{id}`, `POST /topics/reorder` | Depth and `normalizedTitle` computed by the server; re-parenting checks same subject, no loop, depth ≤ 3 |
| Prerequisites | `GET /subjects/{id}/prerequisite-graph`, `POST /topics/{id}/prerequisites`, `PATCH/DELETE /topics/{id}/prerequisites/{pid}` | **Cycle check** before insert: walk from the prerequisite and refuse if it reaches the topic, returning the path. Cross-subject edges allowed (same user) |
| Exams | `GET/POST /subjects/{id}/exams`, `PATCH/DELETE /exams/{id}` | `unitIds` must belong to the subject; empty = whole subject |
| Documents (minimal) | `POST /documents` (`docType = SYLLABUS` only), `GET /documents/{id}`, `GET /documents/{id}/file`, `DELETE /documents/{id}` | ≤ 25 MB, magic bytes, SHA-256 dedupe → `409 DUPLICATE_DOCUMENT`; stored as `{userId}/{uuid}.{ext}` under `STORAGE_DIR`; upload rate limit 30/hour. **Phase 2 returns `201` with `jobId: null`**; Phase 3 switches to `202` + an ingestion job and back-fills earlier uploads (changelog entry) |
| Jobs | `GET /jobs/{id}`, `POST /jobs/{id}/cancel` | § 6.1 shape; `links.resource` → the draft endpoint |
| Syllabus | `POST /subjects/{id}/syllabus/extract`, `GET …/draft?jobId=`, `POST …/confirm` | Below |
| Onboarding | `POST /profile/onboarding/complete` | Now also requires an active course with ≥ 1 subject (`details.missing`) |

**Draft and confirm (the interesting part):**
- `extract` checks that the document is a `SYLLABUS` document of the same user and subject, then inserts a `SYLLABUS_EXTRACTION` job whose payload carries **everything Python needs** (document storage key, existing topic titles), because Python can't read business tables (AD-4).
- `draft` reads `processing_jobs.result` and **validates it with Zod before returning it**. Stored JSON written by another service is input, not truth. Invalid → `FAILED`-style error, never a half-rendered tree.
- `confirm` re-validates the **edited tree from the browser** completely (depth, duplicate siblings, temporary-ID references, cycles among suggested prerequisites), then writes it in **one transaction** and sets the job's `finalized_at`, so the same draft can't be confirmed twice.
- Provenance: a topic whose title the student changed becomes `EXTRACTED_EDITED`; new ones `MANUAL`; suggested prerequisites are stored as `AI_SUGGESTED` and only count once confirmed.
- **MERGE:** units match by `unit_number`; topics match **by `normalizedTitle` under the same parent**. Matched topics keep their ID (so mastery, chunks and questions stay attached later); fields the student edited by hand (`EXTRACTED_EDITED`, `MANUAL`) are never overwritten; unmatched draft topics are inserted; existing topics missing from the draft are **kept** and listed in the response as "not in the new syllabus" for the student to decide.

Every endpoint follows the Phase 1 checklist: strict Zod in and out, owner filter in every query (another user's ID → 404), OpenAPI document, MSW handler, `PROTECTED` list.

---

## 7. AI service (Python)

| Piece | Detail |
|---|---|
| Database access | `psycopg` pool as `tutor_ai`; `DATABASE_URL` added to `services/ai/.env` by `setup:env` |
| Worker | An asyncio task in the same process (ai-architecture § 3.2): claim one job with `FOR UPDATE SKIP LOCKED`, set `RUNNING` + lease, run the handler, write `result`/`SUCCEEDED` or the error with retry back-off (max 3). A `RUNNING` job whose lease is older than 15 min is re-queued. Sleeps 2 s when idle. Checks for cancellation between steps |
| Files | Reads `STORAGE_DIR/{storageKey}` **read-only**, after checking the resolved path stays inside `STORAGE_DIR`. Re-checks magic bytes, ≤ 300 pages, encrypted PDFs refused with a clear message |
| Text extraction | PyMuPDF text layer with block positions (headings by font size/weight); TXT/MD split into pseudo-pages. Pages with almost no text → `SCANNED_SYLLABUS_NOT_SUPPORTED_YET` with a user-safe message |
| `SYLLABUS_EXTRACTION` | 1. Units by regex ("Unit I/1/One", "Module 3"), LLM fixes boundaries only if the regex finds none. 2. One structured LLM call **per unit** → topics/subtopics with objectives, minutes, difficulty. 3. One call for prerequisites, **choosing only from the listed topics**. Each call uses the **BATCH** priority, so tutor requests can go first between steps |
| Validation in code | Dedupe siblings by normalized title, cap depth at 3, drop prerequisites that reference unknown topics, form a cycle or link a topic to its own ancestor/descendant, and add warnings (single-word topics, very long titles, units without topics). Result = the § 7.3 draft shape with temporary IDs + `warnings[]` |
| Mock mode | Rule-based extraction (P2-8), same validation and output shape |
| Contract | The draft is defined in **Pydantic** (source of truth for Python's output) and in **Zod** (Node's input check). A shared fixture `packages/contracts/fixtures/syllabus-draft.json`, produced by Python's tests, is validated by Node's tests, so the two can't drift silently |

---

## 8. Frontend

| Screen | Contents |
|---|---|
| Onboarding step 2 | Course (name, semester, academic year) + subjects (name, code, familiarity 0–4) |
| Onboarding step 3 (optional) | Upload a syllabus per subject; add upcoming exams. "Skip for now" stays |
| Subjects list (dashboard) | Subject cards; the dashboard module links start pointing at real subjects |
| Subject page | Units and topic tree; "Upload syllabus"; exams; prerequisite graph tab |
| Tree editor | Add, rename, delete (with confirmation), move up/down, indent/outdent, move to unit; edit objectives, minutes, difficulty |
| Syllabus review | Job progress (polls `GET /jobs/{id}` every 2 s, then 5 s), then the draft in the **same tree editor**, warnings list, suggested prerequisites (accept/remove), `REPLACE`/`MERGE` (only `MERGE` offered when topics exist), confirm |
| Prerequisite graph | React Flow, read-only, our layered layout; dashed = suggested, solid = confirmed; click a node → it is highlighted in the tree |
| Exams | List + form (type, start date/time in the student's time zone, duration, marks, units) |

Every endpoint gets an MSW handler, so `dev:web:mock` runs the whole phase without a backend, including a fake job that finishes after a few polls.

---

## 9. Tests required to finish Phase 2

| Area | Tests |
|---|---|
| Cycle check | Unit: self-loop, 2-cycle, long cycle with the returned path, diamond (not a cycle), cross-subject edge |
| Tree rules | Depth > 3 refused; re-parent into own subtree refused; parent in another subject refused; duplicate sibling (case/punctuation-insensitive) refused; reorder keeps positions dense |
| MERGE | Integration: re-confirming an edited syllabus **keeps topic IDs**, keeps hand-edited fields, inserts new topics, reports missing ones; double confirm of one job refused |
| Ownership | Every new endpoint: another user's resource → 404; all added to `PROTECTED` |
| Uploads | Wrong magic bytes → 415; > 25 MB → 413; duplicate → 409 with `existingDocumentId`; `storage_key` never in any response; filename never used as a path |
| `tutor_ai` grants | Python can claim/update jobs and read documents; reading `topics`/`users` fails |
| Worker | Against the test DB: two workers never claim the same job; failed job retried with back-off then `FAILED`; expired lease re-queued; cancel stops between steps |
| Extraction | Python unit: validation (duplicates, depth, cycles, unknown refs, ancestor links); rule-based extraction on 3 fixture syllabi; draft fixture validated by Node's Zod |
| Web | Tree editor operations, draft review flow, job polling states, onboarding steps 2–3 against MSW |
| E2E | Golden path extended: onboarding with course + subject → upload fixture syllabus (AI in mock mode) → review → confirm → tree and graph visible → reload keeps it |
| **Evaluation** (**deferred 2026-12-08**, not required to finish Phase 2) | **3 real syllabi** (DBMS, CN + one more) with the live model: % of topics needing correction, prerequisite suggestions kept vs removed, time per syllabus → `model-evaluation.md` § 5. Procedure and measuring query: `services/ai/eval/syllabus/`. Runs when the team has real syllabi; mock-mode and fixture tests above are functional tests, not this quality evaluation |

CI change: the `ai` job gets the database (same `db:up` + migrations as the `api` job), because the worker tests need real Postgres and real grants.

---

## 10. Build steps (each one approved, tested and committed separately, as in Phase 1)

| Step | Content | Owner (roadmap § 4) |
|---|---|---|
| 1 | Migration + grants (SQL shown before applying) + grant test | M2 (+ M3 reviews grants) |
| 2 | Courses, subjects, exams API + onboarding rule | M2 |
| 3 | Units, topics, tree, reorder, prerequisites + cycle check | M2 |
| 4 | Web: onboarding steps 2–3, subject page, tree editor, exams, graph | M1 |
| 5 | Documents (syllabus upload) + jobs API | M2 |
| 6 | Python: DB pool, worker, extraction pipeline (mock + live), validation, contract fixture | M3 |
| 7 | Draft + confirm (REPLACE/MERGE) API + review screen | M2 + M1 |
| 8 | E2E, CI change, docs; ~~extraction evaluation on real syllabi~~ deferred 2026-12-08 (procedure ready in `services/ai/eval/syllabus/`) | All |

---

## 11. Exit criteria (all must be true)

- [x] In the browser against the real stack: onboarding with course + subject → upload a syllabus → review → confirm → tree + prerequisite graph shown; re-upload + `MERGE` keeps topic IDs. (Amended 2026-12-08: was "a real syllabus PDF"; with the AI in mock mode and the fixture syllabus. A real PDF with the live model is part of the deferred evaluation.) *Met 2026-12-08: `e2e/smoke.spec.ts` (onboarding with course + subject in the browser) and `e2e/syllabus.spec.ts` (upload → review → confirm → tree + graph → MERGE keeps all saved topic IDs).*
- [x] The same flow works in mock mode (`dev:web:mock`, and the AI service with `AI_MODE=mock`). *Met 2026-12-08: `dev:web:mock` with a one-off Playwright run (onboarding → upload → review → REPLACE → graph → MERGE → scanned failure); the AI in mock mode is what the E2E uses.*
- [x] All tests in § 9 pass; CI green on the Phase 2 PR. *Met 2026-12-08: locally API 343, web 92, Python 137, E2E 4; on GitHub all 6 checks green on PR #2 (run 47904080256), which was then merged.*
- ~~Extraction evaluated on 3 real syllabi and recorded in `model-evaluation.md`.~~ **Deferred 2026-12-08** (no real syllabi yet): a documented future validation task (`model-evaluation.md` § 5), not an exit criterion.
- [x] Docs updated: api-documentation changelog, database-schema (grants moved to Phase 2), `CLAUDE.md`, `setup-guide.md` (new `.env` values), `module-status.md`.

---

## 12. Risks specific to Phase 2

| Risk | Mitigation |
|---|---|
| Real syllabi have messy formats (tables, two columns, scanned) | Regex + layout heuristics first, LLM only per unit; review screen; manual tree as fallback; scanned → clear message until Phase 3 OCR |
| The 4B model invents topics not in the syllabus | Each unit call receives **only that unit's text**; warnings for topics whose words don't appear in the source text; the student reviews before anything is saved |
| Job-queue bugs (double claims, stuck jobs) | `SKIP LOCKED`, leases, and worker tests against real Postgres |
| MERGE loses or duplicates data | Matching rule kept simple and documented; integration tests on ID preservation |
| Phase 2 grows into Phase 3 | The scope table (§ 3) is the contract: no chunking, embeddings or OCR in this phase |

---

## 13. What I need from you

1. **Approval** of this plan, including the two **NEW** libraries (P2-2 `multer`, P2-4 `psycopg`) and the other choices in § 4, or changes to them.
2. ~~**Three real syllabi** by the end of Week 4~~ (deferred 2026-12-08: no longer needed to finish Phase 2; still wanted later for the evaluation): PDFs your college gives out, DBMS and CN plus one more. They stay out of the public repo unless they are publicly published documents.
3. Still open from Phase 1: merging PR #1, the blind model rating, D22/D23.
