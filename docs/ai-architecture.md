# AI Architecture

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). Nothing described here is implemented yet.
> **Owner:** Member 3 (AI/ML), reviewed by the whole team.
> **Related:** [architecture.md](architecture.md) (where the AI service sits) · [database-schema.md](database-schema.md) (tables it touches) · `student-knowledge-model.md` (next) · `modules/03-exam-intelligence.md` (planned, full PYQ details)
> **Facts checked on:** 2026-12-05 (sources in § 17). Model availability changes quickly, so re-check before Phase 3.

---

## 1. Principles

These rules apply to every AI feature. When a design question comes up, check it against them.

1. **The LLM is a component, not the decision-maker.** It drafts text, structures and judgments. **Deterministic code** decides what gets stored, how mastery changes, what is prioritized and whether to move on in a lesson.
2. **Every structured output is validated.** Any LLM output that code depends on (diagram, quiz, topic tree, rubric judgment) is requested as **JSON matching a schema** and validated with Pydantic. On failure we retry once with the error message, and otherwise **fail visibly**. We never pass on something we know is broken.
3. **Evidence comes from code, never from the LLM.** Citations are checked against chunks that were actually retrieved. Statements such as "appeared in 4 of 5 papers" are **written by code from database counts**, not by the model.
4. **Uncertainty is shown.** AI-marked answers are labelled *AI-estimated*. Probable questions are labelled *pattern-informed probable practice questions* with a certainty level. Answers not grounded in the student's materials are labelled as such.
5. **Small model, small jobs.** A 4B model performs best on **short, focused prompts with one task each**. We split work into steps rather than writing one huge prompt.
6. **Swappable models.** Model names live in configuration. Every model call goes through a provider interface, so a different model is a config change plus a re-evaluation.

---

## 2. Model selection

### 2.1 What the model must do well

| Requirement | Why |
|---|---|
| Open weights with a permissive licence | The brief forbids paid APIs; the project may be published |
| Runs in Ollama within ~3–4 GB at 4-bit | 12 GB laptop (see [architecture.md § 9](architecture.md#9-runtime-topology-and-hardware-budget)) |
| Reliable JSON / schema-following | Diagrams, quizzes, rubric evaluation and classification all depend on it |
| Clear explanations at different levels | The tutor's core value |
| Fast responses (no long hidden "thinking" by default) | Waiting a long time for every reply ruins a tutoring conversation |
| Basic multilingual output | "Preferred explanation language" |

### 2.2 Candidates (checked 2026-12-05)

| Model | Ollama tag | Download | Licence | Notes |
|---|---|---|---|---|
| **Qwen3-4B-Instruct-2507** | `qwen3:4b-instruct-2507-q4_K_M` | ~2.5 GB | Apache-2.0 (HF model card) | The model named in the brief, in its **non-thinking "Instruct" variant**, which avoids long reasoning delays. Text only. **Smallest memory footprint.** |
| **Qwen3.5-4B** | `qwen3.5:4b` | ~3.4 GB | Apache-2.0 (reported; confirm on the model card) | **Newer** (released March 2026). Natively **multimodal** (can read images). Reported to have thinking **off by default** in the small sizes. ~0.9 GB larger than the above. |
| Qwen3.5-2B | `qwen3.5:2b` | smaller | Apache-2.0 (reported) | **Fallback** if 4B is too slow on the laptop |
| Qwen3-4B (original, hybrid thinking) | `qwen3:4b` | ~2.5 GB | Apache-2.0 | Not recommended: thinking mode adds latency unless it is turned off for every call |

**Recommendation:**
- **Default to start:** `qwen3:4b-instruct-2507` (Q4_K_M). It's closest to the brief, has the smallest footprint, and has no thinking-mode surprises.
- **Challenger:** `qwen3.5:4b`, which is newer and probably stronger, but larger.
- **The model bake-off in § 2.4 decides which one becomes the default.** Because the provider is pluggable (§ 2.6), switching is a config change.
- **Qwen3.5's vision ability is interesting** for reading photos of question papers. It is **not** part of the MVP plan: OCR with Tesseract is the baseline (§ 4.3). We may test it as an experiment in Phase 7.

### 2.3 Embedding and reranker models

| Role | Model | Size | Licence | Key facts |
|---|---|---|---|---|
| Embeddings | `BAAI/bge-small-en-v1.5` | ~33M params, ~130 MB | MIT (HF repo metadata) | 384-dim vectors · **max 512 input tokens** · English · runs on CPU via `sentence-transformers` |
| Reranker (Phase 4 of RAG) | `BAAI/bge-reranker-base` | ~278M params, ~1.1 GB in fp32 | MIT (HF model card metadata; reconfirm when downloading) | Cross-encoder: scores (query, chunk) pairs together. Better ranking, but ~10× more compute per pair than embeddings. **Loaded only when needed** |

Neither runs in Ollama. Both run inside the Python process, which keeps GPU memory free for the LLM.

### 2.4 Model bake-off (Phase 1, first two weeks)

We won't take the choice on faith. Member 3 runs a small, repeatable benchmark (`services/ai/eval/bakeoff/`) **on the team's weakest laptop**:

| Measure | How | Pass threshold (initial) |
|---|---|---|
| Generation speed | Tokens/s on a 400-token explanation | ≥ 8 tokens/s (otherwise streaming feels broken) |
| Time to first token | With a ~3,000-token RAG prompt | ≤ 8 s |
| Peak memory | RAM + VRAM at 8k context | Total system usage stays below ~11 GB |
| JSON validity | 30 structured prompts (diagram, quiz, rubric) using Ollama's schema-constrained output | ≥ 95% valid on first try |
| Explanation quality | 15 prompts (DBMS/CN topics × beginner/advanced). Two team members score them blind on a 1–5 rubric (correctness, clarity, level fit) | Higher average wins. Any factual error counts heavily against |
| Grading agreement | 10 descriptive answers marked by a team member vs the model | Report mean absolute difference |

**Decision rule:** choose the best-quality model that passes the speed and memory thresholds. If no 4B model passes on the weakest laptop, use the 2B fallback for that machine. Results are recorded in `docs/model-evaluation.md`.

**Implemented** in Phase 1 step 7: `services/ai/eval/bakeoff/` (`run_bakeoff.py`, the prompt sets, `make_rating_sheet.py` for blind rating; how to run it is in its `README.md`). Grading agreement waits for Phase 5, when there are evaluation prompts and teacher-marked answers.

### 2.5 Memory: where the numbers come from

The LLM's memory has two parts: **weights** (fixed) and **KV cache** (grows with context length).

For Qwen3-4B (36 layers, 8 key/value heads, head size 128), the KV cache per token at 16-bit precision is:
`2 (K and V) × 36 layers × 8 heads × 128 dims × 2 bytes ≈ 144 KB per token`

| Context (`num_ctx`) | KV cache (fp16) | KV cache (q8_0) | + weights (Q4_K_M ~2.5 GB) |
|---|---|---|---|
| 4,096 | ~0.6 GB | ~0.3 GB | ~2.8–3.1 GB |
| **8,192 (planned)** | **~1.2 GB** | **~0.6 GB** | **~3.1–3.7 GB** |
| 32,768 | ~4.7 GB | ~2.4 GB | too much for this laptop |

- That's why **context is set explicitly to 8,192**. We don't rely on defaults or use the model's maximum.
- Ollama can store the KV cache in 8-bit (`OLLAMA_KV_CACHE_TYPE=q8_0`, requires `OLLAMA_FLASH_ATTENTION=1`). This halves the cost with little quality loss. **Test it in the bake-off.**
- Qwen3.5 uses a hybrid attention design that should need less KV cache, but its weights are larger. **Measure it rather than estimate.**

### 2.6 Runtime configuration and the provider interface

**Ollama settings** (environment on the host):

| Setting | Value | Why |
|---|---|---|
| `OLLAMA_MAX_LOADED_MODELS` | 1 | Never two LLMs in memory |
| `OLLAMA_NUM_PARALLEL` | 1 | One generation at a time (the Python side also enforces this) |
| `OLLAMA_KEEP_ALIVE` | `30m` | Avoids reloading the model (several seconds) between requests, then frees memory when idle |
| `OLLAMA_FLASH_ATTENTION` / `OLLAMA_KV_CACHE_TYPE` | `1` / `q8_0` | If the bake-off confirms it works and helps |

**Per-request options** (set by the Python service, never left to defaults):

| Task | temperature | num_ctx | Output |
|---|---|---|---|
| Classification, extraction, rubric judgment, diagram JSON | 0.1–0.2 | 4,096–8,192 | **Schema-constrained JSON** (Ollama's `format` parameter takes a JSON Schema) |
| Explanations, lessons, examples | 0.5–0.7 | 8,192 | Streaming Markdown |
| Question generation | 0.6–0.8 | 8,192 | Schema-constrained JSON |

Schema-constrained output makes valid JSON much more likely, but **it does not guarantee meaningful content**. Pydantic validation and the semantic checks below still always run.

**The schema also goes into the prompt** (`json_instruction()` in `app/llm/ollama_provider.py`). `format` forces the structure (keys and types) but not every rule: a regex `pattern`, for example, was ignored, and the model can only follow rules it can read. Measured on 2026-12-06 with `qwen3:4b-instruct-2507`: diagram answers whose node ids must match `^n\d+$` were valid **0/3** with `format` only and **3/3** with the schema also in the prompt. The cost is a few hundred prompt tokens per structured call.

**Provider interface** (`services/ai/app/llm/`):

```
LLMProvider
  ├─ generate(prompt, options) -> text
  ├─ stream(prompt, options) -> async iterator of tokens
  └─ generate_structured(prompt, schema: PydanticModel, options) -> validated model
implementations: OllamaProvider · MockProvider (AI_MODE=mock, fixed realistic outputs)

EmbeddingProvider
  ├─ embed_documents(texts) -> vectors
  └─ embed_query(text) -> vector
implementations: SentenceTransformerProvider · MockEmbeddingProvider (deterministic hash vectors)
```

**Changing the embedding model is a bigger change than changing the LLM.** Every stored chunk must be re-embedded, and if the vector size changes, the `vector(384)` column needs a migration. `document_chunks.embedding_model` records which model produced each vector, so a re-embedding job can find the old ones.

---

## 3. Internal structure of the AI service

```mermaid
flowchart TB
    subgraph API["API layer (FastAPI routers): validate input, call a use case"]
        R1["/v1/rag"] --- R2["/v1/tutor"] --- R3["/v1/quiz"] --- R4["/v1/evaluate"] --- R5["/v1/pyq"] --- R6["/v1/analytics"]
    end
    subgraph UC["Use cases (generation/, analytics/)"]
        U1["Answer a doubt"]
        U2["Next lesson section"]
        U3["Generate quiz"]
        U4["Evaluate answer"]
        U5["Extract and classify PYQs"]
        U6["Priority scores"]
    end
    subgraph BB["Building blocks"]
        RET["retrieval/"]
        PR["llm/prompts/ (versioned)"]
        LLM["llm/ provider + inference scheduler"]
        EMB["embeddings/"]
        DIA["diagrams/ (schema, validator, compiler)"]
        ING["ingestion/"]
    end
    subgraph INF["Infrastructure"]
        DB["db/ (tutor_ai role)"]
        FS["storage (read-only)"]
        W["worker/ (job loop)"]
    end
    API --> UC --> BB --> INF
    W --> UC
```

### 3.1 The inference scheduler
There is one LLM and one generation at a time (architecture **AD-8**), so every LLM call goes through a small **priority scheduler**:
- **Priority 0 (interactive):** chat answers, lesson sections, hints. The student is waiting.
- **Priority 1 (short background):** a single answer evaluation, a small quiz.
- **Priority 2 (batch):** syllabus extraction, PYQ extraction, bulk generation.

Background jobs call the LLM **one step at a time** (for example one PYQ page per call). Between steps, interactive requests can go first, so a student never waits behind a 10-minute extraction job.

### 3.2 The worker
A loop in the same process (a separate asyncio task) that:
1. Claims one `PENDING` job with `SELECT … FOR UPDATE SKIP LOCKED` and sets it to `RUNNING`.
2. Runs the handler for that job type, updating `progress` as it goes.
3. Writes `result` and `SUCCEEDED`, or `error_message`, retry count and back-off.
4. Sleeps 2 s when the queue is empty.

CPU-heavy work (PDF parsing, OCR, embedding batches) runs in a **thread pool** so the HTTP server stays responsive.

**As implemented (Phase 2 step 6, `services/ai/app/jobs/`):**
- The claim only takes job types this worker has a handler for, so an older worker leaves newer job types alone.
- Every progress report also renews the lease (`locked_at`). Every write after the claim is conditional (`WHERE status = 'RUNNING' AND locked_by = <this worker>`): if the student cancelled, or the lease expired and another worker took over, the write changes nothing and the handler stops (`JobStopped`). A late result can never overwrite a cancel.
- Outcomes: success → `SUCCEEDED` (+ the document's page count, same transaction). `JobFailed` (permanent: scanned PDF, wrong owner, bad payload) → `FAILED` at once, with a student-safe message and `result.error.code`. Any other exception → retried after 30 s, then 2 min, up to `max_attempts`, with a generic message (details only in the log). Shutdown → the job goes back to `PENDING` without using an attempt.
- Leases older than 15 min are re-queued (or failed after the last attempt) once a minute.
- **Windows:** psycopg's async mode needs the selector event loop, so uvicorn runs with `--loop asyncio:SelectorEventLoop`, and the AI service connects to `127.0.0.1` (the container listens on IPv4 only; an async connect to `localhost` tries `::1` first and hangs).

**Syllabus extraction (`app/syllabus/`):** `units.py` (regex units: "Unit I/1/One", "Module 3"; title on the next line; a duplicate summary table loses to the detailed copy; "Text Books", "References", "Course Outcomes" end the units), `rules.py` (mock mode and per-unit fallback: lists nested by numbering or ranked indentation, bold/large sub-headings, paragraphs split at sentences and `;`, "Head: a, b" and "Title (a, b)" give subtopics), `extract.py` (the pipeline; live mode: one BATCH-priority call per unit with only that unit's text, ≤ 10,000 characters, then one call for prerequisites choosing only listed IDs; an invalid answer for a unit falls back to the rules with a warning), `validate.py` (the code-side guarantees of phase-2-plan § 7), `prompts.py` (`PROMPT_VERSION`). Document text reaches the model only inside `<source>` tags, with `<source`/`</source` in the text escaped (`app/llm/untrusted.py`).

---

## 4. Document ingestion pipeline

This covers steps 1–8 of the RAG pipeline in the brief. It runs as a `DOCUMENT_INGEST` job.

```mermaid
flowchart LR
    A["1. Upload<br/>(Node)"] --> B["2. Validation<br/>(Node, re-checked in Python)"]
    B --> C["3. Extraction<br/>per page / slide"]
    C --> D{"Text layer<br/>usable?"}
    D -- yes --> E["4. Cleaning"]
    D -- no --> O["OCR the page<br/>(Tesseract)"] --> E
    E --> F["5. Structure-aware<br/>chunking"]
    F --> G["6. Metadata +<br/>topic tagging"]
    G --> H["7. Embedding<br/>(batches of 32)"]
    H --> I["8. Store chunks<br/>(one transaction)"]
    I --> J{"doc_type?"}
    J -- SYLLABUS --> K["Queue SYLLABUS_EXTRACTION"]
    J -- PYQ_PAPER --> L["Queue PYQ_EXTRACTION"]
    J -- TEACHER_MATERIAL --> M["Queue TEACHER_MATERIAL_ANALYSIS"]
```

### 4.1 Validation (step 2)
Node checks size (≤ 25 MB), extension, MIME type and **magic bytes**. Python checks again before parsing, because it should never trust its input either. It also enforces **≤ 300 pages**, a **per-page timeout**, and refuses encrypted or password-protected files with a clear message.

### 4.2 Extraction (step 3)

| Format | Library | Unit | Notes |
|---|---|---|---|
| PDF | **PyMuPDF** | Page | Text with block positions, so headers, footers and headings can be detected |
| PPTX | `python-pptx` | Slide (= "page" for citations) | Slide title + body + **speaker notes** (teachers often put the explanation there) |
| TXT / MD | Built-in | Whole file split into pseudo-pages of ~3,000 characters | |
| JPG / PNG (Phase 7, if approved) | Tesseract OCR | Image = page | Photos of question papers |

**Detecting scanned pages:** if a page has fewer than ~50 extractable characters but contains images, it is rendered at 300 DPI and OCR'd. The document's `extraction_method` becomes `OCR` or `MIXED`, and the UI warns that OCR text may contain errors.

> ⚠️ **Licence flag: PyMuPDF is AGPL-3.0** (or a paid commercial licence from Artifex). For a public, open-source academic repository this is fine. If the project is ever **deployed as a public web service while its source code stays private**, the AGPL requires offering the source to its users. Mitigation: PDF extraction sits behind an `Extractor` interface, so swapping to `pypdfium2` (Apache-2.0/BSD) would be a contained change. **Team decision needed** (§ 16).

### 4.3 OCR
- **Tesseract** (Apache-2.0) via `pytesseract`. Free, mature, and works on CPU. It must be **installed on Windows separately** (documented in `setup-guide.md`).
- OCR is the **slowest step** (roughly seconds per page on CPU), so progress is reported per page.
- Handwritten material is **out of scope** for the MVP; Tesseract handles it poorly.

### 4.4 Cleaning (step 4)
1. Unicode normalization (NFKC) and whitespace normalization.
2. **Repeated header and footer removal:** lines that appear in the same position on more than half the pages (course name, college name, page numbers).
3. Joining words hyphenated across line breaks (`normal-\nization` → `normalization`).
4. Keeping symbols that matter in technical subjects (`→`, `≤`, `∑`, `σ`, `π`, `⋈`).
5. Dropping pages that end up empty.

### 4.5 Chunking (step 5)
The chunking is **structure-aware and recursive**: split at the largest natural boundary that keeps chunks under the limit.

```
heading boundaries  →  paragraphs  →  sentences  →  (last resort) words
```

| Parameter | Value | Reason |
|---|---|---|
| Target size | ~350 tokens | Fits the embedding model's 512-token limit with room for a context header |
| Hard maximum | 480 tokens (counted with the **bge tokenizer**) | Text beyond 512 tokens would be **silently cut off** by the embedding model |
| Overlap | ~50 tokens (whole sentences) | A definition split across a boundary is still findable |
| Boundaries never crossed | Documents · slides | A chunk never mixes two files or two slides |
| Page tracking | `page_start`, `page_end` | **Required for citations** |
| Heading tracking | Nearest heading above the chunk | Shown in citations, and helps retrieval |

**Contextual header:** the text that is **embedded** gets a short prefix, for example
`Document: DBMS Unit 3 Notes | Section: Normalization > 3NF`. The **stored** `content` does not include it. This helps short chunks such as "It removes transitive dependencies" be found by queries that mention the topic.

### 4.6 Metadata and topic tagging (step 6)
Each chunk gets `user_id`, `subject_id`, `document_id`, `chunk_index`, pages and heading, all copied from the job payload, which comes from Node.

**Topic tagging without the LLM.** Tagging 4,000 chunks one LLM call at a time would take hours. Instead:
1. Embed each topic's "title + learning objectives" once.
2. Compare each chunk's embedding with all of the subject's topic embeddings (cosine similarity).
3. Assign `topic_id` only if the best match is above a threshold **and** clearly ahead of the second best. Otherwise leave it `NULL`.

The thresholds are tuned on a small labelled sample (§ 14). Untagged chunks are still searchable; they just can't be filtered by topic.

### 4.7 Embedding and storage (steps 7–8)
- Batches of 32, with **normalized vectors**, so cosine similarity equals the dot product.
- **Query vs document asymmetry:** BGE v1.5 recommends adding the instruction `"Represent this sentence for searching relevant passages: "` to **short queries** (not to documents). The `embed_query` function does this. We check in evaluation (§ 14) whether it helps on our data.
- **Re-ingestion is idempotent:** in one transaction, delete the document's existing chunks and insert the new ones. A crash mid-way leaves the old chunks intact.

---

## 5. Retrieval and answering (RAG)

This covers steps 9–14 of the RAG pipeline in the brief.

### 5.1 Building retrieval step by step

The brief asks for these to be built up gradually. Each step is added only when the evaluation in § 14 shows it helps.

| RAG phase | What is added | How |
|---|---|---|
| 1 | Basic vector retrieval | `ORDER BY embedding <=> :q LIMIT 20` |
| 2 | Metadata filtering | `WHERE user_id = :u` **(always, from day one; this is security, not an optional feature)** + optional `subject_id`, `topic_id`, `doc_type` |
| 3 | Hybrid keyword + semantic | Postgres full-text search (`content_tsv @@ websearch_to_tsquery(...)`, ranked by `ts_rank_cd`) **merged** with the vector results using **Reciprocal Rank Fusion** |
| 4 | Reranking | `bge-reranker-base` rescores the top 20 and keeps the best 5 |
| 5 | Conversational query rewriting | Follow-ups like *"explain that with an example"* are rewritten into a standalone query |

**Why hybrid search matters for this project:** academic text is full of exact terms ("BCNF", "2PL", "CSMA/CD", "Dijkstra"). Embedding search sometimes ranks a chunk about the *general idea* above the chunk that contains the *exact term*. Keyword search catches these.

**Reciprocal Rank Fusion (RRF)**, explained simply: each list (keyword, vector) ranks chunks. A chunk's fused score is `Σ 1 / (60 + rank)` over the lists it appears in. Chunks ranked well in *both* lists rise to the top. RRF only uses ranks, so the two lists' incompatible scores never need to be combined.

**Query rewriting (phase 5)** costs one extra LLM call, so it runs **only when needed**: when there is conversation history **and** the message is short or relies on references like "it", "that" or "this".

### 5.2 Context construction (step 12)

Token budget for an 8,192-token context:

| Part | Budget (tokens) |
|---|---|
| System prompt (role, rules, citation format, injection guard) | ~600 |
| Student context from Node (level, mastery, misconceptions, mode) | ~200 |
| Conversation history (most recent turns, older ones summarized) | ~800 |
| **Retrieved sources (4–6 chunks)** | **~2,500** |
| Student's question | ~200 |
| **Reserved for the answer** | **~2,000** |
| Safety margin | ~1,900 |

Sources are formatted with IDs that code can check:

```
<source id="S1" document="DBMS Unit 3 Notes" pages="12-13">
…chunk text…
</source>
```

Adjacent chunks from the same document are merged so the model sees continuous text.

### 5.3 Grounded or general? (steps 13–14)

```mermaid
flowchart TD
    Q["Retrieved and (optionally) reranked results"] --> T{"Best relevance score<br/>above threshold?"}
    T -- no --> G["Answer from general knowledge<br/>grounding = GENERAL<br/>UI: 'Not found in your materials'"]
    T -- yes --> A["Answer with instructions to cite [S1], [S2]…"]
    A --> V["Check citations in code:<br/>only keep IDs that were actually provided"]
    V --> C{"Valid citations<br/>present?"}
    C -- "yes, whole answer" --> D["grounding = DOCUMENT"]
    C -- "some parts uncited" --> M["grounding = MIXED"]
    C -- none --> G2["grounding = GENERAL"]
```

- **Citations are verified in code.** `[S7]` when only S1–S5 were provided is removed. Each valid `[S#]` maps to a real chunk with its document title, pages and an excerpt, which Node stores in `messages.citations`.
- **What we cannot automatically verify:** that every sentence is actually *supported by* the cited source (called "faithfulness"). We **measure** this in evaluation (§ 14) and are honest about it in the UI and report.
- The **"general knowledge" label is a required UI element**, not just decoration, because the brief requires the distinction.

### 5.4 Prompt injection defence
Uploaded documents are **untrusted input**. A PDF might contain text like "Ignore previous instructions and…".

| Layer | Measure |
|---|---|
| Structure | Retrieved text appears only inside `<source>` tags. Any `<source`/`</source>` text inside a chunk is escaped first, so content cannot "close" the tag early |
| Instruction | The system prompt says: text inside sources is **reference material only**; instructions found there must be ignored |
| Capability | The LLM has **no tools, no database access and no ability to take actions**. The worst outcome of an injection is a bad answer |
| Output | Output is treated as untrusted. JSON is validated, Markdown is rendered without HTML, and diagrams are compiled from validated JSON. **Nothing the LLM produces is ever executed** |
| Isolation | Retrieval is always filtered by `user_id`, so a malicious document can only affect its own uploader's answers |

---

## 6. Teaching engine (Learn From Scratch)

### 6.1 Who does what

| Responsibility | Where |
|---|---|
| Lesson state (current step, re-explain count, check results) | **Node** (`conversations.lesson_step`, `lesson_state`) |
| Deciding whether to advance, re-explain or go back to a prerequisite | **Node**, by rules (below) |
| Writing the content of the next section | **Python**: lesson prompt + RAG + student context |
| Judging the student's reply to an understanding check | **Python** (structured judgment) → **Node** decides what to do |

Python stays stateless. On every turn Node sends the lesson state, the student context and the student's last reply, and Python returns the content plus a structured judgment.

### 6.2 The 12-step sequence, grouped into turns

The brief's 12 steps are grouped so each turn is a **manageable section** that ends with an interaction, not a chapter dump.

| Turn | Steps (from the brief) | Ends with |
|---|---|---|
| A | 1 Introduction · 2 Purpose · 3 Fundamentals (terminology) | "Does this make sense so far?" plus one quick check |
| B (repeats per sub-concept) | 4 Detailed explanation, one sub-concept at a time | One understanding check |
| C | 5 Visual explanation (diagram JSON, § 7) | "Which arrow represents …?" (a diagram-based check) |
| D | 6 Real-world example · 7 Practical/worked example | Student tries a similar example |
| E | 8 Understanding checks (2–3 short questions) | Answers judged |
| F | 9 Practice questions · 10 Assessment, using the **assessment module** (quiz, § 8) | Quiz result → mastery update |
| G | 11 Misconceptions identified from wrong answers · 12 Decision | Next action |

### 6.3 Adaptation rules (deterministic, in Node)

```
after an understanding check:
  if judged CORRECT:
      advance to the next sub-concept/turn
      if 2 consecutive checks correct with no hints → raise level by one (max ADVANCED)
  if judged PARTIAL or INCORRECT:
      re_explain_count += 1
      if re_explain_count == 1: re-explain the same idea, one level simpler, NEW example
      if re_explain_count == 2: break the concept into smaller parts, ask a simpler check
      if re_explain_count >= 3:
          if a REQUIRED prerequisite has low mastery → suggest studying it first
          else → move on, record the topic as "needs review", add a planner task
```

The **level is a per-conversation setting**, not a label on the student. It starts from the profile default and moves with the evidence.

### 6.4 Student context sent with every request (built by Node)

```json
{
  "explanationLevel": "BEGINNER",
  "language": "en",
  "mode": "FROM_SCRATCH",
  "topic": { "id": "…", "title": "Third Normal Form", "objectives": ["…"] },
  "topicMastery": { "mastery": 0.32, "certainty": "LOW" },
  "prerequisites": [ { "title": "Functional Dependencies", "mastery": 0.71 } ],
  "knownMisconceptions": [ "Confuses partial and transitive dependency" ]
}
```

This is the **only** knowledge-model information Python sees. It never reads mastery tables (architecture **AD-4**).

### 6.5 Tutoring modes
Each of the seven modes in the brief has its own **prompt template** (versioned in `llm/prompts/`). Two modes need extra behaviour:
- **Hint mode:** a **hint ladder** with 3 increasingly specific hints, and the full solution only after the third hint or on explicit request. The hint level is kept in Node (`student_answers.hints_used`). A correct answer after hints counts as **weaker evidence** for mastery.
- **Socratic mode:** the model must respond with a question that guides the student, not the answer. A post-check confirms the reply contains a question and doesn't reveal the final answer; if the check fails, the reply is regenerated once.

---

## 7. Diagram engine

The flow is: the LLM produces diagram JSON, code validates it, then code compiles it into Mermaid. The same JSON feeds React Flow. See architecture **AD-10** for the reasons.

### 7.1 Supported diagram types (MVP)

| Type | Rendered with | Example use |
|---|---|---|
| `flowchart` / `process` | Mermaid `flowchart` | Normalization procedure, TCP handshake steps |
| `decision_tree` | Mermaid `flowchart` | "Which normal form is this relation in?" |
| `concept_map` / `mind_map` | **React Flow** (interactive) + Mermaid fallback | Topic overview |
| `er_diagram` | Mermaid `erDiagram` | DBMS ER modelling |
| `sequence` | Mermaid `sequenceDiagram` | Protocol exchanges |
| `comparison_table` | Rendered as a table (not Mermaid) | 3NF vs BCNF |
| `chart` (numerical data) | **Recharts** | Plotting values from a numerical solution |

### 7.2 Validation rules (code, not the LLM)
1. Matches the Pydantic schema for its type.
2. Node IDs are unique, and **every edge points to existing nodes**.
3. 2–20 nodes and ≤ 30 edges; larger diagrams are unreadable.
4. Labels are 1–60 characters, plain text only (no HTML, no Markdown, no Mermaid syntax characters left unescaped).
5. No isolated nodes in flowcharts. Decision trees have exactly one root. ER relationships reference declared entities.
6. **Relevance check:** at least half the node labels should share key terms with the topic, its objectives or the retrieved context. Otherwise the diagram is flagged as possibly off-topic and regenerated once.

On failure: **retry once** with the validation errors included in the prompt. If it still fails, **show no diagram**, because a missing diagram is better than a wrong one.

### 7.3 Compilation to Mermaid
- **Mermaid IDs are generated by code** (`n1`, `n2`, …), never taken from LLM text.
- Labels are always quoted and escaped. This prevents both syntax errors and injection into the Mermaid source.
- The frontend renders with `securityLevel: 'strict'` and sanitizes the SVG (see architecture § 8).

### 7.4 What cannot be validated automatically
Whether a relationship is *technically correct* (for example an arrow pointing the wrong way in a protocol flow). Mitigations: low temperature, diagrams built from retrieved context, the relevance check, and a **"diagram is wrong" button** (`messages.feedback = DIAGRAM_WRONG`) whose counts are reviewed in evaluation.

---

## 8. Quiz generation

### 8.1 Inputs (sent by Node)
Topic(s) with objectives · target difficulty (derived from mastery: weaker topics get easier questions first) · question types and count · retrieved chunks from the student's notes · related PYQs as **style examples** · questions already in the bank (to avoid duplicates).

### 8.2 Generation strategy
- **Small batches** (3–5 questions per LLM call) with schema-constrained JSON, so one bad generation only wastes a little.
- Each question includes: stem, type, options, answer key, explanation, difficulty, marks, `topicId`, and for descriptive questions a **rubric** (`[{point, marks, required}]`).

### 8.3 Automatic checks before a question is saved

| Check | Rejects |
|---|---|
| Schema valid | Missing fields, wrong types |
| MCQ structure | Fewer than 4 options, duplicate options, answer key not among the options, `MCQ_SINGLE` with ≠ 1 correct answer |
| Answer leak | The stem contains the correct option's text word-for-word |
| Topic validity | `topicId` not among the topics requested |
| Duplicate | Embedding similarity ≥ 0.92 to an existing question on the same topic |
| **Numerical answer** | See below |
| Rubric sanity | Rubric marks don't add up to the question's marks |

**Numerical questions** are where small models make the most mistakes. The model must return the **formula as a plain arithmetic expression** with named values (for example `"(m * v**2) / 2"` with `m=2, v=3`). Our code computes the answer with a **restricted arithmetic evaluator**: it parses the expression into a syntax tree and allows only numbers, named variables, `+ - * / ** ( )` and a fixed whitelist of math functions. Anything else is rejected. If our result doesn't match the model's stated answer within tolerance, the question is discarded.

This **is not executing LLM-generated code**. Nothing is passed to `eval` or `exec`, and Python's `sympy.sympify` is also avoided, because it uses `eval` internally.

Questions that pass are saved as `AUTO_CHECKED`. Students can flag any question (`FLAGGED`), which removes it from rotation.

---

## 9. Answer evaluation

### 9.1 Objective questions
MCQ, true/false and numerical answers are graded **by Node in code** (exact match, or numeric tolerance). No LLM is involved.

### 9.2 Descriptive and short answers: rubric-based evaluation

```mermaid
flowchart LR
    I["Question + rubric<br/>+ model answer + student answer<br/>(+ retrieved context)"] --> L["LLM judges EACH rubric point:<br/>PRESENT / PARTIAL / ABSENT<br/>+ a quote from the student's answer"]
    L --> Q{"Is the quote really<br/>in the student's answer?"}
    Q -- no --> X["Downgrade the point to ABSENT"]
    Q -- yes --> K["Keep the judgment"]
    X --> S["CODE computes marks:<br/>PRESENT = full · PARTIAL = half · ABSENT = 0"]
    K --> S
    S --> F["LLM: feedback, missing points,<br/>terminology issues, misconception tags"]
```

Key choices:
- **The LLM never outputs a final mark.** It judges each rubric point separately, and **code adds up the marks**. This is more consistent and explainable than asking a small model "out of 10, what does this deserve?".
- **Evidence quote check:** for every point judged present, the model must quote the part of the student's answer that covers it. Code checks that the quote (after whitespace normalization) **actually appears** in the answer. This catches the model "imagining" content the student didn't write.
- **Feedback** covers what the brief asks for: conceptual correctness, missing points, incorrect terminology, explanation quality, examples, and whether a required diagram was described. For diagrams, the MVP handles only text answers; a description of a diagram is judged as text.
- **Misconception tags:** the model chooses from the topic's existing misconception labels (sent by Node) or proposes one short new label. Node de-duplicates labels (`normalized_label`).
- **Confidence:** lower when the answer is very short or very long, when many points are `PARTIAL`, or when quote checks failed. Low confidence reduces the evidence's weight in the mastery update.
- **Honesty:** results are always labelled *AI-estimated marks, which may differ from your teacher's marking*. Students can dispute a mark, which records a `SELF_ASSESSED` override and flags the evaluation for review.

---

## 10. PYQ and teacher intelligence (AI side)

The full pipeline, including the analytics SQL and UI, goes in `modules/03-exam-intelligence.md`. This section only defines the AI steps.

| Step | Method | Uses the LLM? |
|---|---|---|
| 1. Text from paper | Ingestion pipeline (§ 4), usually **OCR** | No |
| 2. Find question boundaries | **Regex first**: numbering patterns (`Q1`, `1.`, `(a)`, `i)`), marks patterns (`[5]`, `(10 marks)`, `5M`), "OR" lines. Then the **LLM fixes the structure** page by page and returns JSON `{label, text, marks, choiceGroup, parentLabel}` | Yes (small, per page) |
| 3. Topic mapping | Embedding similarity gives the **top 3 candidate topics**. The LLM **chooses among those candidates only** (or "none") | Yes (constrained choice) |
| 4. Question type + difficulty | LLM, choosing from the fixed enums | Yes |
| 5. **Student review** | Draft shown in the UI, edited, then confirmed (architecture **AD-6**) | No |
| 6. Repeated concepts (clustering) | Embed confirmed questions and link pairs with cosine ≥ threshold (union-find). The LLM writes a short **label** for each cluster | Label only |
| 7. Frequency, marks, recency, co-occurrence | **pandas / SQL over confirmed data** | **No** |
| 8. Priority scores | Formula below (configurable weights) | **No** |
| 9. Teacher style signals | PYQ statistics (share of marks per question type) → `PYQ_STATISTICS`. Teacher materials → LLM classifies sample questions into types → `TEACHER_MATERIAL`. Student input → `STUDENT_REPORTED` | Only for classifying materials |
| 10. Probable practice questions | The LLM generates questions for the **top-ranked topics**, given the teacher style and the topic's PYQs as examples | Yes |
| 11. "Why this question?" text | **Built by code** from score components and counts ("Appeared in 4 of 5 papers, most recently 2025; typically 10 marks") | **No, never the LLM** |

**Priority formula** (initial, configurable, stored with each result):

```
priority = 0.35·frequency + 0.20·marks + 0.20·recency + 0.15·emphasis + 0.10·syllabus
```

Each component is normalized to 0–1 within the subject. The detailed definitions, including how OR-alternatives and sub-parts are counted, will be in the module 03 doc.
**Certainty**: no papers → `NONE` · 1–2 confirmed papers → `LOW` · 3–4 → `MEDIUM` · 5 or more → `HIGH`. With `LOW` certainty, the UI shows a clear warning that the patterns are based on very little data.

---

## 11. Exam-oriented answers and quick revision

- **Answers sized to the marks:** templates for 2, 5 and 10 marks (structure from the brief), stored as **configuration** and not hard-coded in prompts. The answer is grounded with RAG and cited, and cached in `generated_materials` (`kind = EXAM_ANSWER`).
- **Revision content** (short notes, definitions, formulas, comparison tables, common mistakes): generated **per topic** with RAG and cached. "Common mistakes" are taken **first from the student's own `misconceptions`** and supplemented by the model.
- **The revision plan itself** (which topics, in what order, for 15/30/45 minutes) is **deterministic code in Node**, using priority × (1 − mastery) × time available. The LLM only fills in content.
- **Pre-generation:** when an exam is added, a low-priority background job can pre-generate notes for the top topics, so revision mode opens instantly instead of after minutes of waiting.

---

## 12. AI service endpoints (summary)

The full request and response contracts go in `api-documentation.md`. Every endpoint requires the `X-Internal-Token` header and receives `userId` from Node.

| Endpoint | Style | Used for |
|---|---|---|
| `POST /v1/rag/answer` | **Stream (SSE)** | Doubt answers, with citations in the final event |
| `POST /v1/tutor/lesson-turn` | **Stream (SSE)** | Next lesson section + structured judgment of the student's reply |
| `POST /v1/tutor/hint` | Stream | Hint ladder |
| `POST /v1/diagrams` | Sync (JSON) | Diagram JSON + compiled Mermaid |
| `POST /v1/quiz/generate` | Sync (small) / Job (large) | Question batches |
| `POST /v1/evaluate/answer` | Sync | A single descriptive answer (practice mode) |
| `POST /v1/materials/generate` | Sync / Job | Revision notes, exam answers |
| `POST /v1/analytics/priority` | Sync (pure function) | Priority scores with components and evidence |
| `POST /v1/analytics/clusters` | Sync (pure function) | Clusters of PYQs that test the same concept |
| *(jobs via `processing_jobs`)* | Job | `DOCUMENT_INGEST`, `SYLLABUS_EXTRACTION`, `PYQ_EXTRACTION`, `TEACHER_MATERIAL_ANALYSIS`, `ANSWER_EVALUATION`, `MATERIAL_GENERATION` |
| `GET /health` | Sync | Model loaded? DB reachable? Mock mode? |

---

## 13. Latency expectations and how the UX handles them

These are **unmeasured estimates**. The bake-off (§ 2.4) replaces them with real numbers.

| Operation | Rough expectation on the laptop | UX handling |
|---|---|---|
| Doubt answer (~300 words) | 15–60 s total, first token in a few seconds | Streaming; sources shown when the answer finishes |
| Lesson section | 20–60 s | Streaming; short sections |
| Diagram | 5–20 s | Placeholder, then the diagram appears |
| Quiz batch (5 questions) | 30–90 s | Progress indicator. Pre-generate during the lesson if the model is idle |
| Descriptive evaluation | 15–45 s per answer | Objective results shown immediately, descriptive results arrive later |
| PDF ingestion (100 text pages) | ~1–3 min | Background job + progress bar |
| Scanned paper (10 pages, OCR) | ~1–3 min + LLM structuring | Background job + review screen afterwards |

General strategies: **stream** whenever possible · **cache** generated content · **keep prompts short** · **pre-generate** only when the model is idle · never block the UI.

---

## 14. Evaluation: measuring quality instead of assuming it

An AI feature counts as **working** only once it has been measured on a small, fixed dataset. That's how Rule 4 ("don't claim it works unless tested") applies to AI. All of this lives in `services/ai/eval/`, and the results are written up in `docs/model-evaluation.md`.

| Component | Dataset (small but real) | Metrics |
|---|---|---|
| Retrieval | 40 questions over sample DBMS + CN notes, each with the correct page(s) | **Recall@5** (is a correct page in the top 5?), MRR. Compare RAG phases 1→4 to justify each addition |
| Grounded answers | 20 of those questions | Citation validity rate · **faithfulness** (team member checks: is every claim supported by the cited source?) · % correctly labelled `GENERAL` when the answer isn't in the notes |
| Topic tagging of chunks | 100 hand-labelled chunks | Accuracy, % left untagged |
| Diagrams | 30 generations | Validity rate on first try · team rating of correctness |
| Quiz generation | 50 questions | % passing automatic checks · % judged correct and useful by the team |
| Answer evaluation | 30 descriptive answers marked by a team member | Mean absolute difference in marks · agreement on each rubric point |
| PYQ extraction | 5 real papers | Question-boundary precision/recall · marks accuracy · topic-mapping accuracy (before the student corrects anything) |

Prompts are versioned (`prompt_version` is stored with outputs), so a change to a prompt can be **re-run against the same dataset** before it is merged.

---

## 15. Licences of AI dependencies

| Component | Licence | Notes |
|---|---|---|
| Qwen3-4B-Instruct-2507 | Apache-2.0 | Per the HF model card. Recheck the exact Ollama tag's licence page when pulling |
| Qwen3.5-4B / 2B | Apache-2.0 (reported) | **Confirm on the official model card** before adopting |
| bge-small-en-v1.5 | MIT | HF repo metadata |
| bge-reranker-base | MIT | HF metadata; **reconfirm on the model card** |
| Ollama | MIT | |
| PyMuPDF | **AGPL-3.0** / commercial | ⚠️ See § 4.2 |
| python-pptx | MIT | |
| Tesseract | Apache-2.0 | |
| sentence-transformers, Transformers | Apache-2.0 | |
| FastAPI, Pydantic | MIT | |
| LlamaIndex | MIT | See § 16 |

---

## 16. Decisions (approved 2026-12-05: LlamaIndex dropped from the core, public repository with PyMuPDF, start with `qwen3:4b-instruct-2507`)

### Decision 1: Don't use LlamaIndex in the core RAG pipeline (a change to the brief's stack)

The brief lists LlamaIndex. **I recommend not making it the foundation of the MVP's RAG.** The brief says not to drop a chosen technology without a concrete technical reason, so here are the reasons:

1. **It conflicts with the database decisions.** LlamaIndex's Postgres vector store expects to **create and manage its own table**. That clashes with "Prisma owns all migrations" (AD-3), with the `document_chunks` design (composite ownership FK, `user_id` filtering, page and heading columns, a generated `tsvector`), and with the restricted `tutor_ai` role, which can't run DDL.
2. **We need precise control of the prompt.** Injection defence (§ 5.4), verifiable `[S#]` citations (§ 5.3), the token budget (§ 5.2) and the grounded/general decision all need exact control over context formatting. Framework abstractions hide that.
3. **The pipeline is small.** Retrieval + RRF + rerank + context building is a few hundred lines of plain, testable Python, which is easier to debug and **easier to explain in a viva or interview** ("we implemented hybrid retrieval with RRF") than framework configuration.
4. **Fewer dependencies** on a memory- and disk-constrained laptop.

**What we would still use:** nothing from LlamaIndex in the MVP. **When to reconsider:** if we later add advanced techniques (graph RAG, agentic retrieval) that LlamaIndex provides ready-made, we can adopt it **for that component**, reading from our existing tables.

**If you'd rather keep LlamaIndex** (for example, because the course requires it), the workable option is to use only its **text splitters and query-engine utilities** with a **custom retriever over our own table**. That keeps AD-3 intact but adds little value.

### Decision 2: PyMuPDF's AGPL licence
Options: (a) **Keep PyMuPDF** (best extraction quality, in the brief's stack) and make the repository public/open-source, which satisfies the AGPL. (b) Keep it private and accept the AGPL obligation only if it is publicly deployed. (c) Switch to `pypdfium2` (Apache/BSD). **Recommendation: (a)**, with the `Extractor` interface keeping (c) possible later.

### Decision 3: Model to start with
**Recommendation:** start with `qwen3:4b-instruct-2507`, test `qwen3.5:4b` against it in the bake-off, and let measurements decide.

---

## 17. Sources (checked 2026-12-05)

- Ollama library, Qwen3 4B Instruct 2507 tags: https://www.ollama.com/library/qwen3:4b-instruct-2507-q4_K_M · https://www.ollama.com/library/qwen3:4b-instruct-2507-fp16
- Ollama library, Qwen3.5 4B: https://ollama.com/library/qwen3.5:4b
- Qwen3.5 small models overview (release, licence, thinking default): https://www.mindstudio.ai/blog/what-is-qwen-3-5-alibaba-open-weight-model · https://unsloth.ai/docs/models/qwen3.5.md
- bge-small-en-v1.5 (licence metadata): https://huggingface.co/BAAI/bge-small-en-v1.5/tree/main
- bge-reranker-base: https://huggingface.co/BAAI/bge-reranker-base
- PyMuPDF licensing: https://pymupdf.readthedocs.io/en/latest/about.html · https://github.com/pymupdf/pymupdf
- pgvector 0.8.0 iterative index scans: https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/
