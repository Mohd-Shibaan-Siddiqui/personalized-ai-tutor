# API Documentation

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). No endpoints exist yet.
> **Owners:** Member 2 (public Node API), Member 3 (internal Python API). Member 1 is the main consumer of the public API.
> **Related:** [architecture.md](architecture.md) (AD-2, AD-5, AD-7, AD-13) · [database-schema.md](database-schema.md) · [ai-architecture.md](ai-architecture.md)

---

## 1. How to use this document

This document has three parts:

1. **Conventions (§ 2–6)** that apply to every endpoint: auth, errors, data formats, pagination, jobs and streaming. These are **binding now**.
2. **The public API (§ 7)** that React calls on Node.
3. **The internal API (§ 8)** that Node calls on Python. This is the most important contract for parallel work, because it is the boundary between Member 2 and Member 3.

**Level of detail:** endpoints for **Phases 1–5** are specified **in full** (request, response, errors), because they are built first and everything depends on them. Endpoints for **Phases 6–10** are listed with their purpose and main fields. Their exact shapes are finalized at the start of each phase, through the change process in § 9.

**Source of truth:** once code exists, the **generated OpenAPI files** in `packages/contracts/` are authoritative, and this document explains the *why*. If the two disagree, fix one of them in the same PR.

---

## 2. General conventions

| Topic | Convention |
|---|---|
| Base URLs | Public: `/api/v1/…` (Node) · Internal: `/v1/…` (Python, not reachable from the browser) |
| Format | JSON (`application/json; charset=utf-8`). Uploads use `multipart/form-data`. Streams use `text/event-stream` |
| **Field names** | **camelCase** on the wire everywhere. Prisma maps the database's snake_case, and Pydantic models use `alias_generator=to_camel` with `populate_by_name=True` |
| IDs | UUID strings |
| **Instants** | ISO 8601 in UTC with `Z`, e.g. `"2026-12-05T14:30:00Z"` |
| **Calendar dates** | `"YYYY-MM-DD"`, interpreted in the **student's timezone** (e.g. `snapshotDate`, availability overrides) |
| Times of day | `"HH:mm"` (24 h), student's timezone (availability slots) |
| **Decimals** | **JSON numbers**, never strings. ⚠️ Prisma returns `Decimal` objects that serialize as strings by default, so Node converts them in the serialization layer. Mastery and scores are 0–1 numbers; the UI formats them as percentages |
| Enums | `UPPER_SNAKE_CASE` strings, identical to the database enums |
| Empty values | Optional fields that have no value are **omitted or `null`**. Clients must handle both |
| Forward compatibility | Clients **must ignore unknown fields**, so new fields can be added without a version change |
| Lists | Always wrapped in an object, `{ "items": [...] }`, never a bare array, so pagination or metadata can be added later |
| Request IDs | Every response has an `X-Request-Id` header. It is also in error bodies, and is forwarded to Python |

---

## 3. Authentication

### 3.1 Tokens

| Token | Lifetime | Where it lives | How it is sent |
|---|---|---|---|
| **Access token** (JWT, HS256) | 15 min | **Memory only** in the React app | `Authorization: Bearer <token>` |
| **Refresh token** (random 256-bit, opaque) | 7 days, rotated on every use | `httpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` cookie | Sent automatically to `/api/v1/auth/*` only |

JWT claims: `sub` (userId), `role`, `iat`, `exp`. The access token contains **no personal data** beyond the ID.

### 3.2 Client flow (Member 1)
1. When the app loads, call `POST /api/v1/auth/refresh`. If that succeeds, the user is logged in (this survives page reloads without storing tokens anywhere).
2. Attach the access token to every request.
3. On `401 TOKEN_EXPIRED`, call refresh **once** and retry the original request. If refresh fails, go to the login page.
4. Only **one refresh call at a time**: parallel requests wait for the same refresh promise. Two concurrent refreshes would trigger theft detection (database-schema `refresh_tokens.family_id`) and log the user out.

### 3.3 CSRF
The refresh cookie is `SameSite=Strict` and path-scoped. In addition, `/auth/refresh` and `/auth/logout` **check the `Origin` header** against the frontend origin. All other endpoints use the bearer token, which a cross-site request can't add, so they aren't exposed to CSRF.

---

## 4. Errors

### 4.1 Error body (Node and Python use the same shape)

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request body is invalid.",
    "details": [ { "path": "email", "message": "Invalid email address" } ],
    "requestId": "7f3c2a9e-…"
  }
}
```

`message` is safe to show to the user. `details` is optional. Internal error text and stack traces are **never** returned.

### 4.2 Error codes

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Zod/Pydantic validation failed. `details` lists the fields |
| 401 | `UNAUTHENTICATED` | Missing or invalid token |
| 401 | `TOKEN_EXPIRED` | Access token expired (the client should refresh) |
| 401 | `INVALID_CREDENTIALS` | Login failed. **The same message whether the email or the password was wrong** |
| 403 | `FORBIDDEN` | Role not allowed (admin endpoints only) |
| 404 | `NOT_FOUND` | Doesn't exist **or belongs to another user**. The two cases are indistinguishable on purpose |
| 409 | `CONFLICT` / `EMAIL_TAKEN` / `DUPLICATE_DOCUMENT` | Uniqueness conflicts. `DUPLICATE_DOCUMENT` includes `details.existingDocumentId` |
| 409 | `INVALID_STATE` | e.g. submitting an attempt that is already evaluated, confirming an already confirmed paper |
| 413 | `PAYLOAD_TOO_LARGE` | Upload larger than 25 MB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | File type not allowed (checked by magic bytes, not the file extension) |
| 422 | `BUSINESS_RULE` | Valid input that breaks a rule. A sub-code goes in `details.rule`, e.g. `PREREQUISITE_CYCLE`, `TOPIC_DEPTH_EXCEEDED`, `TOO_MANY_PAGES` |
| 429 | `RATE_LIMITED` | Includes a `Retry-After` header (seconds) |
| 503 | `AI_UNAVAILABLE` | Python service or model unreachable. The UI shows "Tutor is offline" |
| 503 | `AI_BUSY` | AI queue full. Includes `Retry-After` |
| 504 | `AI_TIMEOUT` | Python didn't answer in time |
| 500 | `INTERNAL` | Unexpected error (logged with the request ID) |
| 502 | `JOB_RESULT_INVALID` | A background job's stored result fails validation (e.g. a syllabus draft). The worker failed, not the request; details are only logged |

---

## 5. Lists, pagination and filtering

| List type | Style | Example |
|---|---|---|
| Small, bounded lists (subjects, topics, exams, documents) | Full list, no pagination | `GET /subjects/{id}/exams` → `{ "items": [...] }` |
| Growing lists (messages, attempts, activity, conversations) | **Cursor pagination** | `GET /conversations/{id}/messages?limit=30&cursor=…` → `{ "items": [...], "nextCursor": "…" \| null }` |

- `limit` defaults to 20, maximum 100. `cursor` is opaque (base64 of `createdAt` + `id`); clients never construct it.
- Cursor pagination stays stable while new items arrive, which offset pagination does not.
- Filters are query parameters named after fields (`?subjectId=…&status=READY`). Sorting uses fixed `sort` values per endpoint (e.g. `sort=-createdAt`).

---

## 6. Long-running work and streaming

### 6.1 Jobs (architecture AD-5)

Any operation that may take more than about 30 seconds returns **`202 Accepted`** with a job reference:

```json
{ "jobId": "5b1e…", "status": "PENDING" }
```

and the client polls:

`GET /api/v1/jobs/{jobId}` →
```json
{
  "id": "5b1e…",
  "type": "DOCUMENT_INGEST",
  "status": "RUNNING",
  "progress": 45,
  "errorMessage": null,
  "createdAt": "2026-12-05T10:00:00Z",
  "finishedAt": null,
  "links": { "resource": "/api/v1/documents/9c2d…" }
}
```

- Poll every **2 s** for the first 20 s, then every **5 s**. Stop at `SUCCEEDED`, `FAILED` or `CANCELLED`.
- `links.resource` points to what the job produced or updated. Clients fetch it after success.
- `POST /api/v1/jobs/{jobId}/cancel` → `202`. The worker stops at the next step boundary.
- Job **results are never returned raw** to the client. Node exposes them through the relevant resource (e.g. the syllabus **draft** endpoint).

### 6.2 Server-Sent Events (architecture AD-7)

Used for tutor answers, lesson turns and hints. The client sends a **POST** with `Accept: text/event-stream` and reads the stream with `fetch`. (`EventSource` can't send POST bodies or auth headers.)

**Event types (Node → browser):**

```
event: meta
data: {"conversationId":"…","userMessageId":"…","assistantMessageId":"…"}

event: token
data: {"text":"Third Normal Form "}

event: token
data: {"text":"(3NF) requires that…"}

event: done
data: {"assistantMessageId":"…","grounding":"DOCUMENT","citations":[…],"diagram":null,"lesson":{…}}

event: error
data: {"code":"AI_TIMEOUT","message":"The tutor took too long to respond.","requestId":"…"}
```

| Rule | Detail |
|---|---|
| Order | Exactly one `meta`, then zero or more `token`s, then exactly one `done` **or** one `error` |
| Heartbeat | An SSE comment (`: keep-alive`) every 15 s, so proxies don't close idle connections |
| Rendering | Accumulate `token.text` and render as Markdown (no raw HTML). Show citations and the grounding label only after `done` |
| Cancel | The client aborts the fetch. Node aborts its request to Python, and Python cancels the Ollama generation (freeing the model for the next request) |
| Persistence | Node saves the user message **before** streaming starts. The assistant message is saved **at `done`**. If cancelled or failed mid-stream, the partial text is saved with `interrupted = true` |
| Errors before the stream starts | Normal JSON error + HTTP status (e.g. `404`, `429`). After `meta` is sent, errors arrive as an `error` event |

---

## 7. Public API (React → Node)

**Auth column:** 🔓 public · 🔒 requires access token. Every 🔒 endpoint only ever touches the current user's data (404 for anything else).

### 7.1 Auth: Phase 1 (full detail)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/register` | 🔓 | Create account + profile |
| POST | `/auth/login` | 🔓 | Log in |
| POST | `/auth/refresh` | 🍪 | Rotate refresh token, get new access token |
| POST | `/auth/logout` | 🍪 | Revoke the refresh-token family, clear the cookie |
| GET | `/auth/me` | 🔒 | Current user + profile + onboarding state |

**`POST /auth/register`**
```json
// request
{ "email": "student@example.com", "password": "correct-horse-battery", "fullName": "Asha Rao" }
// 201 response (+ Set-Cookie: refresh token)
{
  "user": { "id": "…", "email": "student@example.com", "role": "STUDENT" },
  "accessToken": "eyJ…",
  "onboardingCompleted": false
}
```
Validation: email ≤ 254 characters, lowercased · **password 10–64 characters** (bcrypt only uses the first 72 *bytes*; 64 characters keeps multi-byte input safely under that) · fullName 1–120.
Errors: `400 VALIDATION_FAILED`, `409 EMAIL_TAKEN`, `429 RATE_LIMITED`.
*`EMAIL_TAKEN` does reveal that an account exists. This is accepted for the MVP (there is no email verification flow), and the endpoint is rate-limited.*

**`POST /auth/login`**: request `{ email, password }` → 200 with the same shape as register. Errors: `401 INVALID_CREDENTIALS`, `429`.

**`POST /auth/refresh`**: no body → 200 `{ accessToken }` + rotated cookie. Errors: `401 UNAUTHENTICATED` (missing, expired, revoked or reused token; reuse revokes the whole family).

**`GET /auth/me`** → `{ user, profile, onboardingCompleted }`.

### 7.2 Profile and onboarding: Phase 1 (full detail)

| Method | Path | Purpose |
|---|---|---|
| GET | `/profile` | Read profile |
| PUT | `/profile` | Update profile (full replacement of editable fields) |
| POST | `/profile/onboarding/complete` | Mark onboarding finished (validates the required pieces exist) |

**Profile shape** (also the `PUT` body, minus read-only fields):
```json
{
  "fullName": "Asha Rao",
  "institution": "XYZ Institute of Technology",
  "degreeProgram": "B.Tech CSE",
  "timezone": "Asia/Kolkata",
  "explanationLanguage": "en",
  "defaultExplanationLevel": "BEGINNER",
  "preferredSessionMinutes": 45,
  "breakMinutes": 10,
  "maxDailyStudyMinutes": 240,
  "onboardingCompletedAt": null
}
```
Validation: `timezone` must be a valid IANA zone · numeric ranges as in database-schema § 5A.
`/profile/onboarding/complete` returns `422 BUSINESS_RULE` (`details.rule = ONBOARDING_INCOMPLETE`) until the minimum setup exists: the profile's `degreeProgram`, an **active course**, and **≥ 1 subject in it**. `details.missing` lists what is absent, in this order: `degreeProgram`, `activeCourse`, `subjects` (no active course → both `activeCourse` and `subjects`; an inactive course doesn't count). (Availability becomes required in Phase 9.) Implemented in Phase 2 step 4. Calling it again after completion returns the profile unchanged.

### 7.3 Academic structure: Phase 2 (full detail)

| Method | Path | Purpose |
|---|---|---|
| GET / POST | `/courses` | List / create a course (term) |
| PATCH / DELETE | `/courses/{id}` | Update / delete (cascades) |
| GET / POST | `/courses/{courseId}/subjects` | List / create subjects |
| GET / PATCH / DELETE | `/subjects/{id}` | Subject detail / update / delete |
| GET | `/subjects/{id}/syllabus` | **Full topic tree** (units → topics → subtopics) |
| POST | `/subjects/{id}/units` | Create a unit |
| PATCH / DELETE | `/units/{id}` | Update / delete a unit (its topics become unit-less, not deleted) |
| POST | `/subjects/{id}/topics` | Create a topic |
| PATCH / DELETE | `/topics/{id}` | Update / delete (cascades to subtopics) |
| POST | `/topics/reorder` | Reorder siblings: `{ orderedIds[] }`, exactly one complete sibling group (same parent, or top-level in the same unit) |
| GET | `/subjects/{id}/prerequisite-graph` | Nodes + edges for React Flow |
| POST | `/topics/{id}/prerequisites` | Add an edge `{ prerequisiteTopicId, strength }` |
| PATCH / DELETE | `/topics/{id}/prerequisites/{prerequisiteTopicId}` | Confirm an AI suggestion (`{ confirmed: true }`: `source → AI_CONFIRMED`), change `strength`, remove |
| POST | `/subjects/{id}/syllabus/extract` | `{ documentId }` → **202 job** (`SYLLABUS_EXTRACTION`) |
| GET | `/subjects/{id}/syllabus/draft?jobId=…` | Draft tree from the job, for review |
| POST | `/subjects/{id}/syllabus/confirm` | Save the reviewed tree: `{ jobId, mode: "REPLACE" \| "MERGE", tree }` |
| GET / POST | `/subjects/{id}/exams` | Upcoming exams |
| PATCH / DELETE | `/exams/{id}` | Update / delete an exam |

**Syllabus tree** (used by `GET /syllabus`, the draft and confirm):
```json
{
  "subjectId": "…",
  "units": [
    {
      "id": "…", "unitNumber": 3, "title": "Relational Database Design",
      "topics": [
        {
          "id": "…", "title": "Normalization", "position": 0,
          "learningObjectives": ["Explain why normalization is needed"],
          "estimatedMinutes": 60, "difficulty": 3, "syllabusWeight": 1.0, "source": "EXTRACTED",
          "children": [
            { "id": "…", "title": "1NF", "position": 0, "children": [] },
            { "id": "…", "title": "2NF", "position": 1, "children": [] }
          ]
        }
      ]
    }
  ],
  "topicsWithoutUnit": []
}
```
In **drafts**, `id`s are temporary (`"tmp-1"`) and prerequisites appear as `suggestedPrerequisites: [{ "fromTempId", "toTempId", "strength" }]`. On confirm, Node assigns real IDs and stores the prerequisite suggestions as `AI_SUGGESTED`.
`MERGE` matches existing topics by `normalizedTitle` under the same parent, so a re-uploaded syllabus doesn't duplicate topics or lose mastery data.

**Syllabus import, as implemented (Phase 2 step 7):**
- **Extract** `{ documentId }`: the document must be the student's `SYLLABUS` document of this subject (`422` `NOT_A_SYLLABUS`, `DOCUMENT_IN_OTHER_SUBJECT`; someone else's → `404`). Answers `202` with the job (§ 6.1) and `Location: /api/v1/jobs/{id}`. While a job for the same document is `PENDING` or `RUNNING`, that job is returned instead of a new one. The payload carries the subject's current topic titles (≤ 2000) for the worker.
- **Draft** `?jobId=`: the job must be this student's `SYLLABUS_EXTRACTION` job for this subject, else `404`. `409 INVALID_STATE` with `details.status` while it is `PENDING`/`RUNNING`, or when `FAILED`/`CANCELLED`; also `409` once the draft was saved (`details.finalizedAt`). The stored result is parsed with Zod and checked with the same tree rules as confirm; if it fails → `502 JOB_RESULT_INVALID`. Response: the draft (§ 8.4 shape) plus `jobId`, `subjectId`, `documentId`.
- **Confirm** `{ jobId, mode, tree: { units, topicsWithoutUnit, suggestedPrerequisites } }`. IDs are the draft's `tmp-N`, or `new-N` for units and topics added during review. The tree is the **complete** result: an omitted topic field means empty or default. Depth is limited by the schema (4 levels; deeper → `400` with the field path). Body limit **1 MB** (other endpoints 100 kB). `422` rules, checked before anything is written: `TOO_MANY_TOPICS` (> 500), `DUPLICATE_TEMP_ID`, `DUPLICATE_UNIT_NUMBER`, `DUPLICATE_SIBLING_TITLE` (`details.tempIds`; top-level titles across the whole subject), `UNKNOWN_TEMP_ID` (a suggestion naming no topic of the tree), `PREREQUISITE_ANCESTOR`, and `PREREQUISITE_CYCLE` (counting all the student's existing links; `details.path` uses temporary IDs for topics of the tree). **`REPLACE` only into a subject without units and topics** (`SYLLABUS_NOT_EMPTY`, `details.units`, `details.topics`); nothing a student built is deleted by an import.
- **MERGE:** units match by `unitNumber` (a matched unit keeps its ID and title); topics match by normalized title under the same parent (top level: anywhere in the subject). Matched topics keep their ID and place; their fields are refreshed from the tree only while their `source` is `EXTRACTED`. New topics go after the existing ones of their group. Provenance of stored topics: `EXTRACTED` if unchanged from the draft, `EXTRACTED_EDITED` if the student changed a field during review, `MANUAL` if added during review. Kept suggestions are stored as `AI_SUGGESTED` (a link that already exists is left as it is). Units created get `sourceDocumentId`. The job's `finalized_at` is set in the same transaction (under the student's structure lock), so a draft is saved once; a second confirm → `409`.
- Response: `{ syllabus, notInNewSyllabus: [{ id, title }], summary: { unitsAdded, topicsAdded, topicsMatched, prerequisitesAdded } }`. `notInNewSyllabus` lists existing topics the tree didn't contain (the top of each such subtree only); they are kept.

**Business-rule errors** (`422`): `PREREQUISITE_CYCLE` (`details.path`: the loop as `[{ id, title }]`, first = last), `PREREQUISITE_ANCESTOR` (a topic and its own subtopic), `TOPIC_DEPTH_EXCEEDED` (`details.maxDepth` = 3), `PARENT_IN_OTHER_SUBJECT`, `PARENT_IS_DESCENDANT` (moving a topic under its own subtopic), `UNIT_NOT_IN_SUBJECT`, `DUPLICATE_SIBLING_TITLE` (`details.existingTopicId`), `NOT_ONE_SIBLING_GROUP` (reorder; `details.unexpected`, `details.missing`).

**Exam body:** `{ title, examType, startsAt, durationMinutes?, totalMarks?, unitIds: [] }` (an empty `unitIds` means the whole subject).

### 7.4 Documents and jobs: Phase 3 (full detail)

> **Implemented in Phase 2 (step 5), a subset:** `POST /documents` (**`docType = SYLLABUS` only, `subjectId` required, answers `201` with `jobId: null`**), `GET /documents/{id}`, `GET /documents/{id}/file`, `DELETE /documents/{id}`, `GET /jobs/{id}`, `POST /jobs/{id}/cancel`. The list, `PATCH`, `reprocess` and the other document types arrive in Phase 3 (changelog § 11).

| Method | Path | Purpose |
|---|---|---|
| POST | `/documents` | Upload (multipart) → **202** |
| GET | `/documents` | List · filters `subjectId`, `docType`, `status` |
| GET | `/documents/{id}` | Detail incl. processing status/progress |
| GET | `/documents/{id}/file` | Download / view the original file |
| PATCH | `/documents/{id}` | `{ title?, subjectId?, docType? }` (changing `subjectId` also updates chunks) |
| DELETE | `/documents/{id}` | Delete row, chunks and file → `204` |
| POST | `/documents/{id}/reprocess` | Re-run ingestion → **202** |
| GET | `/jobs/{id}` | Job status (§ 6.1) |
| POST | `/jobs/{id}/cancel` | Cancel |

**`POST /documents`** (multipart fields): `file` (required) · `docType` (required) · `subjectId` (optional) · `title` (optional, defaults to the filename without extension).
```json
// 202 response
{
  "document": {
    "id": "9c2d…", "title": "DBMS Unit 3 Notes", "docType": "LECTURE_NOTES",
    "subjectId": "…", "mimeType": "application/pdf", "sizeBytes": 2483112,
    "status": "QUEUED", "pageCount": null, "extractionMethod": null,
    "createdAt": "2026-12-05T10:00:00Z"
  },
  "jobId": "5b1e…"
}
```
Allowed types: PDF, PPTX, TXT, MD (plus JPG/PNG from Phase 7 if approved). Errors: `413`, `415`, `409 DUPLICATE_DOCUMENT` (same file already uploaded; `details.existingDocumentId`), `422 TOO_MANY_PAGES` (raised by the job, visible as a `FAILED` job with that message).

**`GET /documents/{id}/file`**: streams the stored file with `Content-Type` from the verified MIME type, `Content-Disposition: inline; filename="<sanitized original name>"`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`. Citation links use `…/file#page=12`, which the frontend's PDF viewer handles. **`storage_key` never appears in any response.**

### 7.5 Tutor (Learn From Scratch and Doubt Solver): Phases 4–5 (full detail)

| Method | Path | Purpose |
|---|---|---|
| POST | `/conversations` | Start a lesson, doubt session or revision chat |
| GET | `/conversations` | List (cursor) · filters `kind`, `subjectId`, `topicId`, `status` |
| GET | `/conversations/{id}` | Detail incl. lesson state summary |
| PATCH | `/conversations/{id}` | `{ tutoringMode?, explanationLevel?, status?, title? }` |
| GET | `/conversations/{id}/messages` | Messages (cursor, newest first) |
| POST | `/conversations/{id}/messages` | **SSE.** Send a message or a lesson action |
| POST | `/messages/{id}/feedback` | `{ feedback: "HELPFUL" \| "NOT_HELPFUL" \| "INCORRECT" \| "DIAGRAM_WRONG" }` |
| POST | `/topics/{id}/diagrams` | Generate a standalone diagram `{ diagramType }` → `{ diagram, mermaid }` |

**`POST /conversations`**
```json
{ "kind": "LESSON", "subjectId": "…", "topicId": "…", "tutoringMode": "FROM_SCRATCH", "explanationLevel": "BEGINNER" }
```
`topicId` is required for `LESSON`. `explanationLevel` defaults to the profile's default.

**`POST /conversations/{id}/messages`** (SSE response, § 6.2):
```json
{ "content": "I don't get why 2NF isn't enough", "action": null }
```
or, for lesson quick-action buttons, `{ "content": null, "action": "CONTINUE" }`. Actions: `CONTINUE`, `EXPLAIN_SIMPLER`, `ANOTHER_EXAMPLE`, `SHOW_DIAGRAM`, `CHECK_MY_UNDERSTANDING`, `SKIP_TO_PRACTICE`.
At least one of `content` / `action` is required. `content` is ≤ 4,000 characters.

**`done` event payload:**
```json
{
  "assistantMessageId": "…",
  "grounding": "MIXED",
  "citations": [
    { "sourceId": "S1", "documentId": "…", "documentTitle": "DBMS Unit 3 Notes",
      "pageStart": 12, "pageEnd": 13, "excerpt": "A relation is in 3NF if…" }
  ],
  "diagram": null,
  "lesson": {
    "step": 4,
    "stepLabel": "Detailed explanation",
    "explanationLevel": "BEGINNER",
    "pendingCheck": { "question": "Which dependency does 3NF remove?", "answerType": "SHORT_TEXT" },
    "lastJudgment": { "verdict": "PARTIAL", "feedback": "Close: you described partial dependency." },
    "suggestions": ["EXPLAIN_SIMPLER", "ANOTHER_EXAMPLE"]
  }
}
```
`lesson` is present only for `LESSON` conversations. **The expected answer to `pendingCheck` stays on the server.**

**Message shape** (from `GET …/messages`): `{ id, role, content, lessonStep, grounding, citations, diagram, feedback, interrupted, createdAt }`.

**Diagram shape (`DiagramSpec`, version 1)**, rendered by the frontend:
```json
{
  "version": 1,
  "type": "flowchart",
  "title": "Normalization steps",
  "nodes": [ { "id": "n1", "label": "Unnormalized relation" }, { "id": "n2", "label": "Remove repeating groups → 1NF" } ],
  "edges": [ { "from": "n1", "to": "n2", "label": null } ],
  "mermaid": "flowchart TD\n  n1[\"Unnormalized relation\"] --> n2[\"Remove repeating groups → 1NF\"]"
}
```
Type-specific variants (`er_diagram`: `entities[]` + `relationships[]`; `comparison_table`: `columns[]` + `rows[]`; `chart`: `chartType` + `series[]`) are defined in `packages/contracts`. **The frontend renders `mermaid` only from this field, which was compiled by code, and with `securityLevel: 'strict'`** (ai-architecture § 7).

### 7.6 Assessments (Study & Practice): Phase 5 (full detail)

| Method | Path | Purpose |
|---|---|---|
| POST | `/assessments/generate` | Generate a quiz → **202 job** |
| GET | `/assessments` | List (cursor) · filters `subjectId`, `kind`, `status` |
| GET | `/assessments/{id}` | Questions **without** answer keys or rubrics |
| POST | `/assessments/{id}/attempts` | Start an attempt |
| PUT | `/attempts/{id}/answers/{questionId}` | Save an answer (autosave, idempotent) |
| POST | `/attempts/{id}/answers/{questionId}/hint` | **SSE.** Next hint on the ladder (increments `hintsUsed`) |
| POST | `/attempts/{id}/submit` | Submit → 200 or **202** |
| GET | `/attempts/{id}` | Attempt with results (keys and explanations visible **after** submission) |
| POST | `/answers/{id}/dispute` | `{ reason, proposedMarks? }` |
| POST | `/questions/{id}/flag` | `{ reason }` → question becomes `FLAGGED` |

**`POST /assessments/generate`**
```json
{
  "subjectId": "…",
  "topicIds": ["…"],
  "kind": "PRACTICE_SET",
  "questionCount": 5,
  "questionTypes": ["MCQ_SINGLE", "SHORT_ANSWER", "DESCRIPTIVE"],
  "difficulty": "AUTO"
}
```
`difficulty`: `"AUTO"` (from mastery, knowledge model § 10) or 1–5. `questionCount` 1–20.
Response `202 { assessmentId, jobId }`. The assessment's `status` goes `GENERATING → READY` (or `FAILED`). **A single-question practice evaluation is simply a 1-question assessment.** There is no separate "evaluate my answer" endpoint, so every answer goes through the same evidence path into mastery.

**`GET /assessments/{id}`** (before submission):
```json
{
  "id": "…", "kind": "PRACTICE_SET", "status": "READY", "title": "Practice: 3NF",
  "questions": [
    { "id": "q1", "position": 1, "questionType": "MCQ_SINGLE", "stem": "Which dependency…",
      "options": [ { "id": "a", "text": "Partial" }, { "id": "b", "text": "Transitive" } ],
      "marks": 1, "difficulty": 2, "source": "AI_GENERATED", "topicId": "…" }
  ]
}
```
`answerKey`, `rubric` and `explanation` are **absent** until the attempt is submitted. Questions with `source: "PROBABLE_PRACTICE"` carry `reason` and `evidence` (Exam Intelligence § 8.3).

**`PUT /attempts/{id}/answers/{questionId}`**
```json
{ "response": { "selectedOptionIds": ["b"] }, "timeSpentSeconds": 42, "selfConfidence": 4 }
```
`response` by type: MCQ `{ selectedOptionIds }` · TRUE_FALSE `{ value: true }` · NUMERICAL `{ value: 12.5, unit?: "ms" }` · SHORT/DESCRIPTIVE `{ text }` (≤ 10,000 characters). Returns `409 INVALID_STATE` after submission.

**`POST /attempts/{id}/submit`**: no body.
- All questions objective → `200` with full results.
- Any descriptive or short answers → `202 { status: "EVALUATING", jobId, objectiveResults: [...] }`. Poll the job, then `GET /attempts/{id}`.
- **Idempotent:** submitting again returns the current state, never double-counts evidence.

**`GET /attempts/{id}`** (after evaluation):
```json
{
  "id": "…", "status": "EVALUATED", "score": 7.5, "maxScore": 10,
  "answers": [
    { "questionId": "q3", "marksAwarded": 3.5, "maxMarks": 5, "isCorrect": null,
      "evaluationMethod": "AI_RUBRIC", "aiEstimated": true,
      "evaluation": {
        "rubric": [ { "point": "Defines transitive dependency", "verdict": "PRESENT", "awarded": 2, "max": 2 } ],
        "missingPoints": ["Example decomposition"], "terminologyIssues": [],
        "feedback": "Good definition; add a worked example.", "suggestions": ["…"]
      },
      "explanation": "…", "answerKey": { "modelAnswer": "…" }
    }
  ],
  "masteryChanges": [ { "topicId": "…", "topicTitle": "3NF", "old": 0.35, "new": 0.58 } ],
  "misconceptions": [ { "id": "…", "label": "Confuses partial and transitive dependency", "isNew": false } ]
}
```

### 7.7 Later phases: endpoint outline (shapes finalized at the start of each phase)

**Knowledge (Phase 6)**: see [student-knowledge-model.md § 10](student-knowledge-model.md#10-how-each-module-uses-the-model)

| Method | Path | Purpose |
|---|---|---|
| GET | `/knowledge/subjects/{id}/summary` | Coverage vs assessed mastery, per unit |
| GET | `/knowledge/topics/{id}` | Topic state (mastery, certainty, status, prerequisites, misconceptions, next review) |
| GET | `/knowledge/topics/{id}/history` | `mastery_history` for charts |
| GET | `/knowledge/weak-topics?subjectId&limit` | Weak topics with reasons |
| GET | `/knowledge/recommendations?subjectId` | Recommendations with code-written reasons |
| PUT | `/knowledge/topics/{id}/self-confidence` | `{ value: 1-5 }` |
| PUT | `/knowledge/topics/{id}/covered` | `{ covered: true \| false }` (manual "mark as studied") |

**Exam Intelligence (Phases 7–8)**: see [03-exam-intelligence.md § 13](modules/03-exam-intelligence.md#13-api-outline-full-contracts-in-api-documentationmd)
`POST /exam-papers` · `GET /exam-papers/{id}/draft` · `POST /exam-papers/{id}/confirm` · `PATCH /exam-papers/{id}` · `GET /subjects/{id}/pyq-report` · `GET /subjects/{id}/priorities?examId` · `GET/PUT /teachers/{id}/profile` · `POST /subjects/{id}/probable-questions` · `POST /exam-answers` · `POST /revision-sessions`

**Planner (Phase 9)**: see [04-study-planner.md § 13](modules/04-study-planner.md#13-api-outline-full-contracts-in-api-documentationmd)
`GET /planner/today` · `GET /planner/schedule?from&to` · `POST /planner/rebuild` · `GET /planner/feasibility` · `PATCH /planner/blocks/{id}` · `POST /planner/blocks/{id}/start` · `POST /sessions/{id}/stop` · `GET/POST/PATCH /planner/tasks` · `GET/PUT /availability`

**Analytics (Phase 10)**: `GET /analytics/progress?subjectId&from&to` · `GET /analytics/consistency` · `GET /analytics/activity` (cursor)

### 7.8 Rate limits (per user unless stated)

| Scope | Limit |
|---|---|
| `/auth/login`, `/auth/register` | 10 / 15 min **per IP + email** |
| `/auth/refresh` | 30 / 15 min |
| SSE tutor endpoints | 20 / min. **Max 1 concurrent stream per user** (a second stream returns `429`) |
| Generation endpoints (quiz, diagrams, materials, probable questions) | 30 / hour |
| Uploads | 30 / hour, 500 MB / day |
| Everything else | 300 / min |

In-memory store (single Node instance, architecture § 8).

---

## 8. Internal API (Node → Python)

### 8.1 Rules for every internal call

| Rule | Detail |
|---|---|
| Auth | Header `X-Internal-Token: <shared secret>`. Missing or wrong → `401`. Python binds to localhost or the internal network only |
| Tracing | Node forwards `X-Request-Id`, and Python logs it |
| Identity | `userId` (and `subjectId` where relevant) are **in the body**, set by Node. Python **trusts them and never accepts them from anywhere else** |
| Timeouts (Node side) | Sync calls 120 s · streams: 30 s to the first token, 60 s maximum gap between tokens · analytics 30 s |
| Retries (Node side) | **None** for generation (costly, not idempotent) · **1 retry** for pure analytics on connection errors |
| Busy model | Python returns `503 { code: "AI_BUSY" }` with `Retry-After: 10` if more than `MAX_INTERACTIVE_QUEUE` (default 3) interactive requests are already waiting. Node passes it through |
| Errors | Same error body as § 4.1. Python codes: `MODEL_UNAVAILABLE` (503), `AI_BUSY` (503), `MODEL_OUTPUT_INVALID` (**502**: still invalid after the retry; the model, not the caller, failed), `INPUT_TOO_LARGE`, `VALIDATION_FAILED` (400), `NOT_FOUND`, `INTERNAL` (500) |
| Mock mode | With `AI_MODE=mock`, **every endpoint returns realistic fixed data of the same shape**, quickly and without loading models (AD-13) |
| Versioning | Path prefix `/v1`. The `promptVersion` and `model` used are returned in every generation response |

### 8.2 Shared objects

**`StudentContext`**: built by Node's knowledge module (ai-architecture § 6.4):
```json
{
  "explanationLevel": "BEGINNER", "language": "en", "mode": "FROM_SCRATCH",
  "topic": { "id": "…", "title": "Third Normal Form", "objectives": ["…"] },
  "topicMastery": { "mastery": 0.35, "certainty": "LOW" },
  "prerequisites": [ { "id": "…", "title": "Functional Dependencies", "mastery": 0.71 } ],
  "knownMisconceptions": [ "Confuses partial and transitive dependency" ]
}
```

**`Citation`**: `{ sourceId, chunkId, documentId, documentTitle, pageStart, pageEnd, excerpt }` (excerpt ≤ 300 characters).

**`GenerationInfo`**: `{ model, promptVersion, latencyMs, usage: { promptTokens, completionTokens } }`, included in every generation response and stored by Node.

### 8.3 Endpoints

**`POST /v1/rag/answer`**: SSE (doubts)
```json
{
  "userId": "…", "subjectId": "…",
  "question": "Why is BCNF stricter than 3NF?",
  "history": [ { "role": "USER", "content": "…" }, { "role": "ASSISTANT", "content": "…" } ],
  "mode": "DIRECT",
  "studentContext": { "…": "…" },
  "filters": { "topicId": null, "docTypes": null },
  "options": { "maxSources": 5 }
}
```
SSE events: `token { text }` … then `done { answer, grounding, citations[], generation: GenerationInfo }`. Node renames and relays them to the browser (§ 6.2).

**`POST /v1/tutor/lesson-turn`**: SSE (Learn From Scratch)
```json
{
  "userId": "…", "subjectId": "…",
  "studentContext": { "…": "…" },
  "lessonState": { "step": 4, "subConceptIndex": 1, "reExplainCount": 0, "coveredSubConcepts": ["…"] },
  "pendingCheck": { "question": "…", "expectedAnswer": "…" },
  "studentReply": "transitive?",
  "action": null,
  "history": [ ]
}
```
`done` payload:
```json
{
  "content": "…full markdown…",
  "judgment": { "verdict": "PARTIAL", "confidence": 0.7, "misconceptionLabels": ["…"], "feedback": "…" },
  "newCheck": { "question": "…", "expectedAnswer": "…", "answerType": "SHORT_TEXT" },
  "proposedNextStep": 4,
  "subConcepts": ["Definition", "Transitive dependency", "Decomposition"],
  "diagram": null,
  "grounding": "DOCUMENT", "citations": [ ], "generation": { }
}
```
**Python proposes, Node decides** (ai-architecture § 6.3): Node applies its adaptation rules to `judgment`, updates `lessonState`, and **removes `expectedAnswer` before anything reaches the browser**.

**`POST /v1/tutor/hint`**: SSE · body `{ userId, subjectId, question: { stem, type, answerKey, rubric }, studentAnswerSoFar, hintLevel: 1-3, studentContext }` → `done { hint, revealsSolution: boolean, generation }`.

**`POST /v1/diagrams`**: sync
```json
{ "userId": "…", "subjectId": "…", "topic": { "id": "…", "title": "…", "objectives": [] },
  "diagramType": "flowchart", "explanationLevel": "BEGINNER", "useRetrieval": true }
```
→ `{ "diagram": DiagramSpec, "warnings": ["possibly off-topic"], "generation": {} }`, or `502 MODEL_OUTPUT_INVALID` if validation still fails after the retry (the UI then shows no diagram).

**`POST /v1/quiz/generate`**: sync for ≤ 5 questions, otherwise run as a job (same payload)
```json
{
  "userId": "…", "subjectId": "…",
  "topics": [ { "id": "…", "title": "3NF", "objectives": ["…"] } ],
  "count": 5,
  "questionTypes": ["MCQ_SINGLE", "DESCRIPTIVE"],
  "difficulty": { "target": 2, "spread": 1 },
  "mode": "PRACTICE",
  "styleExamples": [ { "text": "…", "marks": 10, "type": "LONG_THEORY", "year": 2024 } ],
  "teacherStyle": null,
  "existingStems": ["…"]
}
```
→
```json
{
  "questions": [
    { "topicId": "…", "questionType": "MCQ_SINGLE", "stem": "…",
      "options": [ { "id": "a", "text": "…" } ], "answerKey": { "correctOptionIds": ["b"] },
      "rubric": null, "explanation": "…", "difficulty": 2, "marks": 1,
      "checks": { "passed": true, "notes": [] } }
  ],
  "rejected": [ { "reason": "NUMERIC_ANSWER_MISMATCH" } ],
  "generation": { }
}
```
`mode: "PROBABLE"` (Exam Intelligence) requires `styleExamples` and returns the same shape. **Node** attaches the reasons and evidence (§ 8.3 of the module doc); Python never writes them.

**`POST /v1/evaluate/answer`**: sync (one answer; batches run as `ANSWER_EVALUATION` jobs with an array of these)
```json
{
  "userId": "…", "subjectId": "…",
  "question": { "stem": "…", "questionType": "DESCRIPTIVE", "marks": 5,
                "rubric": [ { "point": "…", "marks": 2, "required": true } ], "modelAnswer": "…" },
  "studentAnswer": "…",
  "topic": { "id": "…", "title": "…" },
  "knownMisconceptions": ["…"]
}
```
→
```json
{
  "points": [ { "index": 0, "verdict": "PRESENT", "quote": "…", "quoteVerified": true, "awarded": 2, "max": 2 } ],
  "marksAwarded": 3.5,
  "feedback": { "summary": "…", "missingPoints": [], "terminologyIssues": [], "suggestions": [] },
  "misconceptions": [ { "label": "…", "isNew": false } ],
  "confidence": 0.78,
  "generation": { }
}
```
`marksAwarded` is computed by **code** from the point verdicts. Node checks that `0 ≤ marksAwarded ≤ marks` before saving.

**`POST /v1/materials/generate`**: sync / job · `{ userId, subjectId, kind, topic, marks?, teacherStyle?, explanationLevel }` → `{ title, content: { sections: [ { heading, markdown, diagram? } ] }, grounding, citations[], generation }`.

**`POST /v1/analytics/pyq-report`**, **`/v1/analytics/priority`**, **`/v1/analytics/clusters`**: **pure functions**, with no database access and no LLM except cluster labels. Inputs are the confirmed papers, questions (with topics, marks, choice groups), topics, units, emphasis signals and weights, exactly as defined in [03-exam-intelligence.md § 4–6](modules/03-exam-intelligence.md#4-counting-rules-the-foundation-of-every-statistic). Outputs are the report and the scores **with components and evidence**. Each output includes `algorithmVersion`.

**`GET /health`** → `{ status: "ok" | "degraded", mode: "live" | "mock", model: { name, available, loaded }, embeddings: { loaded }, database: "ok" | "error" | "skipped", queue: { interactive: 0, background: 2 } }`. `available` = Ollama answers and has the model; `loaded` = it is in memory now (false while the startup warm-up runs). `database` is `"skipped"` until Phase 3 gives Python a database connection. **HTTP 503 when the model is unavailable** in live mode, otherwise 200. Like every route, it needs `X-Internal-Token`. Implemented in Phase 1 step 7; the exact schema is `AiHealth` in `packages/contracts`.

### 8.4 Job payloads and results (stored in `processing_jobs`)

| Job type | `payload` (written by Node) | `result` (written by Python) |
|---|---|---|
| `DOCUMENT_INGEST` | `{ documentId, storageKey, mimeType, userId, subjectId, docType, topics: [{ id, title, objectives }] }` | `{ pageCount, chunkCount, extractionMethod, ocrPages: [], warnings: [] }` |
| `SYLLABUS_EXTRACTION` | `{ documentId, subjectId, existingTopics: [{ title }] }` (the job's `document_id` = `documentId`) | **Draft tree** `{ units: [{ id, unitNumber, title, topics }], topicsWithoutUnit, suggestedPrerequisites: [{ fromTempId, toTempId, strength }], warnings: [{ code, message, tempId? }], extraction: { method: "RULES" \| "LLM", model, promptVersion, pageCount } }`. Topics as in § 7.3 (`id` = `"tmp-<n>"`, unique across units and topics; `source: "EXTRACTED"`). `fromTempId` is learned **before** `toTempId`. Example: `packages/contracts/fixtures/syllabus-draft.json` (written by Python's tests) |
| `PYQ_EXTRACTION` | `{ documentId, subjectId, topics: [...], units: [...] }` | **Draft paper** `{ metadata: { year, term, examType, totalMarks, durationMinutes }, questions: [ { tempId, label, parentTempId, text, marks, choiceGroup, questionType, difficulty, requiresDiagram, topics: [ { topicId, isPrimary, confidence } ], pageNumber } ], checks: [ { rule, severity, message } ] }` |
| `TEACHER_MATERIAL_ANALYSIS` | `{ documentId, teacherProfileId, materialType, topics: [...] }` | `{ questionTypeShares: {...}, extractedQuestions: [...], warnings: [] }` (Node computes topic-emphasis shares from chunks with SQL) |
| `ANSWER_EVALUATION` | `{ attemptId, items: [ <evaluate/answer request> ] }` | `{ items: [ <evaluate/answer response> ] }` → finalized by Node (mastery update in a transaction) |
| `MATERIAL_GENERATION` | `<materials/generate request>` or a batch of them | `{ items: [ <materials/generate response> ] }` → stored by Node in `generated_materials` |

Payloads include **everything Python needs**, because Python can't read business tables (architecture AD-4).

**Failed jobs** (Phase 2 step 6): `error_message` is always safe to show. A permanent failure also stores `result = { "error": { "code", "message" } }`, so Node can react to the code: `SCANNED_SYLLABUS_NOT_SUPPORTED_YET` (offer to build the tree by hand), `ENCRYPTED_PDF`, `TOO_MANY_PAGES` (> 300), `NOT_A_PDF`, `NOT_UTF8_TEXT`, `DAMAGED_PDF`, `NO_TEXT`, `FILE_MISSING`, `FILE_TOO_LARGE`, `DOCUMENT_NOT_FOUND` (missing, or not the job owner's), `NOT_A_SYLLABUS`, `SUBJECT_CHANGED` (the document's subject differs from the payload's), `INVALID_PAYLOAD`. Unexpected errors are retried (back-off 30 s, then 2 min; `max_attempts` 3) with a generic message; the details are only logged. A successful syllabus job also sets the document's `page_count` and `extraction_method` in the same transaction; its `status` stays `QUEUED` until Phase 3 ingestion.

---

## 9. Contract workflow (how three people keep this in sync)

### 9.1 Generated contracts

```mermaid
flowchart LR
    Z["Zod schemas<br/>apps/api/src/modules/*/…schemas.ts"] -- "zod-to-openapi<br/>npm run contracts:generate" --> A["packages/contracts/api.openapi.yaml"]
    P["Pydantic models<br/>services/ai/app/schemas/"] -- "export script<br/>(FastAPI app.openapi())" --> B["packages/contracts/ai.openapi.json"]
    A -- "openapi-typescript" --> T1["Types for React<br/>(+ openapi-fetch client)"]
    B -- "openapi-typescript" --> T2["Types for Node's AI client"]
```

- **The validation schemas are the source.** The same Zod/Pydantic definition validates requests at runtime **and** produces the OpenAPI file, so documentation and behaviour can't drift apart.
- The generated files are **committed**. CI runs `npm run contracts:check`, which regenerates them and fails if anything changed.
- Tools: `@asteasolutions/zod-to-openapi`, `openapi-typescript`, `openapi-fetch` (all MIT, small, and only for type generation and typed fetch).
- **Implemented (Phase 1 step 5):**
  - **Response schemas are Zod too** (strict objects, next to the request schemas). DTO functions are typed with them. `apps/api/tests/api/contract.test.ts` checks every real response, errors included, against its documented schema, and checks that the document lists exactly the served endpoints.
  - **Where endpoints are documented:** `apps/api/src/openapi/document.ts` (`registry.registerPath`). Schemas get a component name with `.meta({ id: 'Name' })`.
  - **Output:** `packages/contracts/api.openapi.yaml` (OpenAPI 3.1) and `packages/contracts/src/generated/api.ts`. The React app imports `@ai-tutor/contracts`, with types such as `paths`, `Profile` and `ErrorBody`.
  - **TypeScript version:** `openapi-typescript` 7 only supports TypeScript 5, so `packages/contracts` has its own TypeScript 5.9 while the apps use 6.0.

### 9.2 Working in parallel

| Member | Can start before the other side exists by… |
|---|---|
| **Member 1 (frontend)** | **Mock Service Worker (MSW)** handlers returning the examples in this document. The browser app runs fully against mocks (`VITE_API_MOCK=true`) |
| **Member 2 (backend)** | Running Python with `AI_MODE=mock`, or a stub of the typed AI client in unit tests |
| **Member 3 (AI/ML)** | Calling their own endpoints directly with fixture payloads (`services/ai/tests/fixtures/`), with no Node needed |

**Contract tests in CI:** Node's AI client test suite runs against the **real Python service in mock mode**. If either side changes a shape without the other, CI fails.

### 9.3 Changing a contract

1. Open a PR that changes the schema (Zod or Pydantic), the regenerated contract file, **and this document if behaviour changes**.
2. **Additive changes** (new optional field, new endpoint, new enum value that clients can ignore): one reviewer from the consuming side.
3. **Breaking changes** (rename, remove, type change, newly required field): agreed in the team chat first, with both sides updated **in the same PR or in coordinated PRs merged together**. After the MVP demo, breaking changes require `/v2`.
4. Record the change in § 11.

---

## 10. Security checklist for every endpoint

- [ ] Zod/Pydantic validation on **body, params and query**. Unknown body fields are rejected (`.strict()`)
- [ ] Ownership enforced in the repository query (`WHERE … AND user_id = :currentUser`). Otherwise **404**
- [ ] Response contains **no** `passwordHash`, `storageKey`, `tokenHash`, answer keys before submission, `expectedAnswer`, internal job payloads, or other users' data
- [ ] Rate limit chosen (§ 7.8)
- [ ] Errors use § 4 codes, with no stack traces or SQL
- [ ] Tests: success · validation failure · unauthenticated · **another user's resource returns 404**

---

## 11. Changelog

| Date | Change |
|---|---|
| 2026-12-05 | Initial draft (conventions, Phases 1–5 in full, internal API) |
| 2026-12-06 | Phase 1 auth/profile implemented. Clarifications: refresh cookie is named `tutor_rt`; `/auth/refresh` and `/auth/logout` return **403 `FORBIDDEN`** when `Origin` is missing or wrong; a failed refresh also clears the cookie; logout ends only the current login (token family), not other devices; unknown `/api/v1/*` paths return **401** without a token (the protected router authenticates first) and 404 with one; access tokens carry `iss: ai-tutor-api`, `aud: ai-tutor-web`; `PUT /profile` requires every editable field, rejects `maxDailyStudyMinutes < preferredSessionMinutes`, and `explanationLanguage` must look like `en` or `en-IN`; empty `institution`/`degreeProgram` are stored as `null`. In Phase 1, onboarding completion only requires `degreeProgram` (`details.missing = ["degreeProgram"]`); the course/subject requirement is added in Phase 2 |
| 2026-12-06 | Contract fix: `CurrentUser.profile` is now `Profile \| null` at the field. Before, `.nullable()` had made the shared `Profile` component itself nullable, so `GET`/`PUT /profile` were wrongly typed as possibly `null` (found by the web app's type check). A contract test now rejects top-level nullable components |
| 2026-12-06 | Phase 1 step 7, AI service skeleton. **Python `GET /health`** (§ 8.3): `model.available` added, `database: "skipped"` until Phase 3, **503 when the model is unavailable**; no `/docs` or `/openapi.json` routes (the contract is `packages/contracts/ai.openapi.json`). In live mode, the service asks Ollama to load the model at startup (a cold load took 124 s once, longer than the 120 s generation timeout). **`AI_BUSY`** carries `Retry-After: 10`. **`MODEL_OUTPUT_INVALID` is HTTP 502** (was 422 for `/v1/diagrams`): the model failed, not the request. Structured prompts include the JSON Schema text as well as Ollama's `format` (ai-architecture § 2.6). **Node `GET /health`** gains `ai: "ok" \| "unavailable"`; it returns 503 only when the database is down, and the AI service being down gives `status: "degraded"` with HTTP 200 (the app still works without the tutor) |
| 2026-12-06 | Phase 2 step 2: courses, subjects and exams implemented (§ 7.3). Clarifications: **PATCH** changes only the fields sent (`null` clears an optional field; `{}` → 400); `DELETE` returns **204**; a malformed UUID in the URL → **400 `VALIDATION_FAILED`** (`details: [{ path: "id" }]`); `academicYear` is `"YYYY-YY"` with consecutive years; `startsAt` must be UTC (`Z`); `totalMarks` allows 2 decimals; lists: courses active first then newest, subjects in creation order, exams soonest first; a subject created without `color` gets the next colour of a fixed 8-colour palette; duplicate subject name in a course (ignoring case) → **409 `CONFLICT`** with `details: [{ path: "name" }]`; exam units from another subject → **422 `BUSINESS_RULE`** `details: { rule: "UNIT_NOT_IN_SUBJECT", unitIds }`; a unique-index race anywhere → 409 `CONFLICT`. **The onboarding rule (active course + ≥ 1 subject) arrives in step 4** together with the onboarding screens that satisfy it |
| 2026-12-06 | Phase 2 step 3: syllabus tree and prerequisites implemented (§ 7.3). Changes and clarifications: **`POST /topics/reorder` takes only `{ orderedIds }`**: the sibling group is derived from the topics, and the list must be the whole group (`NOT_ONE_SIBLING_GROUP`), so a stale list can't scramble the order; a **subtopic is always in its parent's unit** (`unitId` only for top-level topics, otherwise 400); `PATCH /topics/{id}` with `parentTopicId`/`unitId` **moves the topic with its subtree** (depths and unit follow); **top-level titles are unique across the whole subject**, not per unit (the database's `NULLS NOT DISTINCT` index); titles match ignoring case, punctuation and spacing; new rule codes `PARENT_IS_DESCENDANT`, `PREREQUISITE_ANCESTOR`, `NOT_ONE_SIBLING_GROUP`; units are numbered automatically when `unitNumber` is omitted, a taken number → 409; deleting a unit appends its topics after the existing unit-less ones; a prerequisite to another student's topic → 404, a repeated link → 409; the graph returns `nodes` (with `external` and `subjectName` for linked topics of other subjects) and `edges`; AI-suggested links count in the cycle check. Implementation: the cycle check is a breadth-first search over the student's links, run under a per-student transaction lock (`pg_advisory_xact_lock`), so two simultaneous opposite links can't both pass |
| 2026-12-06 | Phase 2 step 4: **onboarding completion now requires an active course with ≥ 1 subject** (§ 7.2; `details.missing` may contain `degreeProgram`, `activeCourse`, `subjects`). A `CONFLICT` whose `details` name fields (duplicate subject name) is shown next to the field in the web forms, like `VALIDATION_FAILED` |
| 2026-12-06 | Phase 2 step 5: documents (syllabus upload) and jobs implemented (§ 6.1, § 7.4 subset). **Upload:** multipart fields `file`, `docType` (only `SYLLABUS` until Phase 3), `subjectId` (required), `title` (optional); unknown fields → 400. The type is decided **from the content**, and the extension must agree: `.pdf` must start with `%PDF-`, `.txt`/`.md` must be UTF-8 without NUL bytes, anything else or a mismatch → `415`; an empty file → `400`; > 25 MB → `413`; the same bytes again → `409 DUPLICATE_DOCUMENT` with `details.existingDocumentId` (per student). `mimeType` is `application/pdf`, `text/plain; charset=utf-8` or `text/markdown; charset=utf-8`. **Phase 2 answers `201` with `jobId: null`** (Phase 3: `202` + ingestion job). Limit: **30 uploads per student per hour** (checked before the file is read). The `Document` object also has `courseId`, `originalFilename` (display only, folders and control characters removed), `errorMessage` and `processedAt`; `storage_key` and `sha256` never appear. **Download:** `Content-Disposition: inline` with an ASCII `filename` and the exact UTF-8 `filename*`, plus `Content-Security-Policy: sandbox`, `nosniff`, `Cache-Control: private, no-store`; a stored file that is missing → `500 INTERNAL`. **Jobs:** `links.resource` is `/api/v1/subjects/{subjectId}/syllabus/draft?jobId=…` for `SYLLABUS_EXTRACTION`, the document for document jobs, else `null`. **Cancel** → `202` with the job: `PENDING` and `RUNNING` become `CANCELLED` (a running job stops at the worker's next step; the worker's final write only applies `WHERE status = 'RUNNING'`, so a late result can't overwrite the cancel); cancelling a cancelled job changes nothing; `SUCCEEDED`/`FAILED` → `409 INVALID_STATE` with `details.status` |
| 2026-12-06 | Phase 2 step 6: the Python job worker and `SYLLABUS_EXTRACTION` (§ 8.4): exact payload and draft shape, failure codes in `result.error`, retry/back-off, document facts written on success. Python `/health` now reports `database` `ok`/`error` (`skipped` when `DATABASE_URL` is not set); a database problem gives `status: "degraded"` with HTTP 200 (503 stays reserved for an unavailable model) |
| 2026-12-06 | Phase 2 step 7: syllabus import implemented (§ 7.3 "Syllabus import, as implemented"): `extract` returns an unfinished job for the same document instead of a second one; `draft` adds `jobId`, `subjectId`, `documentId`; `confirm` takes the complete reviewed tree (`tmp-N`/`new-N` IDs, 1 MB body limit), refuses `REPLACE` unless the subject is empty, and answers `{ syllabus, notInNewSyllabus, summary }`. New error code **`502 JOB_RESULT_INVALID`** (§ 4). New `422` rules: `TOO_MANY_TOPICS`, `DUPLICATE_TEMP_ID`, `DUPLICATE_UNIT_NUMBER`, `UNKNOWN_TEMP_ID`, `SYLLABUS_NOT_EMPTY`, `NOT_A_SYLLABUS`, `DOCUMENT_IN_OTHER_SUBJECT` |
| 2026-12-08 | Phase 2 step 8: **no endpoint or contract changes.** The syllabus import (§ 7.3), the documents/jobs subset (§ 7.4) and the worker's `SYLLABUS_EXTRACTION` (§ 8.4) are now exercised together in a real browser on every CI run (`apps/web/e2e/syllabus.spec.ts`): upload → job → draft → `REPLACE` → revised upload → `MERGE` (topic IDs compared before and after through `GET …/syllabus`) → a text-free PDF failing with `SCANNED_SYLLABUS_NOT_SUPPORTED_YET`'s message |

---

## 12. Data changes from this document

Applied to [database-schema.md](database-schema.md):
1. `assessments.status`: enum `AssessmentStatus` (`GENERATING`, `READY`, `FAILED`, `ARCHIVED`), so quiz generation can run as a job (§ 7.6).
2. `messages.interrupted boolean NOT NULL DEFAULT false`, for partial assistant messages from cancelled or failed streams (§ 6.2).

---

## 13. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **Email enumeration on register** (§ 7.1): accept `EMAIL_TAKEN` for the MVP, or return a generic response (which needs an email-verification flow, more work)? Recommendation: accept, rate-limited.
2. **One concurrent stream per user** (§ 7.8): fine for a single-student tutor; confirm.
3. **MSW for frontend mocks**: is Member 1 comfortable with it? It is the main tool for building the UI before the backend exists.
