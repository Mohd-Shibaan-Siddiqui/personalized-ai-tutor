# Database Schema

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). No migrations exist yet.
> **Database:** PostgreSQL 16 + pgvector · **ORM:** Prisma (owns all migrations, see [architecture.md AD-3](architecture.md#ad-3-one-database-and-prisma-owns-every-migration))
> **Related:** [architecture.md](architecture.md) · `student-knowledge-model.md` (planned, defines the mastery formula) · `modules/04-study-planner.md` (planned, defines the scheduler)

---

## 1. How to read this document

- **§ 2** lists the conventions every table follows. Read it first, because the table definitions assume it.
- **§ 3** gives a map of all tables grouped by domain, with the phase in which each is created.
- **§ 4** has relationship diagrams (ER diagrams) per domain.
- **§ 5** defines every table: columns, types, constraints and the reason for anything unusual.
- **§ 6** explains where each part of the *student knowledge model* lives, so nothing is stored twice.
- **§ 7** covers database roles and permissions (data isolation).
- **§ 8** covers indexes and the vector search strategy.
- **§ 9** notes Prisma limitations and how migrations handle them.
- **§ 10** lists open questions.

Column types are written in **PostgreSQL** terms. The Prisma schema is written from this document in Phase 1. Table and column names use `snake_case` in the database and are mapped to `PascalCase`/`camelCase` in Prisma with `@@map` and `@map`.

---

## 2. Conventions

| Topic | Rule | Why |
|---|---|---|
| **Primary keys** | `id uuid DEFAULT gen_random_uuid()`. The exception is `student_activity`, which uses `bigint GENERATED ALWAYS AS IDENTITY` (high-volume, append-only). | UUIDs appear in URLs and can't be guessed or enumerated (`/documents/1`, `/documents/2` …). `gen_random_uuid()` is built into PG 13+, so no extension is needed. |
| **Timestamps** | `created_at timestamptz NOT NULL DEFAULT now()`. Tables whose rows change also have `updated_at timestamptz` (maintained by Prisma `@updatedAt`). Append-only tables have no `updated_at`. | `timestamptz` stores an absolute instant. Converting to the student's timezone happens in code. |
| **Ownership** | **Every table with user-owned rows has a `user_id uuid NOT NULL` FK → `users(id) ON DELETE CASCADE`**, even when it could be found through a parent. | Authorization becomes the same simple check everywhere: `WHERE id = :id AND user_id = :currentUser`. It also lets RAG filter chunks by owner. Deleting an account removes everything. |
| **Deletes** | Child rows `ON DELETE CASCADE` from their parent. *Optional* references (for example "the question this was based on") use `ON DELETE SET NULL`. | Deleting a subject removes its topics and their dependent data. Deleting a source document must not delete the questions the student practised. |
| **Enums** | Postgres enums (via Prisma `enum`) for small, stable value sets. `varchar` + validation in code for sets that will grow (activity event types). | Enums reject invalid values in the database. Adding a value needs a migration, which is acceptable for stable sets. |
| **Scores** | `numeric(4,3)` in `[0, 1]` for mastery and normalized scores, with `CHECK`. `numeric(5,2)` for marks (half marks exist). | Exact decimals give reproducible reports and tests. |
| **JSONB** | Only for data that is **variable in shape and not filtered on**: MCQ options, rubrics, evaluation breakdowns, AI generation metadata, job payloads and results, citation snapshots. | Anything we filter, join or aggregate on is a real column. |
| **Text search** | English full-text (`tsvector`) on document chunks only, from Phase 3. | Needed for hybrid keyword + semantic retrieval. |
| **Emails** | Stored lowercase (normalized in code) with a `UNIQUE` index. | Avoids the `citext` extension and its Prisma quirks. |

Notation used below: **PK** primary key · **FK** foreign key · **UQ** unique · **NN** not null · **CK** check constraint.

---

## 3. Table map

43 tables in 9 domains. Tables are **created in the phase that first needs them**, not all in the first migration.

| Domain | Tables | Phase |
|---|---|---|
| **A. Identity & profile** | `users`, `refresh_tokens`, `student_profiles`, `availability_slots`, `availability_overrides` | 1 (availability: 9) |
| **B. Academic structure** | `courses`, `subjects`, `syllabus_units`, `topics`, `topic_prerequisites`, `scheduled_exams`, `scheduled_exam_units` | 2 |
| **C. Documents & AI jobs** | `documents`, `document_chunks`, `processing_jobs` | 3 |
| **D. Tutoring** | `conversations`, `messages`, `generated_materials` | 4 |
| **E. Assessments** | `questions`, `assessments`, `assessment_questions`, `assessment_attempts`, `student_answers`, `misconceptions`, `answer_misconceptions` | 5 |
| **F. Student knowledge** | `student_topic_mastery`, `mastery_history` | 5–6 |
| **G. Exam intelligence** | `teacher_profiles`, `teacher_materials`, `teacher_style_signals`, `teacher_topic_emphasis`, `exam_papers`, `exam_questions`, `exam_question_topics`, `exam_question_clusters`, `topic_priority_scores` | 7–8 |
| **H. Study planner** | `study_tasks`, `study_schedules`, `schedule_blocks`, `study_sessions`, `revision_history` | 9 |
| **I. Analytics** | `student_activity`, `progress_snapshots` | 4 onward / 10 |

### How this maps to the entity list in the brief

| Entity in the brief | In this schema | Note |
|---|---|---|
| `users`, `student_profiles` | Same | Plus `refresh_tokens` for revocable sessions |
| `courses`, `subjects`, `syllabus_units`, `topics`, `topic_prerequisites` | Same | Plus `scheduled_exams` for **upcoming** exams, which the planner needs |
| `documents`, `document_chunks` | Same | Plus `processing_jobs` (the job queue, AD-5) |
| `exam_papers`, `exam_questions`, `teacher_profiles`, `teacher_materials` | Same | The teacher profile is split into **evidence rows** (`teacher_style_signals`, `teacher_topic_emphasis`) so objective and student-reported evidence stay separate |
| `assessments`, `questions`, `assessment_attempts`, `student_answers` | Same | Plus `assessment_questions` (questions are reusable) and `misconceptions` |
| `student_topic_mastery`, `mastery_history` | Same | n/a |
| `learning_history` | **`conversations` (kind `LESSON`) + `messages` + `student_activity`** | A lesson *is* a conversation with a lesson state. A separate table would duplicate it |
| `study_tasks`, `study_schedules`, `study_sessions`, `revision_history` | Same | Plus `schedule_blocks`: the **planned** time slots, kept apart from `study_sessions` (the **actual** time). Comparing the two gives "planned vs actual" |
| `student_activity`, `progress_snapshots` | Same | n/a |

---

## 4. Relationship diagrams

These show **relationships only**. Columns are in § 5. Every user-owned table also links to `users`; those lines are omitted to keep the diagrams readable.

### 4.1 Identity and academic structure

```mermaid
erDiagram
    users ||--|| student_profiles : "has"
    users ||--o{ refresh_tokens : "has"
    users ||--o{ availability_slots : "has"
    users ||--o{ availability_overrides : "has"
    users ||--o{ courses : "owns"
    courses ||--o{ subjects : "contains"
    subjects ||--o{ syllabus_units : "divided into"
    subjects ||--o{ topics : "has"
    syllabus_units ||--o{ topics : "groups"
    topics ||--o{ topics : "parent of (subtopics)"
    topics ||--o{ topic_prerequisites : "requires"
    topics ||--o{ topic_prerequisites : "is prerequisite in"
    subjects ||--o{ scheduled_exams : "examined in"
    scheduled_exams ||--o{ scheduled_exam_units : "covers"
    syllabus_units ||--o{ scheduled_exam_units : "included in"
    teacher_profiles |o--o{ subjects : "teaches"
```

### 4.2 Documents, tutoring and assessments

```mermaid
erDiagram
    subjects ||--o{ documents : "has"
    documents ||--o{ document_chunks : "split into"
    topics |o--o{ document_chunks : "tagged"
    documents ||--o{ processing_jobs : "processed by"
    subjects ||--o{ conversations : "about"
    topics |o--o{ conversations : "about"
    conversations ||--o{ messages : "contains"
    topics |o--o{ generated_materials : "summarized in"
    subjects ||--o{ assessments : "has"
    assessments ||--o{ assessment_questions : "includes"
    questions ||--o{ assessment_questions : "used in"
    topics ||--o{ questions : "tests"
    assessments ||--o{ assessment_attempts : "attempted as"
    assessment_attempts ||--o{ student_answers : "contains"
    questions ||--o{ student_answers : "answered in"
    topics ||--o{ misconceptions : "has"
    student_answers ||--o{ answer_misconceptions : "shows"
    misconceptions ||--o{ answer_misconceptions : "seen in"
```

### 4.3 Student knowledge and exam intelligence

```mermaid
erDiagram
    users ||--o{ student_topic_mastery : "has"
    topics ||--o{ student_topic_mastery : "measured by"
    topics ||--o{ mastery_history : "history"
    student_answers |o--o{ mastery_history : "caused"
    teacher_profiles ||--o{ teacher_materials : "provided"
    documents ||--o{ teacher_materials : "is"
    teacher_profiles ||--o{ teacher_style_signals : "described by"
    teacher_profiles ||--o{ teacher_topic_emphasis : "emphasizes"
    topics ||--o{ teacher_topic_emphasis : "emphasized"
    subjects ||--o{ exam_papers : "has"
    documents |o--o{ exam_papers : "source of"
    teacher_profiles |o--o{ exam_papers : "set"
    exam_papers ||--o{ exam_questions : "contains"
    exam_questions ||--o{ exam_question_topics : "covers"
    topics ||--o{ exam_question_topics : "asked in"
    exam_question_clusters |o--o{ exam_questions : "groups"
    topics ||--o{ topic_priority_scores : "ranked by"
    scheduled_exams |o--o{ topic_priority_scores : "for"
    exam_questions |o--o{ questions : "inspires"
```

### 4.4 Study planner and analytics

```mermaid
erDiagram
    subjects |o--o{ study_tasks : "for"
    topics |o--o{ study_tasks : "for"
    scheduled_exams |o--o{ study_tasks : "prepares for"
    users ||--o{ study_schedules : "has versions"
    study_schedules ||--o{ schedule_blocks : "contains"
    study_tasks |o--o{ schedule_blocks : "planned in"
    schedule_blocks |o--o{ schedule_blocks : "carried over from"
    schedule_blocks |o--o{ study_sessions : "fulfilled by"
    study_tasks |o--o{ study_sessions : "worked on in"
    study_sessions |o--o{ assessment_attempts : "evidence"
    topics ||--o{ revision_history : "revised"
    study_sessions |o--o{ revision_history : "during"
    users ||--o{ student_activity : "logs"
    subjects ||--o{ progress_snapshots : "tracked daily"
```

---

## 5. Table definitions

Columns that every table has (`created_at`, `updated_at`) are not repeated unless they behave differently. `user_id` (NN, FK → users, cascade) is listed as **owner** for brevity.

### A. Identity & profile

#### `users`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| email | varchar(254) | NN, UQ | Stored lowercase |
| password_hash | varchar(100) | NN | bcrypt hash; never returned by any API |
| role | enum `UserRole` (`STUDENT`, `ADMIN`) | NN, default `STUDENT` | `ADMIN` only for maintenance/demo seeding |
| is_active | boolean | NN, default true | Deactivated users can't log in |
| last_login_at | timestamptz | | |

#### `refresh_tokens`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| token_hash | char(64) | NN, UQ | SHA-256 of the token. The raw token exists only in the cookie |
| family_id | uuid | NN | All rotations of one login share a family. **If a revoked token is reused, the whole family is revoked** (theft detection) |
| expires_at | timestamptz | NN | e.g. 7 days |
| revoked_at | timestamptz | | |

Index: `(user_id)`.

#### `student_profiles` (1:1 with users)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| user_id | uuid | **PK**, FK → users, cascade | Sharing the PK makes the relationship strictly 1:1 |
| full_name | varchar(120) | NN | |
| institution | varchar(200) | | |
| degree_program | varchar(120) | | e.g. "B.Tech CSE". Nullable because registration only asks for name, email and password; **required by the onboarding-completion check** (Phase 1 plan § 6.2) |
| timezone | varchar(50) | NN, default `'Asia/Kolkata'` | IANA name. **Essential for scheduling** ("today" depends on it) |
| explanation_language | varchar(10) | NN, default `'en'` | Language of generated text (see architecture § 13 Q4) |
| default_explanation_level | enum `ExplanationLevel` (`BEGINNER`, `INTERMEDIATE`, `ADVANCED`) | NN, default `BEGINNER` | A **starting preference**, not a label. Each conversation can change it |
| preferred_session_minutes | smallint | NN, default 45, CK 15–180 | Planner block length |
| break_minutes | smallint | NN, default 10, CK 0–60 | |
| max_daily_study_minutes | smallint | NN, default 240, CK 30–720 | **Load cap**, so rescheduling never overloads a day |
| onboarding_completed_at | timestamptz | | Null means onboarding is unfinished |

Semester and academic year are **not** stored here. They belong to `courses` (the current semester is the active course), which avoids storing them twice.

#### `availability_slots` (weekly recurring availability)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| day_of_week | smallint | NN, CK 1–7 | ISO: 1 = Monday |
| start_time | time | NN | Local time in the student's timezone |
| end_time | time | NN, CK `end_time > start_time` | Overnight slots are split into two rows |

Index: `(user_id, day_of_week)`.

#### `availability_overrides` (one-off changes, such as "busy on Saturday")
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| date | date | NN | |
| available_minutes | smallint | NN, CK ≥ 0 | 0 = day off |
| note | varchar(200) | | |

UQ: `(user_id, date)`.

### B. Academic structure

#### `courses` (one academic term for a student)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| name | varchar(120) | NN | e.g. "B.Tech CSE, Semester 5" |
| semester_number | smallint | NN, CK 1–12 | |
| academic_year | varchar(9) | NN | e.g. "2026-27" |
| starts_on / ends_on | date | CK `ends_on >= starts_on` | Optional |
| is_active | boolean | NN, default true | |

Partial UQ: `(user_id) WHERE is_active`, so at most one active course per student.

#### `subjects`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| course_id | uuid | NN, FK → courses, cascade | |
| name | varchar(120) | NN | e.g. "Database Management Systems" |
| code | varchar(20) | | e.g. "CS501" |
| teacher_profile_id | uuid | FK → teacher_profiles, **set null** | Who teaches it (optional) |
| self_rated_familiarity | smallint | CK 0–4 | Onboarding answer. Used only as a **weak prior** for mastery |
| color | char(7) | | UI colour, e.g. `#4F46E5` |

UQ: `(course_id, lower(name))` (expression index; see § 9).

#### `syllabus_units`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| unit_number | smallint | NN, CK ≥ 1 | |
| title | varchar(200) | NN | |
| description | text | | |
| source_document_id | uuid | FK → documents, set null | The syllabus PDF it was extracted from |

UQ: `(subject_id, unit_number)`.

#### `topics` (the topic hierarchy)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| unit_id | uuid | FK → syllabus_units, **set null** | Nullable because some syllabi have no units |
| parent_topic_id | uuid | FK → topics, cascade | Null = top-level topic. Set = subtopic (e.g. *3NF* under *Normalization*) |
| title | varchar(200) | NN | |
| normalized_title | varchar(200) | NN | Lowercased, trimmed, punctuation removed. Used for matching and uniqueness |
| description | text | | |
| learning_objectives | text[] | NN, default `{}` | Short statements, e.g. "Decompose a relation into 3NF" |
| position | integer | NN | Order among siblings |
| depth | smallint | NN, CK 0–3 | 0 = topic, 1 = subtopic, …, enforced in code to match the parent |
| estimated_minutes | smallint | CK > 0 | Initial study-time estimate (AI-suggested, editable) |
| difficulty | smallint | CK 1–5 | AI-suggested, editable |
| syllabus_weight | numeric(4,3) | NN, default 1.000, CK > 0 | Relative importance in the syllabus (for the priority engine) |
| source | enum `TopicSource` (`EXTRACTED`, `EXTRACTED_EDITED`, `MANUAL`) | NN | Shows provenance |

UQ: `(subject_id, parent_topic_id, normalized_title) NULLS NOT DISTINCT` (PG 15+; prevents duplicate siblings including at top level).
Rules enforced in code: the parent must be in the same subject, and parent links must not form a loop.

**Why a self-referencing `parent_topic_id` rather than separate "subtopics" tables?** Syllabi vary in depth. One recursive table handles any depth with one set of queries (`WITH RECURSIVE`), and mastery, questions and chunks can point at any level.

#### `topic_prerequisites` (the prerequisite graph)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| topic_id | uuid | PK (part), FK → topics, cascade | The topic that *needs* something |
| prerequisite_topic_id | uuid | PK (part), FK → topics, cascade | What it needs |
| user_id | uuid | owner | |
| strength | enum `PrereqStrength` (`REQUIRED`, `HELPFUL`) | NN, default `REQUIRED` | |
| source | enum `PrereqSource` (`AI_SUGGESTED`, `AI_CONFIRMED`, `USER`) | NN | AI suggestions only influence teaching after the student confirms them |

CK: `topic_id <> prerequisite_topic_id`. **The no-cycle rule is enforced in code**: before inserting A → B, the code walks the graph from B to check it can't reach A. A database constraint can't express this.
Index: `(prerequisite_topic_id)` for the reverse lookup "what depends on this topic?".
Prerequisites may cross subjects (e.g. *DBMS → Set theory* in Discrete Maths) as long as both topics belong to the same user.

#### `scheduled_exams` (upcoming exams; past papers are in `exam_papers`)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| title | varchar(120) | NN | e.g. "DBMS End-Semester" |
| exam_type | enum `ExamType` (`END_SEMESTER`, `MID_SEMESTER`, `CLASS_TEST`, `QUIZ`, `PRACTICAL`, `OTHER`) | NN | Shared with `exam_papers` |
| starts_at | timestamptz | NN | |
| duration_minutes | smallint | CK > 0 | |
| total_marks | numeric(5,2) | CK > 0 | |

Index: `(user_id, starts_at)`.

#### `scheduled_exam_units` (which units an exam covers)
| Column | Type | Constraints |
|---|---|---|
| scheduled_exam_id | uuid | PK (part), FK → scheduled_exams, cascade |
| unit_id | uuid | PK (part), FK → syllabus_units, cascade |

**No rows means the whole subject.** A mid-semester exam covering Units 1–2 has two rows.

### C. Documents & AI jobs

#### `documents`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner, **UQ with id** | `UNIQUE (id, user_id)` exists so `document_chunks` can use a composite FK (see below) |
| course_id | uuid | FK → courses, set null | |
| subject_id | uuid | FK → subjects, set null | Nullable for general material |
| doc_type | enum `DocumentType` (`SYLLABUS`, `LECTURE_NOTES`, `TEACHER_MATERIAL`, `TEXTBOOK`, `ASSIGNMENT`, `PYQ_PAPER`, `OTHER`) | NN | Decides which pipeline runs after ingestion |
| title | varchar(200) | NN | |
| original_filename | varchar(255) | NN | Display only. **Never used as a file path** |
| storage_key | varchar(300) | NN, UQ | e.g. `{userId}/{uuid}.pdf` |
| mime_type | varchar(100) | NN | Verified from magic bytes |
| size_bytes | bigint | NN, CK > 0 | |
| sha256 | char(64) | NN | |
| page_count | integer | | Set by the AI service |
| status | enum `DocumentStatus` (`QUEUED`, `PROCESSING`, `READY`, `FAILED`) | NN, default `QUEUED` | Updated by the AI service |
| extraction_method | enum `ExtractionMethod` (`TEXT_LAYER`, `OCR`, `MIXED`) | | OCR text is less reliable; the UI can say so |
| error_message | varchar(500) | | User-safe message |
| processed_at | timestamptz | | |

UQ: `(user_id, sha256)`, so uploading the same file twice reuses the existing document.
Index: `(user_id, subject_id)`.
Textbooks and other material uploaded by a student are **only ever visible to that student**.

#### `document_chunks` (the RAG knowledge store)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| document_id | uuid | NN | **Composite FK `(document_id, user_id)` → `documents(id, user_id)`, cascade** |
| user_id | uuid | NN, FK → users | Part of the composite FK above, so **a chunk's owner can never differ from its document's owner**, even though the AI service writes these rows |
| subject_id | uuid | FK → subjects, set null | Copied from the document for fast filtering. Node updates chunks in the same transaction if a document's subject changes |
| unit_id | uuid | FK → syllabus_units, set null | Assigned by classification (optional) |
| topic_id | uuid | FK → topics, set null | Primary topic if confidently classified. MVP uses **one** topic per chunk; a join table can come later if needed |
| chunk_index | integer | NN, CK ≥ 0 | Order within the document |
| page_start / page_end | integer | NN, CK `page_end >= page_start` | **For citations** ("Unit 3 notes, p. 12–13") |
| heading | varchar(300) | | Nearest section heading, which helps both retrieval and citations |
| content | text | NN | Cleaned text |
| content_tsv | tsvector | **Generated**: `to_tsvector('english', content)` STORED | Keyword side of hybrid search (Phase 3 of RAG) |
| token_count | smallint | NN | |
| embedding | **vector(384)** | NN | bge-small-en-v1.5 output, normalized |
| embedding_model | varchar(100) | NN | e.g. `BAAI/bge-small-en-v1.5`. Lets us find and re-embed chunks if the model changes |

UQ: `(document_id, chunk_index)`.
Indexes: `(user_id, subject_id)`, GIN on `content_tsv`, and **(later) HNSW on `embedding`**. See § 8 for why there is no HNSW index at first.

#### `processing_jobs` (the job queue, AD-5)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| job_type | enum `JobType` (`DOCUMENT_INGEST`, `SYLLABUS_EXTRACTION`, `PYQ_EXTRACTION`, `TEACHER_MATERIAL_ANALYSIS`, `ANSWER_EVALUATION`, `MATERIAL_GENERATION`) | NN | |
| status | enum `JobStatus` (`PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELLED`) | NN, default `PENDING` | |
| document_id | uuid | FK → documents, cascade | When the job is about a document |
| payload | jsonb | NN | Input from Node (e.g. the topic list for classification) |
| result | jsonb | | Output (e.g. **draft** topic tree or draft questions for the student to review, AD-6) |
| progress | smallint | CK 0–100 | For progress bars |
| error_message | varchar(1000) | | |
| attempts / max_attempts | smallint | NN, defaults 0 / 3 | Retry with back-off |
| run_after | timestamptz | NN, default now() | Back-off scheduling |
| locked_at / locked_by | timestamptz / varchar(100) | | Worker lease. A `RUNNING` job locked for more than 15 minutes is treated as crashed and re-queued |
| started_at / finished_at | timestamptz | | |
| finalized_at | timestamptz | | Set by Node's job finalizer once it has applied the result |

Partial indexes: `(run_after) WHERE status = 'PENDING'` (worker polling) and `(job_type) WHERE status = 'SUCCEEDED' AND finalized_at IS NULL` (finalizer).

### D. Tutoring

#### `conversations` (lessons, doubt sessions, revision chats)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | FK → subjects, cascade | |
| topic_id | uuid | FK → topics, set null | Required for `LESSON` (enforced in code) |
| kind | enum `ConversationKind` (`LESSON`, `DOUBT`, `REVISION`) | NN | |
| tutoring_mode | enum `TutoringMode` (`DIRECT`, `FROM_SCRATCH`, `HINT`, `SOCRATIC`, `STEP_BY_STEP`, `EXAM_ORIENTED`, `REAL_WORLD`) | NN | The seven modes from the brief |
| explanation_level | enum `ExplanationLevel` | NN | **Current** level. Adapts during the session |
| lesson_step | smallint | CK 1–12 | Position in the 12-step teaching sequence (Learn module) |
| lesson_state | jsonb | | Teaching-engine bookkeeping: sections covered, re-explain count, check results |
| title | varchar(200) | | |
| status | enum `ConversationStatus` (`ACTIVE`, `COMPLETED`, `ARCHIVED`) | NN | |
| active_seconds | integer | NN, default 0 | Time spent, from gaps between messages capped at 5 minutes each. **No idle or keystroke tracking** |
| last_message_at | timestamptz | | |
| completed_at | timestamptz | | |

Index: `(user_id, last_message_at DESC)`, `(user_id, topic_id)`.

#### `messages`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| conversation_id | uuid | NN, FK → conversations, cascade | |
| user_id | uuid | owner | |
| role | enum `MessageRole` (`USER`, `ASSISTANT`) | NN | System prompts are not stored |
| content | text | NN | Markdown |
| lesson_step | smallint | CK 1–12 | Which teaching step produced it |
| grounding | enum `Grounding` (`DOCUMENT`, `GENERAL`, `MIXED`) | | Assistant messages only. Drives the "from your notes / general knowledge" label |
| citations | jsonb | | Snapshot: `[{documentId, chunkId, documentTitle, pageStart, pageEnd, excerpt}]` |
| diagram | jsonb | | Validated diagram JSON (AD-10), rendered by the frontend |
| model / prompt_version | varchar(100) / varchar(40) | | Reproducibility |
| latency_ms | integer | | |
| feedback | enum `MessageFeedback` (`HELPFUL`, `NOT_HELPFUL`, `INCORRECT`, `DIAGRAM_WRONG`) | | Student flags, used to evaluate quality |
| interrupted | boolean | NN, default false | Partial assistant message from a cancelled or failed stream |

Index: `(conversation_id, created_at)`.
**Why are citations a JSONB snapshot and not a join table?** A citation must still display after the student deletes the source document, and it is never queried relationally.

#### `generated_materials` (cache of generated study content)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| topic_id | uuid | FK → topics, cascade | Null = subject-level material |
| kind | enum `MaterialKind` (`SHORT_NOTES`, `DEFINITIONS`, `FORMULA_SHEET`, `COMPARISON_TABLE`, `COMMON_MISTAKES`, `EXAM_ANSWER`, `REVISION_PLAN`, `DIAGRAM`) | NN | |
| marks | smallint | CK > 0 | For `EXAM_ANSWER` (2, 5 or 10-mark structure) |
| title | varchar(200) | NN | |
| content | jsonb | NN | Structured sections (renderer-friendly) |
| citations | jsonb | | Same format as `messages.citations` |
| model / prompt_version | varchar | | |
| is_stale | boolean | NN, default false | Set to true when the topic's source documents change |
| rating | smallint | CK 1–5 | Optional student rating |

Index: `(user_id, topic_id, kind)`.
**Why cache?** Local generation is slow. Regenerating the same revision notes each time would waste minutes, so the student can regenerate on request instead.

### E. Assessments

#### `questions` (the reusable question bank)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| topic_id | uuid | NN, FK → topics, cascade | The topic whose mastery this question updates |
| question_type | enum `QuestionType` (`MCQ_SINGLE`, `MCQ_MULTI`, `TRUE_FALSE`, `SHORT_ANSWER`, `DESCRIPTIVE`, `NUMERICAL`) | NN | |
| stem | text | NN | The question text (Markdown) |
| options | jsonb | | MCQ: `[{id, text}]` |
| answer_key | jsonb | NN | MCQ: option IDs · T/F: boolean · numerical: `{value, tolerance, unit}` · short/descriptive: model answer |
| rubric | jsonb | | Descriptive: `[{point, marks, required}]`, used for structured evaluation |
| explanation | text | | Shown after answering |
| difficulty | smallint | NN, CK 1–5 | |
| marks | numeric(5,2) | NN, CK > 0 | |
| source | enum `QuestionSource` (`AI_GENERATED`, `PYQ`, `PROBABLE_PRACTICE`, `USER_CREATED`) | NN | `PROBABLE_PRACTICE` is always shown as *"pattern-informed probable practice question"* |
| exam_question_id | uuid | FK → exam_questions, set null | The PYQ it came from or was modelled on |
| generation_meta | jsonb | | Model, prompt version, **reason for prioritization, evidence** (`{priorityScore, reasons[], examQuestionIds[], papersAnalyzed}`) |
| quality_status | enum `QualityStatus` (`UNREVIEWED`, `AUTO_CHECKED`, `FLAGGED`) | NN, default `UNREVIEWED` | Students can flag a wrong answer key, which removes the question from rotation |

Index: `(user_id, topic_id, difficulty)`.

#### `assessments`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| scheduled_exam_id | uuid | FK → scheduled_exams, set null | For mock exams and revision quizzes |
| kind | enum `AssessmentKind` (`UNDERSTANDING_CHECK`, `TOPIC_QUIZ`, `PRACTICE_SET`, `REVISION_QUIZ`, `MOCK_EXAM`) | NN | |
| origin_module | enum `OriginModule` (`LEARN`, `PRACTICE`, `EXAM`, `PLANNER`) | NN | For analytics across modules |
| conversation_id | uuid | FK → conversations, set null | Understanding checks belong to a lesson |
| title | varchar(200) | NN | |
| time_limit_minutes | smallint | CK > 0 | |
| generation_params | jsonb | | Topics, difficulty mix, count. Used to regenerate a similar set |
| status | enum `AssessmentStatus` (`GENERATING`, `READY`, `FAILED`, `ARCHIVED`) | NN, default `GENERATING` | Quiz generation runs as a job ([api-documentation.md § 7.6](api-documentation.md#76-assessments-study--practice-phase-5-full-detail)) |

#### `assessment_questions`
| Column | Type | Constraints |
|---|---|---|
| assessment_id | uuid | PK (part), FK → assessments, cascade |
| question_id | uuid | PK (part), FK → questions, cascade |
| position | smallint | NN; UQ `(assessment_id, position)` |
| marks | numeric(5,2) | NN (may override the question's default) |

#### `assessment_attempts`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| assessment_id | uuid | NN, FK → assessments, cascade | |
| user_id | uuid | owner | |
| attempt_number | smallint | NN; UQ `(assessment_id, attempt_number)` | |
| status | enum `AttemptStatus` (`IN_PROGRESS`, `SUBMITTED`, `EVALUATING`, `EVALUATED`, `ABANDONED`) | NN | |
| started_at / submitted_at / evaluated_at | timestamptz | | |
| score / max_score | numeric(6,2) | CK `score <= max_score` | |
| study_session_id | uuid | FK → study_sessions, set null | **Links the planner to evidence** ("this session produced a 7/10 quiz") |

Index: `(user_id, submitted_at DESC)`.

#### `student_answers`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| attempt_id | uuid | NN, FK → assessment_attempts, cascade | |
| question_id | uuid | NN, FK → questions, cascade | |
| user_id | uuid | owner | |
| response | jsonb | NN | Selected option IDs, text or number |
| is_correct | boolean | | Null for partially scored descriptive answers |
| marks_awarded | numeric(5,2) | CK ≥ 0 | |
| max_marks | numeric(5,2) | NN | Copied when answered, so later edits to the question don't change history |
| evaluation_method | enum `EvaluationMethod` (`EXACT_MATCH`, `NUMERIC_TOLERANCE`, `AI_RUBRIC`, `SELF_ASSESSED`) | | `AI_RUBRIC` results are labelled *AI-estimated* in the UI |
| evaluation | jsonb | | `{rubric:[{point, awarded, max, comment}], missingPoints[], terminologyIssues[], feedback, suggestions[]}` |
| evaluation_confidence | numeric(4,3) | CK 0–1 | Low confidence gives a lower weight in the mastery update |
| hints_used | smallint | NN, default 0 | Hint mode: a correct answer after hints counts as weaker evidence |
| time_spent_seconds | integer | CK ≥ 0 | |
| self_confidence | smallint | CK 1–5 | Optional "how sure are you?" |
| evaluated_at | timestamptz | | |

UQ: `(attempt_id, question_id)`. Index: `(user_id, question_id)`.

#### `misconceptions`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| topic_id | uuid | NN, FK → topics, cascade | |
| label | varchar(200) | NN | e.g. "Confuses partial and transitive dependency" |
| normalized_label | varchar(200) | NN | For de-duplication |
| description | text | | |
| occurrence_count | integer | NN, default 1 | **"Repeated misconceptions"** |
| first_seen_at / last_seen_at | timestamptz | NN | |
| resolved_at | timestamptz | | Set when later answers on the topic no longer show it |

UQ: `(user_id, topic_id, normalized_label)`.

#### `answer_misconceptions`
| Column | Type | Constraints |
|---|---|---|
| student_answer_id | uuid | PK (part), FK → student_answers, cascade |
| misconception_id | uuid | PK (part), FK → misconceptions, cascade |

### F. Student knowledge

#### `student_topic_mastery` (the current state of the knowledge model)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| user_id | uuid | **PK (part)**, owner | |
| topic_id | uuid | **PK (part)**, FK → topics, cascade | |
| mastery | numeric(7,6) | NN, CK 0–1 | **Estimate based on evidence.** Formula in [student-knowledge-model.md § 3](student-knowledge-model.md#3-the-formula). High precision so incremental updates equal replay |
| evidence_weight | numeric(9,6) | NN, CK > 0 | α + β **including the prior**. Together with `mastery` it fully defines the model state. Shown as *low / medium / high certainty* |
| review_stage | smallint | NN, default 0, CK 0–5 | Leitner stage for spaced review |
| attempts_count | integer | NN, default 0 | Questions answered on this topic |
| correct_count / incorrect_count | integer | NN, default 0 | |
| covered_at | timestamptz | | When the student **covered** the topic (lesson finished or marked studied). Drives **syllabus completion**, which is deliberately **separate from mastery** |
| last_studied_at | timestamptz | | Any study activity |
| last_assessed_at | timestamptz | | Last answer that produced evidence |
| total_study_seconds | integer | NN, default 0 | |
| self_confidence | smallint | CK 1–5 | Optional self-report. **Displayed, never mixed into mastery** |
| next_review_at | timestamptz | | Spaced-revision due date |
| formula_version | smallint | NN | |

Indexes: `(user_id, mastery)` for "weakest topics" and `(user_id, next_review_at)` for "due for revision".
**Rows exist only for leaf topics** (topics without subtopics). Parent-topic mastery is computed by rolling up the children ([student-knowledge-model.md § 6](student-knowledge-model.md#6-topic-hierarchy-where-mastery-is-stored-and-how-it-rolls-up)).

**Note:** the topic *status* shown in the UI (*Not started / Learning / Needs revision / Mastered*) is **derived** from `mastery`, `evidence_weight` and `next_review_at` in code. It is not stored, so it can never disagree with the numbers.

#### `mastery_history` (append-only, the "why did my mastery change?" log)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| topic_id | uuid | NN, FK → topics, cascade | |
| old_mastery / new_mastery | numeric(7,6) | NN, CK 0–1 | |
| reason | enum `MasteryChangeReason` (`ASSESSMENT`, `RECALCULATION`, `MANUAL_RESET`) | NN | No time-decay entries. Forgetting is applied only at planning time (knowledge model § 5.3) |
| student_answer_id | uuid | FK → student_answers, set null | The evidence behind the change |
| attempt_id | uuid | FK → assessment_attempts, set null | |
| formula_version | smallint | NN | |
| inputs | jsonb | | The exact values the formula used (transparency, Rule 10) |
| created_at | timestamptz | NN | No `updated_at`: rows are never changed |

Index: `(user_id, topic_id, created_at DESC)`.

### G. Exam intelligence

#### `teacher_profiles`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| display_name | varchar(120) | NN | Whatever the student enters, e.g. "DBMS teacher". **Private to the student** |
| notes | text | | The student's free-text description |

The **profile shown in the UI** (e.g. *"Comparison questions: High emphasis"*) is **computed** from the two evidence tables below. It is not stored as fixed labels.

#### `teacher_materials`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| teacher_profile_id | uuid | NN, FK → teacher_profiles, cascade | |
| document_id | uuid | NN, FK → documents, cascade | |
| subject_id | uuid | FK → subjects, set null | |
| material_type | enum `TeacherMaterialType` (`SLIDES`, `NOTES`, `ASSIGNMENT`, `CLASS_TEST`, `SAMPLE_QUESTIONS`, `IMPORTANT_QUESTIONS`) | NN | `IMPORTANT_QUESTIONS` = "teacher said these are important" (strong evidence) |

UQ: `(teacher_profile_id, document_id)`.

#### `teacher_style_signals` (evidence about question style)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| teacher_profile_id | uuid | NN, FK → teacher_profiles, cascade | |
| subject_id | uuid | FK → subjects, cascade | Null = applies to all of this teacher's subjects |
| dimension | enum `StyleDimension` (`LONG_THEORY`, `SHORT_THEORY`, `NUMERICAL`, `COMPARISON`, `DIAGRAM`, `PRACTICAL_EXAMPLE`, `DERIVATION`, `PROGRAMMING`, `DEFINITION`, `POINTWISE_ANSWERS`) | NN | |
| source | enum `EvidenceSource` (`PYQ_STATISTICS`, `TEACHER_MATERIAL`, `STUDENT_REPORTED`) | NN | **Keeps objective patterns apart from subjective descriptions** |
| score | numeric(4,3) | NN, CK 0–1 | e.g. share of marks from comparison questions (statistics), or the student's rating mapped to 0–1 |
| sample_size | integer | NN, CK ≥ 0 | Number of questions or papers behind the score. **Used to show uncertainty** ("based on 2 papers") |
| evidence | jsonb | | `{examQuestionIds[], documentIds[], studentNote}` |
| computed_at | timestamptz | NN | |

UQ: `(teacher_profile_id, subject_id, dimension, source) NULLS NOT DISTINCT`.

#### `teacher_topic_emphasis` (evidence about which topics a teacher stresses)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| teacher_profile_id | uuid | NN, FK → teacher_profiles, cascade | |
| topic_id | uuid | NN, FK → topics, cascade | |
| source | enum `EvidenceSource` | NN | |
| weight | numeric(4,3) | NN, CK 0–1 | |
| note | varchar(300) | | e.g. "Teacher repeated this in 3 lectures" |
| evidence | jsonb | | |

UQ: `(teacher_profile_id, topic_id, source)`. This feeds the **classroom emphasis** term of the priority formula.

#### `exam_papers` (past papers)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| document_id | uuid | FK → documents, set null | The uploaded scan or PDF |
| teacher_profile_id | uuid | FK → teacher_profiles, set null | Who set it, if known |
| exam_year | smallint | NN, CK 1990–2100 | |
| exam_term | varchar(30) | | e.g. "Nov–Dec", "Mid-sem 1" |
| exam_type | enum `ExamType` | NN | |
| total_marks | numeric(5,2) | CK > 0 | |
| duration_minutes | smallint | | |
| review_status | enum `ReviewStatus` (`DRAFT`, `CONFIRMED`) | NN, default `DRAFT` | **Only `CONFIRMED` papers count in analytics** (AD-6) |
| included_in_analysis | boolean | NN, default true | The student can exclude a paper (different teacher, old syllabus) |
| extraction_job_id | uuid | FK → processing_jobs, set null | |

Index: `(user_id, subject_id, exam_year)`.

#### `exam_questions`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| exam_paper_id | uuid | NN, FK → exam_papers, cascade | |
| subject_id | uuid | NN, FK → subjects, cascade | Copied from the paper for analytics queries |
| unit_id | uuid | FK → syllabus_units, set null | |
| parent_question_id | uuid | FK → exam_questions, cascade | Sub-parts: Q2 → Q2(a), Q2(b) |
| label | varchar(20) | NN | "Q2(b)" |
| text | text | NN | |
| marks | numeric(5,2) | CK > 0 | |
| question_type | enum `ExamQuestionType` (`DEFINITION`, `SHORT_THEORY`, `LONG_THEORY`, `COMPARISON`, `NUMERICAL`, `DIAGRAM_BASED`, `DERIVATION`, `PROGRAMMING`, `CASE_STUDY`, `MCQ`, `OTHER`) | NN | Feeds "theory vs numerical" and teacher-style statistics |
| difficulty | enum `Difficulty` (`EASY`, `MEDIUM`, `HARD`) | | AI-estimated, editable |
| requires_diagram | boolean | NN, default false | Asks for a diagram ("draw", "sketch", …). Feeds the teacher-style diagram dimension |
| choice_group | varchar(20) | | Questions sharing a group are **OR-alternatives** ("Answer Q3 **or** Q4"). Frequency statistics treat them carefully, since the student only had to answer one |
| cluster_id | uuid | FK → exam_question_clusters, set null | "Same concept, different wording" |
| classification_source | enum `ClassificationSource` (`AI`, `AI_CONFIRMED`, `STUDENT`) | NN | |
| classification_confidence | numeric(4,3) | CK 0–1 | |
| position | smallint | NN | Order in the paper |

Index: `(user_id, subject_id)`.

#### `exam_question_topics` (a question may combine several topics)
| Column | Type | Constraints |
|---|---|---|
| exam_question_id | uuid | PK (part), FK → exam_questions, cascade |
| topic_id | uuid | PK (part), FK → topics, cascade |
| is_primary | boolean | NN, default false; partial UQ `(exam_question_id) WHERE is_primary` (at most one primary) |

This many-to-many table is what makes **"frequently combined topics"** a SQL query instead of a guess.

#### `exam_question_clusters`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| label | varchar(200) | NN | Short description of the shared concept |
| method | varchar(100) | NN | e.g. `bge-small cosine >= 0.85`. Records how the cluster was made |
| computed_at | timestamptz | NN | Clusters are recomputed when papers are confirmed |

Embeddings of exam questions are **not stored**. Python computes them on the fly when clustering, which is cheap for a few hundred questions.

#### `topic_priority_scores` (output of the priority engine)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| topic_id | uuid | NN, FK → topics, cascade | |
| scheduled_exam_id | uuid | FK → scheduled_exams, cascade | Null = general score (not tied to one exam's scope) |
| frequency_score / marks_score / recency_score / emphasis_score | numeric(4,3) | CK 0–1, **nullable** | Each formula component, **stored separately to explain the score**. `NULL` = no data (e.g. no papers), which is different from 0 = "never appeared". Weights of `NULL` components are redistributed ([03-exam-intelligence.md § 6.3](modules/03-exam-intelligence.md#63-missing-data)) |
| syllabus_score | numeric(4,3) | NN, CK 0–1 | Always available |
| priority_score | numeric(4,3) | NN, CK 0–1 | Weighted sum |
| weights | jsonb | NN | The weights used, e.g. `{frequency:0.35, marks:0.20, …}` (configurable) |
| papers_analyzed | smallint | NN | |
| certainty | enum `Certainty` (`NONE`, `LOW`, `MEDIUM`, `HIGH`) | NN | From `papers_analyzed` (0 / 1–2 / 3–4 / ≥ 5). Drives the uncertainty message |
| evidence | jsonb | | `{appearancesByYear, examQuestionIds[], totalMarks}` |
| algorithm_version | smallint | NN | |
| computed_at | timestamptz | NN | |

UQ: `(user_id, topic_id, scheduled_exam_id) NULLS NOT DISTINCT`. Rows are **replaced** on recompute, because this table holds current state.
**Important separation:** this score measures **exam importance only**. Student weakness is **not** part of it. The planner and revision mode combine `priority_score` with `(1 − mastery)` themselves, so "important for the exam" and "weak for this student" stay as two separate, explainable signals.

### H. Study planner

#### `study_tasks` (what needs doing)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | FK → subjects, cascade | |
| topic_id | uuid | FK → topics, cascade | |
| scheduled_exam_id | uuid | FK → scheduled_exams, set null | |
| task_type | enum `TaskType` (`LEARN`, `PRACTICE`, `REVISE`, `ASSIGNMENT`, `MOCK_TEST`, `CUSTOM`) | NN | |
| title | varchar(200) | NN | |
| notes | text | | |
| estimated_minutes | smallint | NN, CK > 0 | |
| remaining_minutes | smallint | NN, CK ≥ 0 | Reduced by completed sessions |
| due_at | timestamptz | | Assignment deadline or exam date |
| earliest_start_at | timestamptz | | |
| user_priority | enum `UserPriority` (`LOW`, `NORMAL`, `HIGH`) | NN, default `NORMAL` | **The student's override** |
| computed_priority | numeric(6,4) | | Last value from the scheduler (for display and debugging) |
| status | enum `TaskStatus` (`PENDING`, `IN_PROGRESS`, `DONE`, `CANCELLED`) | NN | |
| origin | enum `TaskOrigin` (`AUTO`, `USER`, `RECOMMENDATION`) | NN | |
| completed_at | timestamptz | | |

Index: `(user_id, status, due_at)`.
Partial UQ (raw SQL): `(user_id, topic_id, scheduled_exam_id, task_type) NULLS NOT DISTINCT WHERE origin = 'AUTO' AND status IN ('PENDING', 'IN_PROGRESS')`, so automatic task generation is idempotent ([04-study-planner.md § 5](modules/04-study-planner.md#5-step-1-generating-tasks-from-the-knowledge-model)).

#### `study_schedules` (versions of the plan)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| version | integer | NN; UQ `(user_id, version)` | |
| status | enum `ScheduleStatus` (`ACTIVE`, `SUPERSEDED`) | NN | Partial UQ `(user_id) WHERE status = 'ACTIVE'` |
| horizon_start / horizon_end | date | NN, CK `horizon_end >= horizon_start` | |
| trigger | enum `ScheduleTrigger` (`INITIAL`, `MISSED_BLOCKS`, `EARLY_COMPLETION`, `MASTERY_CHANGE`, `NEW_EXAM_OR_TASK`, `USER_REQUEST`, `USER_EDIT`) | NN | Why this version exists |
| algorithm_version | smallint | NN | |
| params | jsonb | NN | Inputs and weights used: `loadFactor`, `horizonDays`, `weightsVersion`, `capacityByDay` |
| change_summary | jsonb | | Shown to the student: "Moved *Normalization* to Thursday because you missed Tuesday" |

**Why versions?** Rescheduling never overwrites history. We can show what changed, and measure how often plans get reshuffled.

#### `schedule_blocks` (planned time slots)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| schedule_id | uuid | NN, FK → study_schedules, cascade | |
| user_id | uuid | owner | |
| task_id | uuid | FK → study_tasks, set null | Null for `BREAK` / `BUFFER` |
| block_type | enum `BlockType` (`STUDY`, `PRACTICE`, `REVISION`, `BREAK`, `BUFFER`) | NN | |
| starts_at / ends_at | timestamptz | NN, CK `ends_at > starts_at` | |
| status | enum `BlockStatus` (`PLANNED`, `COMPLETED`, `PARTIAL`, `MISSED`, `CANCELLED`, `SUPERSEDED`) | NN | When a new version is made, the old version's **future** blocks become `SUPERSEDED` and its **past** blocks keep their final status. Planned-vs-actual then counts every block except `SUPERSEDED`/`CANCELLED` |
| is_pinned | boolean | NN, default false | Student edited or locked it. **The scheduler must not move it** |
| carried_from_block_id | uuid | FK → schedule_blocks, set null | Reschedule lineage. Lets analytics answer **"which subjects keep getting postponed?"** |

Index: `(user_id, starts_at)`, `(schedule_id)`.

#### `study_sessions` (time actually studied)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| block_id | uuid | FK → schedule_blocks, set null | Null = unplanned session (still counts) |
| task_id | uuid | FK → study_tasks, set null | |
| subject_id / topic_id | uuid | FK, set null | |
| conversation_id | uuid | FK → conversations, set null | If the session was a tutor lesson |
| source | enum `SessionSource` (`TIMER`, `LESSON`, `QUIZ`, `MANUAL_LOG`) | NN | How it was recorded. `MANUAL_LOG` counts as weaker evidence in analytics |
| started_at | timestamptz | NN | |
| ended_at | timestamptz | CK `ended_at > started_at` | Null while running |
| active_minutes | smallint | CK ≥ 0 | |
| notes | varchar(500) | | |

Index: `(user_id, started_at DESC)`.
**Evidence chain:** block (planned) → session (actual) → attempt (`assessment_attempts.study_session_id`) → answers → mastery change. This chain implements **"visual validation"**: progress is backed by measured results, not just a "completed" click.

#### `revision_history`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| topic_id | uuid | NN, FK → topics, cascade | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| study_session_id | uuid | FK → study_sessions, set null | |
| attempt_id | uuid | FK → assessment_attempts, set null | Quiz taken during revision |
| revision_kind | enum `RevisionKind` (`QUICK_15`, `QUICK_30`, `QUICK_45`, `NOTES_REVIEW`, `PYQ_PRACTICE`, `SPACED_REVIEW`) | NN | |
| duration_minutes | smallint | NN, CK > 0 | |
| revised_at | timestamptz | NN | |

Index: `(user_id, topic_id, revised_at DESC)`.

### I. Analytics

#### `student_activity` (append-only learning event log)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | bigint | PK, identity | |
| user_id | uuid | owner | |
| event_type | varchar(50) | NN | Validated in code against a list, e.g. `LESSON_STARTED`, `LESSON_STEP_COMPLETED`, `QUIZ_SUBMITTED`, `DOCUMENT_UPLOADED`, `SESSION_COMPLETED`, `BLOCK_MISSED`, `SCHEDULE_REGENERATED` |
| subject_id / topic_id | uuid | FK, set null | |
| entity_type / entity_id | varchar(40) / uuid | | What the event is about (polymorphic, display only) |
| metadata | jsonb | | **Must not contain document text or personal data** |
| occurred_at | timestamptz | NN, default now() | |

Indexes: `(user_id, occurred_at DESC)`, `(user_id, event_type, occurred_at DESC)`.
`varchar` instead of an enum, so new event types don't need a migration.

#### `progress_snapshots` (one row per student, subject and day)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | owner | |
| subject_id | uuid | NN, FK → subjects, cascade | |
| snapshot_date | date | NN | In the student's timezone |
| syllabus_completion | numeric(4,3) | NN, CK 0–1 | Share of leaf topics with `covered_at` set |
| assessed_mastery | numeric(4,3) | NN, CK 0–1 | Mean mastery of leaf topics, weighted by syllabus weight |
| topics_total / topics_covered / topics_mastered | smallint | NN | |
| planned_minutes / actual_minutes | integer | NN | From blocks and sessions |
| blocks_planned / blocks_completed / blocks_missed | smallint | NN | |
| questions_attempted / questions_correct | integer | NN | |

UQ: `(user_id, subject_id, snapshot_date)`.
**Why store snapshots if everything is computable?** Mastery is a *current* value. Charting "mastery over the last 30 days" would mean replaying the entire `mastery_history` for every chart load. Snapshots freeze each day's values cheaply. They are filled in lazily (AD-12).
The dashboard shows **`syllabus_completion` and `assessed_mastery` side by side** (e.g. DBMS: 70% covered, 40% mastered), as the brief requires.

---

## 6. Where the student knowledge model lives

The brief lists the information the knowledge model must keep for each topic. Each item is stored **once**:

| Knowledge item (from the brief) | Stored in | Stored or derived |
|---|---|---|
| Current estimated mastery | `student_topic_mastery.mastery` (+ `evidence_weight` for certainty) | Stored |
| Number of attempts | `student_topic_mastery.attempts_count` | Stored (counter) |
| Assessment history | `student_answers` ⋈ `questions` (by `topic_id`) | Derived |
| Correctness history | `student_answers.is_correct` / `marks_awarded` over time | Derived |
| Previous mistakes, repeated misconceptions | `misconceptions` (+ `answer_misconceptions`) | Stored |
| Last studied time | `student_topic_mastery.last_studied_at` | Stored |
| Time spent | `student_topic_mastery.total_study_seconds` (rolled up from sessions and conversations) | Stored (counter) |
| Revision history | `revision_history` | Stored |
| Examination importance | `topic_priority_scores.priority_score` | Stored by the priority engine (not copied into mastery) |
| Prerequisite status | `topic_prerequisites` + the prerequisites' mastery | **Derived** when needed |
| Confidence level | `student_topic_mastery.self_confidence` | Stored, **kept apart from mastery** |
| Mastery over time | `mastery_history` (exact) / `progress_snapshots` (daily) | Stored |

---

## 7. Database roles and permissions

Three PostgreSQL roles (created by `infra/db/init/`). Passwords come from environment variables, never from migrations.

| Role | Used by | Permissions |
|---|---|---|
| `tutor_migrator` | `prisma migrate` only | Owns the schema; DDL |
| `tutor_app` | Node API at runtime | `SELECT, INSERT, UPDATE, DELETE` on all tables. No DDL |
| `tutor_ai` | Python AI service | `SELECT, INSERT, DELETE` on `document_chunks` · `SELECT` on `processing_jobs` plus `UPDATE` of only the worker's columns (status, result, progress, error_message, attempts, run_after, locked_at, locked_by, started_at, finished_at, updated_at) · `SELECT` on `documents` plus `UPDATE (status, page_count, extraction_method, error_message, processed_at, updated_at)` (**column-level grants**: the AI service can't change a job's owner, type or input, or a document's owner or file). **Nothing else.** |

The grants for `tutor_ai` are written in migration SQL so they stay in sync with the tables.
**Effect:** a bug or prompt injection in the AI service **cannot** read mastery, answers or another user's profile, because the database itself refuses. Isolation between students in vector search still depends on the `user_id` filter in Python's query. That is one small, well-tested function, with a test that inserts two users' chunks and checks each search only returns its own user's.

**`tutor_ai` is used from Phase 2**, the first time Python touches the database (the syllabus-extraction job worker, phase-2-plan § 3). Its `processing_jobs`/`documents` grants are in migration `20261206085006_academic_structure`; the `document_chunks` grants arrive with that table in Phase 3. `apps/api/tests/db/academic-structure.test.ts` logs in as `tutor_ai` and checks both what it may and may not do.

---

## 8. Indexes and vector search

### 8.1 General indexing approach
- Every FK column used in joins or cascades gets an index. Postgres does **not** create these automatically. Prisma adds them when `@@index` is declared, so we declare them all.
- Composite indexes start with `user_id`, because almost every query is "this student's …".
- Partial indexes are used for queues and "only one active" rules.
- No speculative indexes. More are added when `EXPLAIN ANALYZE` shows a need.

### 8.2 Vector search: exact first, HNSW later
pgvector offers approximate indexes (HNSW, IVFFlat). There is a known catch: **an approximate index first finds the nearest vectors among *all users' chunks*, and only then applies `WHERE user_id = …`.** If one student's chunks are a small share of the table, the search can return **too few or poorer results**. (pgvector 0.8 added iterative index scans to reduce this.)

At our scale (a few students, a few thousand chunks each), **exact search is fast**. Postgres uses the `(user_id, subject_id)` B-tree index to find the student's chunks, then computes the distance to each one. That takes only milliseconds and gives perfect recall.

- **MVP:** no HNSW index. Query shape:
  `SELECT … FROM document_chunks WHERE user_id = $1 AND subject_id = $2 ORDER BY embedding <=> $3 LIMIT 20` (`<=>` = cosine distance).
- **When there are more than about 100k chunks in total:** add `CREATE INDEX … USING hnsw (embedding vector_cosine_ops)` with iterative scans enabled, and re-measure recall.

### 8.3 Storage estimate
One chunk ≈ 1.5 KB of embedding (384 × 4 bytes) + ~1.5 KB of text + overhead ≈ **3–4 KB**. A student with 20 PDFs × 100 pages ≈ 4,000 chunks ≈ **15 MB**. Size is not a concern for this project.

---

## 9. Prisma notes: what needs hand-written SQL in migrations

Prisma covers ordinary tables, relations, enums, unique constraints and normal indexes. These items need **custom SQL added to the generated migration** (`prisma migrate dev --create-only`, edit the SQL, then apply):

| Feature | Where used | How |
|---|---|---|
| `vector(384)` column | `document_chunks.embedding` | `Unsupported("vector(384)")` in the schema. **No `CREATE EXTENSION` in migrations**: pgvector isn't a trusted extension, so it comes from `template1` (init script). Prisma's client **can't read or write** this column and has no `create()` for the model; Node uses `$queryRaw` when needed |
| Generated `tsvector` column + GIN index | `document_chunks.content_tsv` | Declare `@default(dbgenerated("<exact expression>"))` and `@@index(..., type: Gin)`, then hand-edit `DEFAULT` → `GENERATED ALWAYS AS (…) STORED` |
| `CHECK` constraints | Throughout | Raw SQL (Prisma ignores them) |
| Partial unique/indexes | "one active course/schedule", job queue, primary topic | Raw SQL (Prisma ignores them) |
| `NULLS NOT DISTINCT` uniques | `topics`, `teacher_style_signals`, `topic_priority_scores` | Declare `@@unique`, then hand-edit the SQL to add `NULLS NOT DISTINCT` |
| Expression unique | `subjects (course_id, lower(name))` | Raw SQL (Prisma ignores them) |
| Column-level `GRANT`s | `tutor_ai` role | Raw SQL (Prisma ignores them) |

**Drift risk, tested in Phase 1 (2026-12-06):** see **[`prisma-migrations.md`](prisma-migrations.md)** for the workflow and the per-object results. In short: CHECKs, partial and expression indexes and grants are ignored by Prisma and survive; `NULLS NOT DISTINCT`, GIN indexes and generated columns survive **only if declared** in `schema.prisma`; HNSW indexes can't be declared (not needed for the MVP). Every member must **read each generated migration SQL before applying it**, and `npm run db:drift` must report no difference.

Prisma is used for **ordinary application queries**. These use raw SQL (`$queryRaw` with parameters, **never string concatenation**):
- Vector and hybrid search (in Python, via the `tutor_ai` role).
- Analytics aggregations (frequencies, planned vs actual, consistency by weekday).
- Recursive topic-tree queries (`WITH RECURSIVE`).
- Job claiming (`FOR UPDATE SKIP LOCKED`).

---

## 10. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **Private data only:** every row belongs to one student (no shared class subjects or PYQ banks). Is this acceptable for the MVP? *(Same as architecture.md Q2.)*
2. **One topic per chunk:** chunks get a single optional `topic_id`. A chunk spanning two topics is tagged with the more likely one. Good enough for the MVP?
3. **Question → topic:** each practice question updates mastery for **one** topic (`questions.topic_id`), while past-paper questions can map to **several** (`exam_question_topics`). This asymmetry is deliberate, because single-topic attribution keeps mastery updates simple and explainable. Agreed?
4. **Snapshot granularity:** progress snapshots are **daily per subject**. Is a per-topic daily snapshot needed for the "topic mastery progression" chart, or is `mastery_history` enough? (Recommendation: `mastery_history` is enough for per-topic charts.)
5. **Account deletion:** the design hard-deletes everything (rows plus files). Is any data retention needed for the academic evaluation of the project, for example anonymized evaluation datasets?
