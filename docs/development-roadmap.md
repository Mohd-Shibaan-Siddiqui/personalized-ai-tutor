# Development Roadmap

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9).
> **Applies to:** all three members.
> **Related:** every other document in `docs/`. This one turns the designs into a sequence of work.

---

## 1. Assumptions (correct these first)

| Assumption | Value used in this plan | Why it matters |
|---|---|---|
| Semester length available for building | **16 weeks** after the plan is approved, plus a "Week 0" for setup | Determines how much fits |
| Time per member | **~12 hours/week** alongside other courses | Team capacity ≈ 3 × 12 × 16 ≈ **575 hours** |
| Experience | Learning several of these technologies along the way | Early phases include learning time |
| Final demo | On a team laptop (architecture § 9) | No paid hosting needed |
| Mid-semester review | Around **Week 8** | A milestone is placed there |

**Effort reality check:** the rough estimate for all eleven phases is **~635 team-hours** (§ 5), which is **more than the ~575 available**. That's normal for an ambitious brief, and it's why this plan has **priority tiers (§ 3)** and a **pre-agreed cut list (§ 8)**. Scope is reduced by decision, not by running out of time.

---

## 2. The golden path (what the final demo must show working)

Every phase adds part of **one connected story**. If this path works end-to-end, the project is a success even if stretch features are missing.

```
 1. Register → onboarding (program, semester, study hours)
 2. Create "DBMS" → upload the syllabus PDF → review and confirm the extracted topic tree + prerequisites
 3. Upload lecture notes → ask "Why is BCNF stricter than 3NF?" → answer with page citations
 4. "Teach me Normalization from zero" → step-by-step lesson with a flowchart → understanding checks adapt
 5. Take a practice quiz → descriptive answer gets rubric feedback → mastery for 3NF updates (35% → 58%)
 6. Upload 5 past papers → review the extraction → "Normalization: 4 of 5 papers" → priority ranking
 7. Teacher profile (past papers + your description) → pattern-informed probable practice questions
 8. Quick 30-minute revision for the DBMS exam
 9. Add exams (DBMS in 7 days, CN in 12) → automatic plan → skip a day → plan repairs itself with a summary
10. Dashboard: DBMS 70% covered vs 40% mastered · planned vs actual · mastery rising over time
```

Seed data (`apps/api/prisma/seed.ts`) will recreate this demo student, so the demo never depends on live uploads working on the day.

---

## 3. Priority tiers

### Tier 1: MVP (the brief's 16 MVP capabilities, in their **minimum viable form**)

| # | Capability (brief § 11) | Minimum viable form |
|---|---|---|
| 1 | Registration and onboarding | Email/password, profile, onboarding wizard |
| 2 | Course and subject setup | CRUD + upcoming exams |
| 3 | Syllabus upload and topic extraction | Extraction job + review/confirm screen |
| 4 | PDF upload and RAG with citations | Vector + metadata-filtered retrieval, verified citations, grounding label |
| 5 | Learn From Scratch | Lesson state machine, the 12 steps grouped into turns, adaptation rules |
| 6 | Flowchart and concept-map generation | Diagram JSON → Mermaid (flowchart + concept map as a Mermaid graph) |
| 7 | Doubt solving | Streaming RAG chat, direct + exam-oriented modes |
| 8 | Quiz generation and answer evaluation | MCQ/TF/short/descriptive, automatic checks, rubric evaluation |
| 9 | Basic topic mastery tracking | The two-pile formula, history, weak topics |
| 10 | PYQ extraction and topic frequency | Extraction + review + frequency/marks/recency analytics |
| 11 | Teacher profile | PYQ statistics + student input, shown separately |
| 12 | Pattern-informed practice questions | Priority engine + generation with code-written reasons |
| 13 | Quick revision notes | Revision plan + cached short notes per topic + final quiz |
| 14 | Automatic study schedule | Task generation, capacity, priority, feasibility, placement |
| 15 | Automatic rescheduling | Lazy reconciliation + REPAIR mode + change summary |
| 16 | Visual progress validation | Coverage vs mastery, planned vs actual, mastery-over-time charts |

### Tier 2: should have (adds quality; built if Tier 1 is on schedule)

Hybrid keyword + vector retrieval (RRF) · hint and Socratic modes · interactive concept maps in **React Flow** · ER and sequence diagrams · all 9 PYQ analyses (beyond frequency, marks and recency) · question clustering · teacher-specific shrinkage · priority backtest · consistency insights (§ 10 of the planner doc) · misconception tracking UI · Leitner review scheduling · drag-and-drop week calendar.

### Tier 3: stretch (only with spare time)

Reranker · conversational query rewriting · teacher-material analysis (slides → emphasis) · mock paper in the exam's format · image uploads (phone photos) with OCR · Qwen3.5 vision experiments · pre-generation of revision material · exam answers sized to marks for every marks value · notifications.

### Postponed by the brief (not in this project)
Sophisticated knowledge tracing · Graph RAG / agentic RAG · RL scheduling · voice · video · custom-trained LLMs · full LMS · mobile apps · camera or emotion monitoring.

---

## 4. Timeline

Each phase ends with a **working vertical slice** (database → API → UI → tests) that adds to the golden path. Members **overlap phases**: the AI member often starts the next phase's pipeline while the others finish the current phase's UI and API.

| Week | Phase(s) | Member 1: Frontend | Member 2: Backend | Member 3: AI/ML | Golden-path step done |
|---|---|---|---|---|---|
| **0** | Setup | Learn React + TS + Tailwind basics; read docs | Learn Express + Prisma; read docs | **Model bake-off**; collect sample notes and **PYQs** | Decisions made (§ 9) |
| **1** | 1: Foundation | Vite app shell, router, Tailwind, MSW mocks, auth pages | Monorepo, Docker Postgres, Prisma base schema, auth API, CI | FastAPI skeleton, mock mode, provider interfaces, `/health`; bake-off continues | — |
| **2** | 1: Foundation | Onboarding wizard, auth flow (refresh, retry once) | Profile API, error handling, rate limits, auth tests (incl. cross-user 404) | Bake-off report → model decision; extraction (PyMuPDF, python-pptx) | **1** |
| **3** | 2: Academic | Course/subject/exam screens | Academics API: units, topics, tree, prerequisites (cycle check) | Cleaning + chunking + embeddings; syllabus-extraction prompt | — |
| **4** | 2 → 3 | Topic tree editor, prerequisite graph (React Flow, read-only) | Syllabus draft/confirm (MERGE logic), document upload, job table | Job worker, `DOCUMENT_INGEST`, chunk storage with `tutor_ai` role | **2** |
| **5** | 3: RAG | Upload UI + progress, syllabus review screen | Jobs API, job finalizer, SSE proxy | Retrieval (vector + filters), citations, grounding, injection defence | — |
| **6** | 3 → 4 | Doubt chat with streaming, citation chips, PDF viewer to page | Conversations/messages API, storage of citations | Retrieval evaluation set (40 Qs); lesson-turn prompts; diagram schema + validator + Mermaid compiler | **3** |
| **7** | 4: Learn | Lesson UI (steps, quick actions, checks), Mermaid renderer (strict + DOMPurify) | Lesson state machine + adaptation rules (Node) | Lesson-turn endpoint + judgments; diagram generation + retries | — |
| **8** | 4 + **mid-semester review** | Polish lesson flow; concept map rendering | Lesson ↔ knowledge hooks (`markCovered`) | Diagram evaluation (30 generations) | **4** ✅ *Milestone A* |
| **9** | 5 + 6: Practice + Knowledge | Quiz UI (autosave, submit, results) | Assessments API, objective grading, **knowledge module (formula, replay, golden test)** | Quiz generation + automatic checks (incl. restricted arithmetic evaluator) | — |
| **10** | 5 + 6 | Results + feedback UI, mastery display, weak topics, recommendations | Evaluation job finalization in a transaction, misconceptions, weak-topic rules | Rubric evaluation with quote verification; evaluation agreement test (30 answers) | **5** |
| **11** | 7: PYQ | PYQ review screen (side-by-side, merge/split) | Exam-paper APIs, confirm flow, recompute triggers | PYQ extraction (regex + LLM + OCR), marks-sum check, topic mapping | — |
| **12** | 7 + 8: Exam intel | PYQ report dashboard, teacher profile screen | Priorities storage, teacher profile API | Analytics report, priority engine, backtest, probable questions | **6, 7** |
| **13** | 8 + 9 | Revision mode UI, probable question cards | Revision-session planner, **scheduler (tasks, capacity, priority, feasibility, placement)** | Revision materials generation + caching; exam answer templates | **8** |
| **14** | 9 + 10: Planner + progress | Today view, week view, triage panel, dashboards | Reconciliation + REPAIR, sessions, snapshots, analytics endpoints | Help integration; AI evaluation report (`model-evaluation.md`) | **9, 10** ✅ *Milestone B* |
| **15** | 11: Hardening | Accessibility pass, empty/error states, demo polish | Security review (checklist), regression tests, Docker Compose, seed data | Prompt and threshold tuning from evaluation, AI security tests (injection) | Full path |
| **16** | Buffer + final | Demo rehearsal, report screenshots | Docs, setup guide verified on a clean machine | Final evaluation numbers in the report | 🎯 Final demo |

**Milestone A (Week 8):** Learn From Scratch + RAG with citations, working end-to-end. A good mid-semester demo.
**Milestone B (Week 14):** the full golden path working. Weeks 15–16 are **hardening and buffer**, not new features.

---

## 5. Effort estimate per phase (team-hours, rough)

| Phase | Hours | Notes |
|---|---|---|
| 1 Foundation (setup, auth, CI, bake-off) | 70 | Includes learning time and tool setup on Windows |
| 2 Academic structure + syllabus extraction | 55 | |
| 3 Documents, ingestion, RAG | 80 | The most technically dense phase |
| 4 Learn From Scratch + diagrams | 70 | |
| 5 Practice (quizzes, evaluation, modes) | 70 | |
| 6 Knowledge model | 30 | Small but must be exact (golden tests) |
| 7 PYQ extraction + analytics | 60 | Depends on real papers being available |
| 8 Exam intelligence generation + revision | 50 | |
| 9 Planner | 60 | Property-based tests are a big part |
| 10 Progress analytics + integration | 40 | |
| 11 Hardening, Docker, docs, evaluation report | 50 | |
| **Total** | **~635** | vs **~575 available**, so Tier 2/3 items are what flex |

---

## 6. Dependencies and the critical path

```mermaid
flowchart LR
    P1["1 Foundation<br/>auth · schema · CI"] --> P2["2 Academic<br/>topics · prerequisites"]
    P1 --> AI0["AI skeleton<br/>+ bake-off"]
    AI0 --> P3["3 Ingestion + RAG"]
    P2 --> P3
    P3 --> P4["4 Learn + diagrams"]
    P3 --> P5["5 Practice"]
    P2 --> P6["6 Knowledge model"]
    P5 --> P6
    P3 --> P7["7 PYQ extraction"]
    P6 --> P8["8 Exam intel + revision"]
    P7 --> P8
    P6 --> P9["9 Planner"]
    P8 --> P9
    P9 --> P10["10 Progress + integration"]
    P4 --> P10
    P10 --> P11["11 Hardening"]
```

**Critical path:** Foundation → Ingestion + RAG → Practice → Knowledge model → Planner → Progress. A slip in **Phase 3 (RAG)** delays the most, so it gets the most attention: Member 3 starts the ingestion pipeline during Phase 2, with no need to wait.

**External dependency:** **real past papers** are needed by Week 11 for PYQ extraction, analytics and the backtest. Collecting them starts in **Week 0**.

---

## 7. How the team works

### 7.1 Git and pull requests

| Rule | Detail |
|---|---|
| Branches | `main` is protected. Use `feature/<area>-<short-name>`, `fix/<area>-<short-name>`, `docs/<topic>` |
| Pull requests | Small (aim for < 400 changed lines), with a template (what, why, how tested, screenshots for UI, contract changes) |
| Review | ≥ 1 approval. **Contract or schema changes need the other side's reviewer** (architecture § 10 ownership table) |
| Merge | Squash merge with a descriptive title (`feat(planner): repair mode uses buffer first`) |
| CI (GitHub Actions) | Lint + type-check + unit tests (Node, React, Python) · integration tests with a Postgres+pgvector service container · contract files up to date · Python tests in **mock mode** (no model in CI) |
| CI cost note | GitHub Actions is free for public repos; private repos get a limited free monthly quota. Keep CI fast (cache dependencies, no model downloads) |

### 7.2 Weekly rhythm

| When | What |
|---|---|
| Monday (30 min) | Plan the week: pick issues from the board, agree on any contract changes |
| Daily (async, 2 lines in chat) | Done / next / blocked |
| **Friday: integration day** | Merge, run the golden path on `main`, fix integration breaks first, update `module-status.md` |
| End of each phase | 15-minute internal demo + short retrospective (what to change next phase) |

Tracking: a **GitHub Projects** board, with issues labelled by phase (`phase-3`), member area (`frontend`/`backend`/`ai`) and tier (`tier-1/2/3`).

### 7.3 Definition of Done (for every feature)

- [ ] Works through the UI in the vertical slice (database → API → UI)
- [ ] Tests written and passing (unit; integration for database or API behaviour; authorization test for new endpoints)
- [ ] Security checklist passed ([api-documentation.md § 10](api-documentation.md#10-security-checklist-for-every-endpoint))
- [ ] Contracts regenerated and committed if shapes changed
- [ ] Docs updated (the relevant module doc, `module-status.md`, `CLAUDE.md` if conventions changed)
- [ ] For AI features: measured on its evaluation set ([ai-architecture.md § 14](ai-architecture.md#14-evaluation-measuring-quality-instead-of-assuming-it)), results noted
- [ ] Reviewed and merged, with the golden path still working on `main`

### 7.4 Using Claude Code responsibly

Claude Code is a **development tool** in this project, never the tutor's inference provider (brief § 5).
- **No one merges code they can't explain.** The viva and the interviews afterwards depend on it.
- Use it per vertical slice, with the relevant design doc as context, not "generate the whole app".
- Every AI-assisted PR goes through the same review and tests as any other.
- Keep `CLAUDE.md` updated so every member's assistant follows the same conventions.

### 7.5 Avoiding blocked work and single points of failure
- Each member **reviews** the others' PRs regularly, so no area is understood by only one person.
- Pair on the two riskiest integrations: **SSE streaming across all three layers** (Week 6) and **evaluation → mastery → planner** (Weeks 10 and 14).
- Everything needed to run the project is in `setup-guide.md` and tested on a clean machine.

---

## 8. Cut list (pre-agreed, in order)

If a milestone slips by more than a week, cut from the top of this list **without re-debating** until back on track:

| Order | Cut | Effect on the brief |
|---|---|---|
| 1 | Mock paper in exam format | Stretch only |
| 2 | Teacher-material analysis (slides → emphasis) | The teacher profile still uses PYQ stats + student input |
| 3 | Reranker, query rewriting | RAG still works (vector + filters, hybrid if done) |
| 4 | Image uploads / phone photos | PDF scans still OCR'd |
| 5 | Drag-and-drop calendar | Blocks are edited via a form; pinning still works |
| 6 | Consistency insights (rule-based messages) | Charts still show the patterns |
| 7 | Hybrid retrieval | Vector + metadata filtering remains (RAG phases 1–2) |
| 8 | Hint and Socratic modes | Direct, from-scratch and exam-oriented modes remain |
| 9 | React Flow interactive concept maps | Mermaid renders concept maps statically |
| 10 | PYQ analyses beyond frequency/marks/recency | Priority engine still works |

**Never cut:** citations and grounding labels, the evidence-based mastery model, honesty labels on probable questions, rescheduling, coverage vs mastery separation, security basics, tests. These are what make the project *substantial and trustworthy* rather than an AI wrapper.

---

## 9. Decision log

These are collected from every design document.
**2026-12-05: all recommendations accepted.** Each **Recommendation** below is now the decision. Three items need **information** rather than a choice and are **still pending**: **D1** (GPU model), **D22** (semester dates and hours/week), **D23** (member roles). Until they are known, the plan uses the assumptions in § 1, and the bake-off measures the GPU anyway.

| # | Decision | Recommendation | Source |
|---|---|---|---|
| D1 | Laptop GPU model? | **Resolved:** NVIDIA RTX 3050 6 GB Laptop GPU (a Q4 4B model should fit fully in VRAM) | architecture Q1 |
| D2 | All data private per student (no shared class data)? | Yes, for the MVP | architecture Q2, schema Q1 |
| D3 | Image uploads (phone photos) for OCR? | Yes, but Tier 3 | architecture Q3 |
| D4 | Study materials in English only? | Yes (English embedding model) | architecture Q4 |
| D5 | Demo on a team laptop? | Yes | architecture Q5 |
| D6 | Drop LlamaIndex from the core RAG? | Yes (reasons in ai-architecture § 16) | ai-architecture D1 |
| D7 | PyMuPDF (AGPL): public repo / private / switch to pypdfium2? | Public open-source repo | ai-architecture D2 |
| D8 | Start with `qwen3:4b-instruct-2507`, challenge with `qwen3.5:4b`? | Yes, the bake-off decides | ai-architecture D3 |
| D9 | Mastery thresholds 0.40 / 0.70 / 0.85? | Yes | knowledge Q1 |
| D10 | Allow manual "mark as studied" (coverage only)? | Yes | knowledge Q2 |
| D11 | "How sure are you?" prompts | Only on descriptive answers and mock exams | knowledge Q3 |
| D12 | Default planner load factor | 0.75 | planner Q1 |
| D13 | Weekly Monday rebuild of the plan | Yes (pinned blocks kept) | planner Q2 |
| D14 | Mastery changes suggest (not force) replanning | Yes | planner Q3 |
| D15 | Each member collects 5+ real PYQs for 2–3 subjects by Week 3 | Yes, essential | exam-intel Q1 |
| D16 | Avoid real teacher names in the demo | Yes | exam-intel Q2 |
| D17 | Mock paper: Phase 8 or stretch? | Stretch (Tier 3) | exam-intel Q3 |
| D18 | Default revision focus | Balanced | exam-intel Q4 |
| D19 | Accept `EMAIL_TAKEN` on register | Yes, rate-limited | api Q1 |
| D20 | Max one tutor stream per student | Yes | api Q2 |
| D21 | MSW for frontend mocks | Yes | api Q3 |
| D22 | Semester dates and realistic hours/week per member | (information needed) | this doc § 1 |
| D23 | Which member takes which role (frontend / backend / AI) | (information needed) | brief § 9 |

---

## 10. Risk register

| Risk | Likelihood | Impact | Mitigation | Early warning sign |
|---|---|---|---|---|
| Local LLM too slow on the laptops | Medium | High | Bake-off in Week 0–2; smaller fallback model; streaming; run Ollama on the strongest laptop and share it on the LAN | Bake-off below 8 tokens/s |
| 12 GB RAM exhausted during development | Medium | Medium | Mock mode for 2 of 3 members; reranker off; `num_ctx` 8k; WSL memory cap | Swapping / Ollama crashes |
| LLM JSON or quality not good enough | Medium | High | Schema-constrained output + validation + retry; small focused prompts; evaluation sets | Validity < 95% in the bake-off |
| Not enough real PYQs | Medium | High | Start collecting in Week 0 (D15); ask seniors and the department | < 3 papers per subject by Week 9 |
| OCR quality poor on scans | Medium | Medium | Review screen + marks-sum check; typed-entry fallback | Many review corrections |
| Scope creep / falling behind | High | High | Tiers, cut list (§ 8), milestones with honest checks | Milestone A slips past Week 9 |
| Integration breaks between layers | Medium | Medium | Generated contracts, contract tests, MSW, integration Fridays | Friday golden-path fails twice in a row |
| Prisma drift with hand-written SQL | Medium | Medium | Test in Phase 1; read every migration; document the pattern | Prisma proposes dropping custom indexes |
| Windows environment problems (Docker/WSL, Tesseract, Python versions) | High | Medium | `setup-guide.md` tested on a clean machine; pinned versions | A member can't run the stack in Week 1 |
| A member unavailable for weeks | Low–Med | High | Cross-reviewing, docs, small PRs, no knowledge silos | PRs from one member stop |
| Copyright of uploaded textbooks | Low | Medium | Private per student, never shared; demo uses own notes or openly licensed material | — |

---

## 11. Artifacts produced along the way

| Artifact | When | Owner |
|---|---|---|
| `CLAUDE.md`, `setup-guide.md`, `module-status.md` | Week 1 | All |
| `model-evaluation.md` (bake-off) | Week 2 | Member 3 |
| Retrieval evaluation results | Week 6 | Member 3 |
| Golden test for the knowledge model | Week 9 | Member 2 |
| Answer-evaluation agreement results | Week 10 | Member 3 |
| Priority backtest results | Week 12 | Member 3 |
| Final evaluation section in the report | Week 15 | All |
| Demo seed data + demo script | Week 15 | Member 2 + all |

---

## 12. What happens next

1. The team reviews all design docs and answers the decisions in § 9.
2. I write the remaining short docs (`CLAUDE.md`, `setup-guide.md`, `module-status.md`, and the module docs for Learn and Practice), updated with your decisions.
3. **Phase 1 implementation plan** (repo structure, exact first migration, auth slice), presented for approval before any code, as the brief requires.
