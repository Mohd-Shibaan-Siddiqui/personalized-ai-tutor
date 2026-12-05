# System Architecture

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). Nothing described here is implemented yet.
> **Applies to:** the whole team (frontend, backend, AI/ML).
> **Related documents:** [database-schema.md](database-schema.md) · `ai-architecture.md` (next) · `api-documentation.md` (next) · `development-roadmap.md` (next)

---

## 1. What this document covers

This document describes **how the system is split into parts, what each part is responsible for, and how the parts talk to each other.** It records the main architectural decisions and the reasons for them, so a team member can tell what belongs where without asking.

It does **not** cover the internals of the AI pipelines, the mastery formula or the scheduling algorithm. Those get their own documents. It only defines where they live and how they are called.

---

## 2. The system at a glance

```mermaid
flowchart TB
    subgraph Browser["Student's browser"]
        WEB["React SPA<br/>TypeScript · Tailwind · React Router<br/>Recharts · Mermaid · React Flow"]
    end

    subgraph NodeAPI["Node.js API (Express + Prisma): the ONLY public entry point"]
        MODS["Feature modules<br/>auth · profile · academics · documents · tutor<br/>assessments · knowledge · exam-intel · planner · analytics"]
        BUS["In-process event bus"]
        FIN["Job finalizer (interval timer)"]
    end

    subgraph PyAI["Python AI service (FastAPI): internal only"]
        HTTP["HTTP endpoints<br/>RAG answer · lesson · diagram · quiz<br/>evaluate · classify · analytics"]
        WORKER["Background worker<br/>ingestion · extraction · long evaluations"]
        EMB["Embedding model<br/>bge-small-en-v1.5 (in-process)"]
    end

    DB[("PostgreSQL 16 + pgvector<br/>one database")]
    FS[["File storage<br/>local disk now, S3-compatible later"]]
    OLL["Ollama (native on host)<br/>Qwen3-4B, quantized"]

    WEB -- "HTTPS · JSON · SSE streams" --> MODS
    MODS -- "Prisma (full access)" --> DB
    MODS -- "HTTP + internal token" --> HTTP
    MODS -- "writes uploads" --> FS
    WORKER -- "restricted SQL role" --> DB
    HTTP -- "restricted SQL role" --> DB
    WORKER -- "reads uploads (read-only)" --> FS
    HTTP --> OLL
    WORKER --> OLL
    HTTP --> EMB
    WORKER --> EMB
```

There are **three running applications** (React, Node, Python), plus **PostgreSQL**, **Ollama** and a **file storage folder**. The four product modules (Learn, Practice, Exam Intelligence, Planner) are **features spread across these applications**, not separate applications.

---

## 3. Components and responsibilities

| Component | Owns / is responsible for | Must NOT do |
|---|---|---|
| **React frontend** | All UI; client-side routing; rendering Markdown, Mermaid and React Flow diagrams safely; charts; streaming chat display; showing uncertainty and citations to the student | Call the Python service directly; store tokens in `localStorage`; render raw HTML from the AI |
| **Node.js API** | Authentication and authorization; **all business data** (profiles, subjects, topics, assessments, mastery, schedules, analytics); **the student knowledge model**; the **scheduling algorithm**; deterministic grading (MCQ, true/false, numerical); deciding *what* to ask the AI and *what to do* with its answer; persisting AI outputs | Run ML models; parse PDFs; build RAG prompts |
| **Python AI service** | Document text extraction, OCR, chunking and embedding; vector/hybrid retrieval; reranking; every LLM call (lessons, answers, diagrams, quizzes, rubric evaluation, past-paper (PYQ) classification); statistical analysis of past papers (frequency, clustering, the priority engine) | Authenticate students; decide who a user is; read or write business tables (mastery, schedules, etc.); be reachable from the internet |
| **PostgreSQL + pgvector** | All persistent data, including vector embeddings of document chunks | Store uploaded file bytes |
| **File storage** | Original uploaded files (PDF, PPTX, images) | Be served directly by path to the browser |
| **Ollama** | Running the local LLM | Run more than one model at a time on this hardware |

---

## 4. Key architectural decisions

Each decision gives the **choice**, the **reason**, and its **consequence** for the team. To change one, open a PR against this document first.

### AD-1: A modular monolith plus one AI service, not microservices
- **Decision:** Node is one deployable app organized into feature modules. Python is one separate service. There are no further service splits.
- **Why:** The stack is mandated: AI work needs Python and the main backend is Node. Splitting further would add network calls, deployments and failure modes without solving any real problem (Rule 7).
- **Consequence:** Modules inside Node talk through plain TypeScript service calls, not HTTP. Module boundaries are enforced by folder structure and code review.

### AD-2: Node is the single public entry point and the system of record
- **Decision:** The browser only talks to Node. Python listens on `127.0.0.1` (or an internal Docker network) and requires an `X-Internal-Token` header.
- **Why:** Authentication, authorization and rate limiting exist in one place only. Python never has to decide who the user is: it **trusts the `userId` that Node sends** and does nothing else with identity.
- **Consequence:** Every AI feature has two hops (React → Node → Python). Node proxies streaming responses.

### AD-3: One database, and Prisma owns every migration
- **Decision:** One PostgreSQL database holds both relational data and embeddings. **All schema changes, including the pgvector column and indexes, go through Prisma migrations** in `apps/api/prisma/migrations`. Python never runs DDL.
- **Why:** Two migration systems (Prisma plus Alembic, say) on one database will eventually conflict. Prisma cannot model the `vector` type natively, but it can declare it as `Unsupported("vector(384)")` and carry hand-written SQL inside migration files.
- **Consequence:** The AI/ML member asks for changes to chunk or job tables through a PR to the Prisma schema, reviewed by the backend member.

### AD-4: The AI service is stateless compute, with one deliberate exception
- **Decision:** Python receives everything it needs in the request (topics, question lists, a student-context summary) and returns results. Node stores them. **The exception is document chunks**: Python writes and searches `document_chunks` directly, because shipping thousands of embedding vectors through Node would be wasteful. Python also updates the job queue and document processing status.
- **Why:** This keeps the three concerns from the brief apart:
  - **RAG** (Python) answers *"what information should the AI use?"*
  - **The student knowledge model** (Node) answers *"what does this student understand?"*
  - **The teaching engine** (Python prompts, steered by context from Node) answers *"how should it be explained?"*
- **Consequence:** Python connects to Postgres with a **restricted role** (`tutor_ai`) that can only touch `document_chunks`, `processing_jobs` and a few status columns of `documents`. It physically cannot read mastery data or another table. See [database-schema.md § 7](database-schema.md#7-database-roles-and-permissions).

### AD-5: Slow AI work runs as jobs in a Postgres table, not in Redis or Celery
- **Decision:** Any AI work that may take longer than about 30 seconds runs as a **job**: document ingestion, syllabus extraction, PYQ extraction, and evaluating a multi-question attempt. Node inserts a row into `processing_jobs`. The Python worker claims rows with `SELECT … FOR UPDATE SKIP LOCKED`, does the work, and writes the status and result back.
- **Why:** A 4B model on a laptop is slow, and an HTTP request should not hang for minutes. Postgres can act as a reliable queue at our scale, and a queue server would add infrastructure for no gain (Rule 7).
- **Consequence:** The frontend polls `GET /jobs/{id}` (through Node) to show progress. Jobs whose results Node must turn into business data (such as attempt evaluation) are picked up by the **job finalizer** in Node: an interval timer that processes `SUCCEEDED` jobs where `finalized_at IS NULL`.

### AD-6: The student confirms AI-extracted structure before it is saved
- **Decision:** A topic hierarchy extracted from a syllabus, or questions extracted from a PYQ paper, are saved as a **draft** (in the job result). The student reviews and edits the draft in the UI, and Node writes the confirmed version to `topics` / `exam_questions`.
- **Why:** OCR errors, merged questions and wrong topic labels are common. If uncorrected, they would contaminate every frequency statistic and the whole knowledge model. A one-minute review is far cheaper than wrong analytics. It also makes the "AI outputs are verifiable" rule (Rule 10) concrete.
- **Consequence:** Extraction is a two-step flow in the UI. Analytics only ever run on **confirmed** data.

### AD-7: Streaming responses use Server-Sent Events (SSE)
- **Decision:** Tutor and doubt answers stream token by token, using SSE from Python to Node and from Node to the browser. The final SSE event carries metadata (citations, grounding type, diagram JSON). Node collects the full text and stores the message once the stream ends.
- **Why:** At a few to a few tens of tokens per second, a 300-word answer can take 20–60 seconds. Streaming makes this tolerable. SSE is plain HTTP and needs no WebSocket server.
- **Consequence:** The frontend uses `fetch` with a stream reader, because `EventSource` cannot send POST bodies or auth headers.

### AD-8: One LLM loaded at a time, with inference serialized
- **Decision:** Ollama runs with `OLLAMA_MAX_LOADED_MODELS=1` and `OLLAMA_NUM_PARALLEL=1`. The Python service puts a **concurrency limit of 1** (an asyncio semaphore) around LLM calls. Interactive requests take priority over background jobs.
- **Why:** The development laptop has 12 GB of RAM (see § 9). Two parallel generations would each run slower and risk running out of memory.
- **Consequence:** The worker checks whether an interactive request is waiting before it starts an LLM step. The UI shows a "waiting for the tutor…" state when a request is queued.

### AD-9: Embeddings run inside the Python process, not in Ollama
- **Decision:** `bge-small-en-v1.5` (384 dimensions, about 130 MB) is loaded once with `sentence-transformers` and runs on CPU.
- **Why:** It is small and fast enough on CPU, and it does not compete with the LLM for GPU memory.
- **Consequence:** Chunks must fit the model's 512-token input limit, which affects chunk size. The details go in `ai-architecture.md`.

### AD-10: Diagrams are validated JSON, compiled into Mermaid by code
- **Decision:** The LLM does **not** write Mermaid text directly. It outputs a **diagram JSON** (nodes, edges, labels, diagram type) that a Pydantic schema validates: unique IDs, edges point to existing nodes, labels within length limits, no HTML or script content. Deterministic Python code then compiles the JSON into Mermaid. The same JSON feeds React Flow for interactive concept maps.
- **Why:** Small models often produce Mermaid that is syntactically broken or unsafe. Validating a JSON structure is reliable, and if it fails we can retry with the exact error message. One format serves both renderers.
- **Consequence:** Technical correctness of a diagram (is this the right relationship?) cannot be fully automated. Diagrams are checked against the topic list and retrieved context, and students can **flag** a wrong diagram.

### AD-11: Modules integrate through the shared knowledge model, with critical updates inside the same transaction
- **Decision:** When something affects what a student knows, the mastery update happens **in the same database transaction** as the evidence. For example, saving evaluated answers and updating `student_topic_mastery` commit together. **Side effects** (marking the plan for replanning, logging activity, refreshing recommendations) are published on an **in-process event bus** after the commit.
- **Why:** Mastery must never be out of sync with the evidence behind it. Side effects can be retried or recomputed, so losing one in a crash is acceptable at MVP scale. This needs no message broker.
- **Consequence:** Events are typed (for example `AssessmentEvaluated`, `MasteryChanged`, `BlockMissed`, `TaskCompleted`). Handlers must be **idempotent**, meaning safe to run twice.

### AD-12: Reconcile lazily instead of relying on cron jobs
- **Decision:** Missed study blocks are detected **when the student next opens the planner or dashboard**. Any `PLANNED` block that has already ended is marked `MISSED` or `PARTIAL`, and rescheduling runs. Daily progress snapshots for missing days are filled in the same way.
- **Why:** The demo runs on laptops that sleep and restart, so a cron job at 23:59 may simply never run. Lazy reconciliation always gives the right answer whenever someone looks.
- **Consequence:** Reconciliation must be fast and idempotent. An optional in-process timer can run the same code periodically.

### AD-13: Shared API contracts, plus a mock AI mode for parallel work
- **Decision:** API contracts live in `packages/contracts/` as OpenAPI files. The Node API spec is generated from its Zod schemas and the AI spec from FastAPI's Pydantic models. TypeScript types for the frontend and for Node's AI client are generated from these files. The AI service also has a **`AI_MODE=mock`** setting that returns fixed, realistic responses without loading any model.
- **Why:** Three people work in parallel. The frontend and backend members should not need Ollama running, or a powerful laptop, to build their features. Contract changes show up as diffs in pull requests.
- **Consequence:** Any change to an endpoint's shape goes through a contracts PR reviewed by the member on the other side of the interface.

### AD-14: Mastery, priority and scheduling are deterministic, versioned formulas
- **Decision:** Mastery estimation, topic priority and scheduling are **plain, rule-based code with configurable weights**. Each stored result records the `formula_version` / `algorithm_version` and the inputs it used.
- **Why:** Rule 10 requires transparency, we have no training data yet, and every number must be explainable to the student ("this topic is high priority because it appeared in 4 of 5 papers").
- **Consequence:** These formulas can be unit-tested with fixed inputs, and later replaced (for example by knowledge tracing) without touching other modules.

---

## 5. Modules and the shared core

```mermaid
flowchart LR
    subgraph Core["Shared core (used by all four modules)"]
        AUTH["Auth & profiles"]
        ACAD["Academic structure<br/>subjects · units · topics · prerequisites"]
        DOCS["Document infrastructure<br/>uploads · chunks · RAG"]
        SKM["Student knowledge model<br/>mastery · history · misconceptions"]
        AIC["AI service client"]
    end

    M1["Module 1<br/>Learn From Scratch"]
    M2["Module 2<br/>Study & Practice"]
    M3["Module 3<br/>Exam Intelligence"]
    M4["Module 4<br/>Study Planner"]

    M1 <--> Core
    M2 <--> Core
    M3 <--> Core
    M4 <--> Core
```

| Product module | Node modules | Python capabilities | Main tables |
|---|---|---|---|
| **1. Learn From Scratch** | `tutor`, `academics`, `knowledge` | Lesson-step generation, diagram JSON, understanding checks, RAG | `conversations`, `messages`, `topics`, `student_topic_mastery` |
| **2. Study & Practice** | `tutor`, `assessments`, `knowledge` | RAG answers with citations, tutoring modes, quiz generation, rubric evaluation, misconception tagging | `questions`, `assessments`, `assessment_attempts`, `student_answers`, `misconceptions` |
| **3. Exam Intelligence** | `exam-intel`, `assessments`, `knowledge` | PYQ extraction and classification, question clustering, priority engine, probable-question generation, marks-based answers, revision notes | `exam_papers`, `exam_questions`, `teacher_*`, `topic_priority_scores`, `generated_materials` |
| **4. Study Planner** | `planner`, `analytics`, `knowledge` | None in the MVP (scheduling is deterministic code in Node) | `study_tasks`, `study_schedules`, `schedule_blocks`, `study_sessions`, `revision_history`, `progress_snapshots` |

**Why is the scheduler in Node and not in Python?** It is not machine learning. It is a deterministic algorithm over business data (tasks, availability, mastery, exam dates), all of which Node owns. Putting it in Python would mean sending all that data across on every reschedule.

**Why is the PYQ priority engine in Python?** The brief asks for Python statistical analysis, and it sits next to the clustering code that uses embeddings. It is a **pure function**: Node sends confirmed questions, topics, teacher signals and weights, and receives scores with their evidence, which Node then stores.

---

## 6. Key request flows

### 6.1 Uploading and processing a document

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant W as React
    participant N as Node API
    participant FS as File storage
    participant DB as PostgreSQL
    participant P as Python worker

    S->>W: Choose PDF, subject, document type
    W->>N: POST /api/v1/documents (multipart)
    N->>N: Authenticate · check size, extension, magic bytes · compute SHA-256
    N->>FS: Save as storage/{userId}/{uuid}.pdf
    N->>DB: INSERT documents (QUEUED) + processing_jobs (DOCUMENT_INGEST)
    N-->>W: 202 Accepted {documentId, jobId}
    P->>DB: Claim next PENDING job (FOR UPDATE SKIP LOCKED)
    P->>FS: Read file (read-only mount)
    P->>P: Extract text per page (PyMuPDF, OCR fallback for scans)<br/>clean → chunk → embed
    P->>DB: INSERT document_chunks (userId, subjectId, page, embedding)
    P->>DB: documents.status = READY · job = SUCCEEDED
    loop every 3 s while processing
        W->>N: GET /api/v1/documents/{id}
        N-->>W: {status, progress}
    end
```

### 6.2 Asking a doubt (RAG with streaming)

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant W as React
    participant N as Node API
    participant P as Python AI
    participant DB as PostgreSQL
    participant O as Ollama

    S->>W: "Why is BCNF stricter than 3NF?"
    W->>N: POST /api/v1/conversations/{id}/messages (SSE)
    N->>DB: Check the conversation belongs to this user<br/>load recent messages + topic mastery summary
    N->>P: POST /v1/rag/answer {userId, subjectId, question,<br/>history, mode, studentContext} (stream)
    P->>DB: Vector search WHERE user_id = :userId AND subject_id = :subjectId
    P->>P: (Phase 4) rerank · build context with untrusted-content markers
    P->>O: Generate (stream)
    O-->>P: tokens
    P-->>N: SSE token events … final {citations, grounding}
    N-->>W: Relay SSE
    N->>DB: Save user and assistant messages (with citations)
```

`grounding` is one of `DOCUMENT`, `GENERAL` or `MIXED`. The UI labels answers that are not supported by the student's own documents, as the brief requires.

### 6.3 Quiz submission: mastery update, then the planner reacts

```mermaid
sequenceDiagram
    autonumber
    participant W as React
    participant N as Node API
    participant DB as PostgreSQL
    participant P as Python worker

    W->>N: POST /api/v1/attempts/{id}/submit {answers}
    N->>N: Grade MCQ / true-false / numerical deterministically
    alt attempt has descriptive answers
        N->>DB: attempt = EVALUATING · insert ANSWER_EVALUATION job
        N-->>W: 202 {objectiveResults, evaluating: true}
        P->>DB: Claim job → rubric evaluation via LLM → result
        N->>DB: Job finalizer picks up SUCCEEDED job
    end
    rect rgb(235, 245, 255)
        note over N,DB: One transaction
        N->>DB: Save scores and feedback for each answer
        N->>DB: Update student_topic_mastery + append mastery_history
        N->>DB: Upsert misconceptions
    end
    N->>N: Emit MasteryChanged (after commit)
    N->>N: planner → flag "replan suggested" · analytics → log activity
```

### 6.4 A missed session leads to rescheduling (lazy reconciliation)

```mermaid
sequenceDiagram
    autonumber
    participant W as React
    participant N as Node planner
    participant DB as PostgreSQL

    W->>N: GET /api/v1/planner/today
    N->>DB: Find PLANNED blocks with ends_at < now()
    N->>DB: Mark MISSED (or PARTIAL if a logged study session overlaps)
    N->>N: Update the task's remaining minutes · recompute priorities
    N->>N: Re-run the scheduler from now to the horizon<br/>keeping pinned blocks and the daily load cap
    N->>DB: New study_schedules version (old one → SUPERSEDED)
    N-->>W: Updated plan + "what changed and why" summary
```

---

## 7. Cross-module integration: the "Normalization" example

This walks through the integration scenario from the brief, showing which component does what:

1. The student takes a 10-question quiz on Normalization and scores 3/10. Two of the wrong answers confuse partial and transitive dependency.
2. **Practice (Node `assessments`)** grades the attempt. **Python** tags the misconception "confuses partial dependency with transitive dependency".
3. **Knowledge model (Node `knowledge`)**, in the same transaction: mastery for *Normalization → 2NF* and *3NF* drops, a `mastery_history` row records why, and the misconception's `occurrence_count` goes up.
4. `MasteryChanged` is emitted, and the following react:
   - **Learn (Node `tutor`)**: the topic's recommended next action becomes *"Relearn 2NF/3NF"*. The prerequisite *Functional Dependencies* is also checked, and if its mastery is low, relearning that is recommended first.
   - **Practice**: a targeted practice set on partial and transitive dependencies is suggested. It is generated only when the student opens it, which saves LLM time.
   - **Exam Intelligence**: no recomputation is needed, since `topic_priority_scores` already shows Normalization appeared in 4 of 5 papers.
   - **Planner**: the plan is flagged *replan suggested*. At the next reconciliation the scheduler, whose task priority combines *exam importance × (1 − mastery) × exam proximity*, gives Normalization more time before the DBMS exam.
5. **Analytics** later shows the change in the student's mastery after the extra sessions. That measured change is the "visual validation" the brief asks for.

---

## 8. Security architecture

| Concern | Approach |
|---|---|
| Passwords | bcrypt (cost 12). Passwords are never logged. |
| Sessions | Short-lived **access JWT** (15 min) kept in memory on the client. **Refresh token** in an `httpOnly`, `Secure`, `SameSite=Strict` cookie, **rotated** on each use, stored only as a hash in `refresh_tokens` so it can be revoked. |
| Authorization | Every user-owned row carries `user_id`, and every repository query filters by it. Another user's resource returns **404, not 403**, so its existence isn't revealed. Automated tests try cross-user access on every endpoint. |
| Data isolation in RAG | Python's vector queries **always** include a `user_id` filter taken from Node's request. The restricted `tutor_ai` database role cannot read other tables. |
| Service-to-service | Python binds to localhost or an internal network, requires a shared `X-Internal-Token`, and has no CORS. |
| Uploads | Size limit (initially 25 MB), extension and MIME allowlist, **magic-byte check**, random storage names, a page-count limit, and parsing timeouts. Files are never served from a path the user controls. |
| Prompt injection | Retrieved chunks are wrapped in clearly marked *untrusted data* sections, and the system prompt tells the model to treat them as reference text only. The LLM has **no tools and no side effects**, so the worst outcome of an injection is a bad answer, never an action. LLM output is **never executed**. |
| Safe rendering | React escapes text by default. Markdown is rendered **without raw HTML**. Mermaid runs with `securityLevel: 'strict'` on code-compiled input, and its SVG output is sanitized with DOMPurify. No other `dangerouslySetInnerHTML`. |
| Input validation | Zod on every Node endpoint, Pydantic on every Python endpoint. |
| Rate limiting | `express-rate-limit` (in-memory store, single instance) on login, signup and refresh, plus a per-user limit on AI endpoints to protect the single model. |
| Secrets | `.env` files are git-ignored and an `.env.example` is committed. Separate DB credentials for the app, AI and migration roles. |
| HTTP hardening | `helmet`, CORS restricted to the frontend origin, a request-size limit on JSON bodies. |
| Privacy | No camera, emotion or keystroke tracking. The activity log records **learning events only**. Deleting an account removes the user's rows (`ON DELETE CASCADE`) and their stored files. |

---

## 9. Runtime topology and hardware budget

### 9.1 Development topology (each member's laptop)

| Process | How it runs | Who needs it |
|---|---|---|
| PostgreSQL 16 + pgvector | Docker (`pgvector/pgvector:pg16` image) | Everyone |
| Node API | `npm run dev` (native) | Everyone |
| React (Vite) | `npm run dev` (native) | Everyone |
| Python AI service | `uvicorn` in a virtualenv (native) | Member 3 always. Others use `AI_MODE=mock` or point at Member 3's machine on the LAN |
| Ollama | Native Windows install (best GPU access) | Member 3, plus whoever is testing AI features |

Ollama runs natively rather than in Docker, because Docker on Windows complicates GPU passthrough.

### 9.2 Memory budget on the 12 GB laptop (estimates, to be measured in Phase 1)

| Process | Approximate RAM |
|---|---|
| Windows 11 + background services | 3–4 GB |
| Browser (app + docs) | 1–1.5 GB |
| VS Code + terminal tools | 1–1.5 GB |
| Docker/WSL2 VM running PostgreSQL (cap it in `.wslconfig`) | 0.5–1 GB |
| Node API + Vite dev server | 0.4–0.7 GB |
| Python service (PyTorch + bge-small) | 0.8–1.2 GB |
| Ollama + 4B model (2.5–3.4 GB of weights depending on the model) + KV cache at 8k context, see [ai-architecture.md § 2.5](ai-architecture.md#25-memory-where-the-numbers-come-from) | about 3–4 GB |
| **Total** | **about 10–13 GB** |

**What this means:**
- This is **tight but workable** if other heavy apps are closed. Set `num_ctx` to around 8192, not the model's maximum; context length costs memory.
- **The reranker (`bge-reranker-base`, about 1.1 GB) is loaded on demand only.** If memory becomes a problem it is turned off by a config flag, and retrieval falls back to hybrid search without reranking.
- **The GPU matters a lot.** A Lenovo LOQ usually has an RTX 2050/3050/4050 with 4–6 GB of VRAM. With 6 GB, a Q4 4B model fits entirely in VRAM: much faster, and it frees system RAM. With 4 GB it is partly offloaded. On CPU only, expect noticeably slower generation. **This must be measured in Phase 1.** The fallback is a smaller model (for example, a 1.7B variant). Because of AD-13, switching models is only a config change.
- **Free cloud hosting cannot run a 4B LLM.** The realistic final demo runs on a team laptop. Deployment options are discussed in Phase 11.

---

## 10. Folder structure

A single Git repository (monorepo) using **npm workspaces** for the two JavaScript apps. No Nx or Turborepo.

```
ai-tutor/
├── CLAUDE.md                         # Essential instructions for AI-assisted development
├── README.md
├── docker-compose.yml                # Dev: PostgreSQL + pgvector (full stack in Phase 11)
├── .env.example
├── package.json                      # npm workspaces: apps/web, apps/api, packages/contracts
├── docs/                             # This documentation set
├── infra/
│   └── db/init/                      # Creates DB roles (app, ai, migrator) at container start
├── packages/
│   └── contracts/                    # API contracts shared by all members
│       ├── api.openapi.yaml          #   React ↔ Node (generated from Zod)
│       ├── ai.openapi.json           #   Node ↔ Python (exported from FastAPI)
│       └── src/generated/            #   Generated TypeScript types
├── apps/
│   ├── web/                          # ── MEMBER 1: React + Vite + TS + Tailwind
│   │   └── src/
│   │       ├── app/                  #   Router, providers, layout, auth guard
│   │       ├── features/             #   One folder per feature (pages + components + hooks)
│   │       │   ├── auth/  onboarding/  academics/  documents/
│   │       │   ├── tutor/  practice/  exam-intel/  planner/  analytics/
│   │       ├── components/           #   Shared UI (buttons, cards, charts, layout)
│   │       │   └── diagrams/         #   MermaidView, ConceptMap (React Flow)
│   │       ├── lib/                  #   API client, SSE stream reader, formatting
│   │       └── test/
│   └── api/                          # ── MEMBER 2: Express + Prisma + TS
│       ├── prisma/
│       │   ├── schema.prisma
│       │   ├── migrations/           #   The ONLY place schema changes happen
│       │   └── seed.ts               #   Demo student, subjects, PYQs
│       └── src/
│           ├── modules/              #   One folder per domain module, each containing:
│           │   ├── auth/             #     *.routes.ts · *.controller.ts · *.service.ts
│           │   ├── profile/          #     *.repository.ts · *.schemas.ts (Zod) · *.test.ts
│           │   ├── academics/
│           │   ├── documents/
│           │   ├── tutor/
│           │   ├── assessments/
│           │   ├── knowledge/        #   Student knowledge model (mastery formula lives here)
│           │   ├── exam-intel/
│           │   ├── planner/          #   Scheduling algorithm lives here
│           │   └── analytics/
│           ├── integrations/ai/      #   Typed client for the Python service (+ SSE proxy)
│           ├── events/               #   In-process typed event bus + handler registry
│           ├── jobs/                 #   Job finalizer, optional periodic reconciliation
│           ├── storage/              #   File storage interface (local disk implementation)
│           ├── middleware/           #   auth, validate, error handler, rate limits
│           ├── config/               #   Env parsing (validated with Zod at startup)
│           ├── app.ts
│           └── server.ts
├── services/
│   └── ai/                           # ── MEMBER 3: FastAPI + Python
│       ├── pyproject.toml
│       ├── app/
│       │   ├── main.py
│       │   ├── api/                  #   Routers: rag, tutor, diagrams, quiz, evaluation, pyq, analytics
│       │   ├── core/                 #   Settings, internal-token auth, logging, inference semaphore
│       │   ├── schemas/              #   Pydantic models (= the Node↔Python contract)
│       │   ├── llm/                  #   LLM provider interface, Ollama + mock providers
│       │   │   └── prompts/          #   Versioned prompt templates
│       │   ├── embeddings/
│       │   ├── ingestion/            #   Extract (PDF/PPTX/OCR) → clean → chunk
│       │   ├── retrieval/            #   Vector, keyword, hybrid, rerank, query rewrite
│       │   ├── generation/           #   Lessons, quizzes, evaluation, exam answers, revision notes
│       │   ├── diagrams/             #   Diagram JSON schema, validation, Mermaid compiler
│       │   ├── analytics/            #   PYQ frequency, clustering, priority engine
│       │   ├── worker/               #   Job polling loop and job handlers
│       │   └── db/                   #   SQL access (restricted role)
│       ├── tests/
│       └── eval/                     #   Small datasets to measure RAG/quiz/evaluation quality
└── storage/                          # Uploaded files (git-ignored)
```

### File ownership (to avoid merge conflicts)

| Path | Owner | Changes need review from |
|---|---|---|
| `apps/web/**` | Member 1 | n/a |
| `apps/api/**` | Member 2 | n/a |
| `services/ai/**` | Member 3 | n/a |
| `packages/contracts/**` | Whoever owns the endpoint | The member on the other side of the interface |
| `apps/api/prisma/schema.prisma` | Member 2 | Member 3 for `documents`, `document_chunks`, `processing_jobs` |
| `docs/**`, `CLAUDE.md` | Everyone | One other member |

Branching: `main` is protected. Each feature uses a `feature/<area>-<short-name>` branch and a PR with at least one reviewer. The details go in `development-roadmap.md`.

---

## 11. Observability (kept simple)

- **Structured logs:** `pino` in Node, standard `logging` with JSON output in Python.
- **Request ID:** Node creates an `X-Request-Id` (or accepts one) and forwards it to Python, so one request can be followed across both logs.
- **AI call logs (Python):** model, prompt version, latency, token counts and success or failure. **Logs exclude prompt and document text by default**, because uploaded material is private.
- **Health endpoints:** `GET /health` on Node and Python. Python's reports whether the model and database are reachable.

---

## 12. Deliberately excluded

| Not used | Reason |
|---|---|
| Redis / Celery / Kafka | The Postgres job table and in-process events cover our scale (AD-5, AD-11) |
| Microservices beyond Node + Python | No independent scaling or team boundary that would justify them (AD-1) |
| Kubernetes | A single host. Docker Compose is enough for Phase 11 |
| ChromaDB / MongoDB | Excluded by the brief. pgvector covers vector search |
| WebSockets | SSE covers one-way streaming (AD-7) |
| Paid LLM APIs | Excluded by the brief. Ollama runs locally |
| Postgres row-level security | Adds complexity with Prisma. Isolation is enforced in the repository layer and by the restricted AI role, and verified by tests. Can be added later as hardening |

---

## 13. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **GPU model:** which GPU does the laptop have? This decides whether Qwen3-4B is fast enough or whether we start with a smaller model.
2. **Data scope:** this design assumes **all data is private to each student**. Classmates cannot share a subject, syllabus or PYQ bank. Sharing would need "class/group" ownership and could come later. Is that acceptable for the MVP?
3. **Phone photos of question papers:** should image uploads (JPG/PNG) be accepted for OCR in Phase 7? Recommended: yes, since many students only have photos of old papers.
4. **Language:** `bge-small-en-v1.5` is **English-only**. The design assumes **study materials are in English**, and the "preferred explanation language" only affects the language of generated text. If materials in other languages (for example Hindi) are needed, the embedding model must change (for example to a multilingual BGE model), which affects the vector size and memory.
5. **Demo hosting:** this assumes the final demo runs on a team laptop. Is there a college server or lab GPU we might use?
