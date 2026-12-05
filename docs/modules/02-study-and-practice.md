# Module 2: Study and Practice

> **Status:** v1.0, approved 2026-12-05. Nothing described here is implemented yet.
> **Owners:** Member 2 (assessments + tutor APIs, deterministic grading, evidence flow), Member 3 (RAG answers, tutoring modes, quiz generation, rubric evaluation), Member 1 (doubt chat, quiz and results UI).
> **Related:** [ai-architecture.md § 5, 8, 9](../ai-architecture.md#5-retrieval-and-answering-rag) · [student-knowledge-model.md § 3, 8, 9](../student-knowledge-model.md) · [api-documentation.md § 7.5–7.6](../api-documentation.md#75-tutor-learn-from-scratch-and-doubt-solver-phases-45-full-detail)

This module covers **doubts, exercises and checking understanding**. It is where most **evidence** for the knowledge model is created.

---

## 1. AI doubt solver (brief Module 2 A)

### 1.1 Scope selection
When starting a doubt session the student picks a scope. It becomes the retrieval filter (always combined with `user_id`):

| Scope | Retrieval filter | Typical use |
|---|---|---|
| A subject | `subject_id` | "Why is BCNF stricter than 3NF?" |
| A topic | `subject_id` + `topic_id` (tagged chunks first, then the whole subject) | Doubt inside a lesson |
| A specific document | `document_id` | "Explain slide 14 of the Unit 3 PPT" |
| General academic concept | No document retrieval | Answer labelled **GENERAL** |

### 1.2 Answer anatomy
- Streamed Markdown answer (SSE).
- **Citation chips** after the answer: document title + pages. Clicking one opens the PDF viewer at that page.
- **Grounding label**, always visible: *From your materials* (DOCUMENT) · *Partly from your materials* (MIXED) · *General knowledge, not found in your materials* (GENERAL).
- Feedback buttons (helpful / not helpful / incorrect).

The grounding decision, citation verification and injection defence are specified in [ai-architecture.md § 5.3–5.4](../ai-architecture.md#53-grounded-or-general-steps-1314).

### 1.3 Follow-ups
The conversation keeps the recent history (ai-architecture token budget § 5.2). Follow-ups like *"give an example"* work through history, with conversational query rewriting added in RAG phase 5 (Tier 3).

---

## 2. Tutoring modes (brief Module 2 B)

Each mode is a separate versioned prompt template. A mode can be switched at any time (`PATCH /conversations/{id}`).

| Mode | Behaviour | Special rules |
|---|---|---|
| **Direct explanation** | Clear, complete answer at the current level | — |
| **Explain from scratch** | Starts from fundamentals and assumes nothing | Defines every term before using it |
| **Hint-based learning** | **Never reveals the full solution at first**: up to 3 increasingly specific hints | Hint level is tracked by Node. The full solution comes only after hint 3 or on explicit request. Credit for a correct answer after hints is reduced (`hint_factor`) |
| **Socratic questioning** | Responds with a **guiding question**, not the answer | A post-check verifies the reply contains a question and doesn't reveal the answer; regenerated once if not |
| **Step-by-step numerical solving** | Numbered steps, each with the formula and the substituted values | The final value is **checked by the restricted arithmetic evaluator**. A mismatch is flagged rather than shown as correct |
| **Exam-oriented explanation** | Structured like a marks-based answer (definition → key points → example/diagram) | Uses the teacher profile if one exists (Exam Intelligence § 9) |
| **Real-world examples** | Leads with analogies and practical applications, then connects to the formal concept | — |

Hint and Socratic modes are **Tier 2** (cut list items 8). Direct, from-scratch, exam-oriented and step-by-step numerical are Tier 1.

---

## 3. Quiz generation (brief Module 2 C)

### 3.1 How each input from the brief is used

| Input (brief) | How it is used |
|---|---|
| Syllabus topics | Questions target **leaf topics** and their **learning objectives** |
| Uploaded notes | Retrieved chunks for the topic are given to the generator, so questions match what the student studied |
| Previous-year questions | Real PYQs on the topic are passed as **style examples** (and can be included directly as `source = PYQ` questions) |
| Student mastery | Sets the **target difficulty** (`clamp(round(1 + 4 × effective_mastery), 1, 5)` ± 1) and question mix |
| Difficulty level | The student can override `AUTO` with 1–5 |

Question types supported: MCQ (single and multiple answer), true/false, short answer, descriptive, numerical. Automatic quality checks before saving: [ai-architecture.md § 8.3](../ai-architecture.md#83-automatic-checks-before-a-question-is-saved).

### 3.2 Ready-made quiz types (UI shortcuts)

| Shortcut | Composition |
|---|---|
| **Quick check** | 5 MCQ/TF on one topic, about 3 minutes |
| **Topic quiz** | 5–8 mixed questions on one topic (used by the lesson Practice turn) |
| **Weak-topics mix** | 8–10 questions over the student's top weak topics (knowledge model § 9) |
| **Practice from recommendation** | Generated from a dashboard recommendation (targets a specific misconception) |
| **Custom** | Student picks topics, types, count and difficulty |

### 3.3 Reusing the question bank (saves LLM time, supports spaced practice)
Before generating new questions, the bank is checked:
- **Reuse** questions the student got **wrong** at least 2 days ago (spaced retrieval of mistakes).
- **Avoid** questions answered **correctly in the last 7 days**.
- **Never reuse** `FLAGGED` questions.
- Generate new questions only for the remainder.

---

## 4. Taking a quiz

- **Autosave** each answer (`PUT …/answers/{questionId}`), so a refresh never loses work.
- An optional timer is shown (no time limit unless `time_limit_minutes` is set).
- Per-question **"how sure are you?"** appears **only on descriptive questions and mock exams** (decision D11).
- Hints are available in practice sets (not in mock exams), and their use is recorded.
- Submit → objective results immediately; descriptive results follow when the evaluation job finishes (api-documentation § 7.6).

---

## 5. Answer evaluation (brief Module 2 D)

### 5.1 Objective questions: graded in code (Node)

| Type | Score `s` (0–1) |
|---|---|
| MCQ_SINGLE, TRUE_FALSE | 1 if exactly right, else 0 |
| MCQ_MULTI | **Partial credit:** `max(0, (correct selected − wrong selected) ÷ number of correct options)`. Guessing every option earns nothing |
| NUMERICAL | 1 if `|value − key| ≤ max(absTolerance, relTolerance × |key|)` (default relTolerance 1%), else 0. **The expected unit is shown next to the input**, so units are never ambiguous |

Marks = `s × marks`.

### 5.2 Short and descriptive answers: rubric-based AI evaluation
Specified in [ai-architecture.md § 9.2](../ai-architecture.md#92-descriptive-and-short-answers-rubric-based-evaluation): the LLM judges each rubric point (PRESENT / PARTIAL / ABSENT with a quote from the answer), **code verifies each quote and computes the marks**, then feedback is generated. Short answers use small rubrics (1–3 points).

Feedback covers the brief's checklist: conceptual correctness · missing important points · incorrect terminology · explanation quality · relevant examples · diagrams where required (text description only in the MVP) · completeness for the marks.

### 5.3 Honesty and disputes
- AI-marked answers always show the badge **"AI-estimated: may differ from your teacher's marking"**.
- **Dispute:** the student explains and proposes marks → the answer gets a `SELF_ASSESSED` override with weight 0.5 in the knowledge model → mastery is **replayed** for that topic (knowledge model § 7.3). Disputed evaluations are collected for the evaluation report.

### 5.4 Results screen
Score · per-question breakdown with explanation and answer key · rubric table for descriptive answers · **mastery change per topic** (old → new, with certainty) · misconceptions detected · **next-step buttons** ("Practice this misconception", "Relearn 3NF", "Add to plan").

---

## 6. Weak topic identification (brief Module 2 E)

The rules, ranking and recommendation choice are defined in [student-knowledge-model.md § 9](../student-knowledge-model.md#9-weak-topics-and-recommendations). This module shows them:
- **Weak topics panel** on the subject page and dashboard: topic, mastery + certainty, **the reason** ("3 wrong answers on transitive dependency"), recommended action.
- The brief's four recommendation types map onto the knowledge model's rules: **Relearning** (rules 2–3, opens Learn), **Additional practice** (rule 4, generates a targeted set), **Revision** (rule 5), **Prerequisite study** (rule 1).
- Each recommendation has **"Do it now"** (opens the lesson or quiz) and **"Add to plan"** (creates a `RECOMMENDATION` task for the planner).

---

## 7. Edge cases

| Case | Handling |
|---|---|
| Quiz generation produces fewer valid questions than requested | Return what passed and tell the student ("4 of 5 questions passed quality checks"). Never pad with unchecked questions |
| All generated questions fail checks | Assessment `FAILED`, retry button, logged for evaluation |
| Student submits with unanswered questions | Allowed after confirmation. Unanswered counts as `s = 0` **only** for questions the student saw (time > 0); never-opened questions are excluded from evidence |
| Descriptive answer is empty or a single word | Scored by the rubric normally (usually ABSENT), with low evaluation confidence |
| Answer in a different language than the question | Evaluated with lower confidence (English-materials assumption) |
| Question flagged as wrong after the attempt | Excluded from the student's evidence → mastery replay |
| Doubt about another student's document (ID guessed) | 404: retrieval is user-filtered and the API checks ownership |

---

## 8. Testing and evaluation

| Test | Type |
|---|---|
| Objective grading rules incl. MCQ_MULTI partial credit and numerical tolerance boundaries | Unit (Node) |
| Bank reuse rules (wrong ≥ 2 days ago reused; correct < 7 days avoided; flagged never) | Unit |
| Answer keys and rubrics absent from `GET /assessments/{id}` before submission | Integration (security) |
| Submit idempotency; evaluation job finalization updates mastery exactly once | Integration |
| Dispute → replay produces the expected mastery | Integration |
| **Retrieval quality** (Recall@5) and **faithfulness** of answers | Evaluation (ai-architecture § 14) |
| **Quiz quality:** 50 generated questions rated by the team | Evaluation |
| **Evaluation agreement:** 30 descriptive answers, AI vs a team member's marks | Evaluation |
