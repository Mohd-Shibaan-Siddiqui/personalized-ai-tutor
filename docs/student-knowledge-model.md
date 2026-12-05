# Student Knowledge Model

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). Nothing described here is implemented yet.
> **Owner:** Member 2 (Node `knowledge` module). Every module reads from it.
> **Related:** [architecture.md](architecture.md) (AD-11, AD-14) · [database-schema.md](database-schema.md) (§ 5F, § 6) · [ai-architecture.md](ai-architecture.md) (§ 6.4 student context, § 9 evaluation)

---

## 1. What this model is and is not

The knowledge model answers one question: **"What does this student currently understand, and how sure are we?"**

| It **is** | It is **not** |
|---|---|
| An **estimate** of understanding per topic, based on **assessment evidence** | A measure of how often a topic was opened or how long it was read |
| Transparent: every number can be traced back to specific answers | A machine-learning model trained on data (we have none yet) |
| Deterministic: the same answers always give the same mastery | Something the LLM decides |
| Shared by all four modules through one interface | Duplicated inside each module |

The model keeps **three separate signals** that must never be merged into one number:

| Signal | Meaning | Source | Shown as |
|---|---|---|---|
| **Coverage** | "I have gone through this topic" | Finished lesson, or the student marks it studied | *Syllabus completion* |
| **Mastery** | "Assessments show I understand it" | Graded answers only | *Assessed mastery* |
| **Self-confidence** | "I feel I understand it" | Optional self-rating | Shown alongside, never mixed in |

The brief's example (*DBMS: syllabus completion 70%, assessed mastery 40%*) is exactly the gap between the first two.

---

## 2. The core idea, in plain language

Imagine two piles for each topic: a **"shows understanding"** pile and a **"shows a gap"** pile.

- Every graded answer adds weight to one pile or both. A fully correct answer goes on the first pile, a wrong one on the second, and a half-correct one is split between them.
- Answers that tell us **more** add **more weight**. A correct descriptive answer to a hard question says more than a lucky guess on a true/false question.
- Before each new quiz, both piles **shrink by 20%**, so recent performance matters more than old performance. A student who struggled last month but does well now should see that reflected.
- **Mastery = understanding pile ÷ total of both piles.**
- **Certainty = how big the piles are in total.** A few answers give low certainty; many answers give high certainty.

Statistics has a name for this kind of weighted success/failure counting: a **Beta-Bernoulli estimate with exponential forgetting**. You don't need that background to use it, but it is a recognized, defensible method rather than an invented score.

---

## 3. The formula

### 3.1 State stored per (student, leaf topic)

From `student_topic_mastery`:
- `mastery` = m, in [0, 1]
- `evidence_weight` = W, the total size of both piles **including the prior** (see § 3.2)

The two piles can be recovered at any time:
`α (understanding) = m × W` and `β (gap) = (1 − m) × W`.
So two stored columns are enough; no extra columns are needed.

### 3.2 Starting point (the prior)

Before any assessment there is a weak prior, taken from the onboarding question "How familiar are you with this subject?" (`subjects.self_rated_familiarity`, 0–4):

| Familiarity | 0 (never seen) | 1 | 2 | 3 | 4 (very familiar) |
|---|---|---|---|---|---|
| Prior mastery p₀ | 0.10 | 0.20 | 0.35 | 0.50 | 0.60 |

Prior strength **n₀ = 2**, so `α = p₀ × 2` and `β = (1 − p₀) × 2`.
The prior is worth about two answers, so real evidence overrides it quickly. **While `attempts_count = 0` the UI never shows the prior as a mastery value.** It shows **"Not assessed yet"**. The prior only helps order topics before any evidence exists.

### 3.3 Weight of one answer

For each graded answer on a topic: `s` = `marks_awarded / max_marks` (0–1; MCQ is 0 or 1), and

```
base weight  w = type_weight × kind_weight × evaluation_weight

added to α (understanding):  w × s       × success_factor[difficulty] × hint_factor
added to β (gap):            w × (1 − s) × failure_factor[difficulty]
```

| Factor | Values | Reasoning |
|---|---|---|
| **type_weight** | TRUE_FALSE 0.4 · MCQ_SINGLE 0.6 · MCQ_MULTI 0.8 · SHORT_ANSWER 0.9 · NUMERICAL 1.0 · DESCRIPTIVE 1.0 | Guessable formats tell us less (a 50% guess rate on true/false, 25% on 4-option MCQ) |
| **kind_weight** (from `assessments.kind`) | UNDERSTANDING_CHECK 0.5 · TOPIC_QUIZ 1.0 · PRACTICE_SET 1.0 · REVISION_QUIZ 1.0 · MOCK_EXAM 1.2 | A check right after an explanation measures short-term recall. A mock exam is closest to the real exam |
| **evaluation_weight** | EXACT_MATCH / NUMERIC_TOLERANCE 1.0 · AI_RUBRIC = `evaluation_confidence` clamped to [0.5, 1.0] · SELF_ASSESSED 0.5 | Less trust in less reliable grading |
| **success_factor[difficulty 1–5]** | 0.70 · 0.85 · 1.00 · 1.15 · 1.30 | Getting a **hard** question right is **stronger** evidence of understanding |
| **failure_factor[difficulty 1–5]** | 1.30 · 1.15 · 1.00 · 0.85 · 0.70 | Getting an **easy** question wrong is **stronger** evidence of a gap |
| **hint_factor** | `max(0.25, 1 − 0.25 × hints_used)` | Help reduces the credit for success. It does **not** reduce the weight of a failure |

### 3.4 Update procedure (once per attempt, per topic)

```
for each leaf topic T touched by the evaluated attempt:
    α, β ← m_T × W_T, (1 − m_T) × W_T         (or the prior, if no row exists)
    α, β ← α × ρ, β × ρ                        (forgetting, ρ = 0.8, applied ONCE per attempt)
    for each answer in the attempt on topic T:
        add its α and β contributions (§ 3.3)
    m_T ← α / (α + β)          W_T ← α + β
    append a mastery_history row with old/new values and the exact inputs
```

Forgetting is applied **once per attempt**, not once per answer, so the order of questions inside a quiz doesn't change the result. With ρ = 0.8 the model "remembers" roughly the last 5 attempts on a topic.

### 3.5 Properties the formula guarantees (these become unit tests)

1. `0 ≤ m ≤ 1` always.
2. A fully correct answer **never lowers** mastery. A fully wrong answer **never raises** it.
3. More evidence never lowers certainty within a single attempt.
4. Repeating the same performance makes mastery **converge** to a stable value (it doesn't drift).
5. **Replaying** all of a topic's answers from scratch gives exactly the stored value (§ 7.3).

---

## 4. Worked example: *Third Normal Form*

The student rated DBMS familiarity **1**, so p₀ = 0.20: **α = 0.40, β = 1.60, m = 0.20, W = 2.0** (shown as *Not assessed yet*).

### Attempt 1: topic quiz (kind_weight 1.0)

First, forgetting: α = 0.40 × 0.8 = **0.3200**, β = 1.60 × 0.8 = **1.2800**

| Q | Type, difficulty | Result | w | + α | + β |
|---|---|---|---|---|---|
| 1 | MCQ_SINGLE, d2 | correct (s = 1) | 0.6 | 0.6 × 1 × 0.85 = **0.5100** | 0 |
| 2 | MCQ_SINGLE, d3 | wrong (s = 0) | 0.6 | 0 | 0.6 × 1 × 1.00 = **0.6000** |
| 3 | SHORT_ANSWER, d3, AI conf 0.8 | 1 of 2 marks (s = 0.5) | 0.9 × 0.8 = 0.72 | 0.72 × 0.5 × 1.00 = **0.3600** | 0.72 × 0.5 × 1.00 = **0.3600** |
| 4 | DESCRIPTIVE, d4, AI conf 0.9 | 3 of 10 marks (s = 0.3) | 1.0 × 0.9 = 0.90 | 0.90 × 0.3 × 1.15 = **0.3105** | 0.90 × 0.7 × 0.85 = **0.5355** |

α = 0.3200 + 0.5100 + 0.3600 + 0.3105 = **1.5005** · β = 1.2800 + 0.6000 + 0.3600 + 0.5355 = **2.7755**
**m = 1.5005 / 4.2760 = 0.3509** · W = 4.2760 → *Weak* (35%), certainty *Low*

The raw quiz score was 45%. Mastery is lower (35%) because the prior was low, and because the student lost most marks on the weightiest question (a descriptive one).

### Attempt 2: practice set three days later, after relearning

Forgetting: α = 1.5005 × 0.8 = **1.2004**, β = 2.7755 × 0.8 = **2.2204**

| Q | Type, difficulty | Result | + α | + β |
|---|---|---|---|---|
| 1 | MCQ_SINGLE, d2 | correct | 0.5100 | 0 |
| 2 | MCQ_SINGLE, d3 | correct | 0.6000 | 0 |
| 3 | SHORT_ANSWER, d3, conf 0.9 | full marks | 0.81 × 1 × 1.00 = 0.8100 | 0 |
| 4 | DESCRIPTIVE, d4, conf 0.85 | 8 of 10 (s = 0.8) | 0.85 × 0.8 × 1.15 = 0.7820 | 0.85 × 0.2 × 0.85 = 0.1445 |
| 5 | MCQ_SINGLE, d4 | wrong | 0 | 0.6 × 1 × 0.85 = 0.5100 |

α = **3.9024** · β = **2.8749** → **m = 3.9024 / 6.7773 = 0.5758** · W = 6.7773 → *Developing* (58%), certainty *Medium*

The raw score was 76%, but mastery is 58%. **This lag is intentional.** One good quiz after a bad one is promising but not yet proof. If the student keeps performing at this level, mastery rises to about 0.66 after one more attempt and **settles at about 0.80**. The formula is cautious when performance changes, but it doesn't hold a student back permanently.

These exact numbers become a **golden test case**: the implementation must reproduce them to 4 decimal places.

**Storage precision:** `mastery` is stored as `numeric(7,6)` and `evidence_weight` as `numeric(9,6)`. With only 3 decimals, rounding at every update would slowly drift away from the replayed value (§ 7.3). The UI rounds to whole percentages.

---

## 5. Derived values (computed on read, never stored)

### 5.1 Certainty

| W (total evidence) | < 5 | 5–10 | ≥ 10 |
|---|---|---|---|
| Certainty | LOW | MEDIUM | HIGH |

### 5.2 Topic status (shown in the UI)

```
if attempts_count == 0:
    "Not started"            if covered_at is null and no study time
    "Studied, not assessed"  otherwise
elif m < 0.40:               "Weak"
elif m < 0.70:               "Developing"
elif m < 0.85 or certainty == LOW:  "Proficient"
else:                        "Mastered"            (needs m ≥ 0.85 AND certainty ≥ MEDIUM)

overlay badge "Review due" if next_review_at < now
```

"Mastered" needs **both** a high value and enough evidence, so a single lucky quiz can't produce it.

### 5.3 Effective mastery (for planning, not for display)

People forget, but forgetting is a **planning assumption**, not **evidence**. So we **do not lower the stored mastery** over time. Instead, planning code uses:

```
days_overdue = max(0, today − next_review_at)
effective_mastery = m × max(0.6, 1 − 0.02 × days_overdue)
```

A topic 10 days overdue for review is planned as if mastery were 20% lower. The dashboard still shows the **measured** mastery, plus a "review due" badge. This keeps the displayed number honest ("this is what your answers showed") while the planner allows for forgetting.

### 5.4 Spaced review schedule

A simple **Leitner-box** scheme (a classic flashcard method), with the stage stored as `review_stage` (0–5):

| Stage | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Next review after | 1 day | 2 days | 4 days | 7 days | 14 days | 30 days |

After each evaluated attempt on a topic, with `score` = the attempt's marks ratio for that topic:
- `score ≥ 0.8` → stage + 1 (max 5)
- `0.5 ≤ score < 0.8` → stage stays
- `score < 0.5` → stage = 0

`next_review_at` is set **only when m ≥ 0.6**. Below that, the topic is still being learned or practised, not reviewed.

### 5.5 Prerequisite status (for a topic T)

Looking at T's **REQUIRED** prerequisites:

| Status | Rule |
|---|---|
| `READY` | Every required prerequisite has effective mastery ≥ 0.6 |
| `AT_RISK` | Any required prerequisite has been assessed and has m < 0.4 |
| `UNKNOWN` | Otherwise (some prerequisites are not assessed yet) |

`HELPFUL` prerequisites are only shown as suggestions. They never block anything.

---

## 6. Topic hierarchy: where mastery is stored and how it rolls up

- **Mastery is stored only for leaf topics** (topics with no subtopics). Most topics are leaves.
- Quiz generation **targets leaf topics**.
- If a question is tagged with a **parent** topic (for example a PYQ about "Normalization" in general), its evidence is **split equally** across that parent's leaf topics, so 4 leaves each get ¼ of the weight.
- A **parent's displayed mastery** is the `syllabus_weight`-weighted average of its children, calculated recursively. Two numbers are shown:
  - **Assessed mastery (syllabus view):** unassessed leaves count as **0**. It answers *"how much of this unit have I demonstrated?"* This is the number on the dashboard.
  - **Average of assessed topics:** unassessed leaves are skipped. It answers *"how well do I know what I've been tested on?"* This is shown as secondary information.

**Subject syllabus completion** = weighted share of leaf topics with `covered_at` set.
**Subject assessed mastery** = the syllabus-view mastery of all leaves.
These are the two numbers stored daily in `progress_snapshots`.

---

## 7. Updates, consistency and replay

### 7.1 When the model changes

| Event | Change | Where |
|---|---|---|
| Attempt evaluated (all answers graded) | Mastery update (§ 3.4), counters, Leitner stage, misconceptions | **Inside the same transaction** that saves the evaluation (AD-11) |
| Lesson finished, or student marks topic studied | `covered_at` | Tutor / academics service |
| Study session ended / conversation time | `total_study_seconds`, `last_studied_at` | Planner / tutor service |
| Self-confidence rating | `self_confidence` | Knowledge API |
| Mark disputed and changed | **Replay** the topic (§ 7.3) | Knowledge service |
| Formula version changes | **Replay** all topics (one-off script) | Migration script |

Opening a topic, reading a lesson or spending time **never changes mastery**. That is the brief's central rule.

### 7.2 The update flow

```mermaid
sequenceDiagram
    autonumber
    participant A as assessments module
    participant K as knowledge module
    participant DB as PostgreSQL
    participant BUS as event bus

    A->>DB: BEGIN
    A->>DB: Save answer evaluations · attempt EVALUATING → EVALUATED
    A->>K: applyAttemptEvidence(tx, attemptId)
    K->>DB: SELECT … FROM student_topic_mastery … FOR UPDATE
    K->>K: Compute new α, β per leaf topic (pure function)
    K->>DB: UPSERT mastery · INSERT mastery_history · UPSERT misconceptions
    A->>DB: COMMIT
    A->>BUS: AssessmentEvaluated, MasteryChanged {topicIds, deltas}
```

- **Idempotent:** evidence is applied only during the `EVALUATING → EVALUATED` status change, inside the transaction. If the job finalizer runs twice, the second run finds the attempt already `EVALUATED` and does nothing.
- **Concurrency:** `SELECT … FOR UPDATE` on the mastery rows stops two simultaneous evaluations from overwriting each other.
- **Pure core:** the calculation is a pure function, `(currentState, answers, config) → newState`, with no database access, so it is easy to unit-test.

### 7.3 Replay

The formula is deterministic and all evidence is kept (`student_answers`), so **any topic's mastery can be rebuilt from scratch**: start from the prior and apply each attempt in chronological order. We need this because:
- the order-dependent forgetting factor means a corrected mark **in the past** can't be patched with a simple "add the difference",
- changing the formula (`formula_version`) must update existing students consistently,
- it is the strongest test: **incremental result == replayed result**.

---

## 8. Misconceptions

- **Detected** by the AI during evaluation ([ai-architecture.md § 9.2](ai-architecture.md#92-descriptive-and-short-answers-rubric-based-evaluation)), which picks from the topic's existing labels or proposes a new one. Node de-duplicates labels (`normalized_label`) and increases `occurrence_count`.
- **"Confidently wrong":** a wrong answer given with `self_confidence ≥ 4` is flagged. This is the strongest sign of a real misconception rather than a gap, and it raises the misconception's priority in recommendations.
- **Resolved** (`resolved_at` set) after **two later answers on the topic scoring ≥ 0.8** without that misconception being tagged again. If it appears again later, `resolved_at` is cleared.
- **Used by:** the tutor (explanations target known misconceptions, ai-architecture § 6.4), quiz generation (adds questions that test them), revision "common mistakes" (personal mistakes first).

---

## 9. Weak topics and recommendations

### 9.1 When a topic counts as weak

A leaf topic is **weak** if **any** of these is true:

| Rule | Why |
|---|---|
| m < 0.40 **and** `attempts_count ≥ 3` | Low mastery backed by more than one or two answers |
| An unresolved misconception with `occurrence_count ≥ 2` | Repeated specific error |
| Topic score dropped by ≥ 0.2 between the last two attempts | Getting worse, often a sign of confusion with a new related topic |
| ≥ 2 "confidently wrong" answers | Strong misconception signal |

### 9.2 Ranking: what needs attention most

```
need = (1 − effective_mastery) × (0.5 + 0.5 × exam_priority) × proximity_boost
```
- `exam_priority` = `topic_priority_scores.priority_score` (0 if there is no PYQ data). It comes **from Exam Intelligence**, not from this module.
- `proximity_boost` = 1.5 if the topic is in the scope of an exam within 7 days, 1.2 within 14 days, otherwise 1.0.

### 9.3 Choosing the recommendation (rules, in this order)

| # | Condition | Recommendation | Module that acts on it |
|---|---|---|---|
| 1 | Prerequisite status `AT_RISK` | **Study the prerequisite first** ("Functional Dependencies before 3NF") | Learn |
| 2 | Weak + misconceptions present | **Relearn**, with the explanation targeting the misconception | Learn |
| 3 | Weak, or m < 0.4 | **Relearn from basics** | Learn |
| 4 | 0.4 ≤ m < 0.7 | **Targeted practice** at the right difficulty | Practice |
| 5 | m ≥ 0.7 and review due | **Revise** (quick revision + short quiz) | Exam / Practice |
| 6 | Not covered and high exam priority | **Learn now** | Learn + Planner |

Recommendations are **computed when requested** (`GET /api/v1/knowledge/recommendations`), not stored, so they always reflect the latest data. Each one includes a **reason written by code** ("Mastery 35% from 9 answers, with a repeated mistake: confusing partial and transitive dependency").

---

## 10. How each module uses the model

The knowledge module exposes one TypeScript interface. **No other module reads or writes the mastery tables directly.**

| Function | Used by | Purpose |
|---|---|---|
| `applyAttemptEvidence(tx, attemptId)` | Assessments | The only way mastery changes |
| `markCovered(userId, topicId, source)` | Tutor, Academics | Syllabus completion |
| `recordStudyTime(userId, topicId, seconds)` | Planner, Tutor | Time-spent counters |
| `getTopicState(userId, topicId)` | All | m, effective m, certainty, status, prerequisite status, misconceptions, next review |
| `getSubjectSummary(userId, subjectId)` | Dashboard, Analytics | Coverage vs assessed mastery, per-unit breakdown |
| `getWeakTopics(userId, {subjectId, limit})` | Practice, Exam, Planner | § 9 |
| `getRecommendations(userId, {subjectId})` | Dashboard, Learn | § 9.3 |
| `getStudentContext(userId, topicId)` | Tutor → AI service | The JSON in ai-architecture § 6.4 |
| `nextTopicToLearn(userId, subjectId)` | Learn | See below |
| `replay(userId, topicId?)` | Disputes, formula changes | § 7.3 |

**How the other modules use it:**
- **Learn, what to teach next (`nextTopicToLearn`):** walk the prerequisite graph in **topological order** (prerequisites before the topics that depend on them) and pick the first leaf that is not yet proficient and whose prerequisites are `READY`. Ties go to higher exam priority.
- **Practice, question difficulty:** `target_difficulty = clamp(round(1 + 4 × effective_mastery), 1, 5)`, with a mix of ±1 around it. A student at 0.35 mastery gets mostly difficulty-2 questions plus a few 1s and 3s.
- **Exam Intelligence, revision order:** sorted by the `need` score (§ 9.2) over the exam's scope.
- **Planner, time allocation:** remaining time for a topic ≈ `estimated_minutes × (1 − effective_mastery)` plus revision blocks for topics with a review due. Task priority uses `need`. Details go in `modules/04-study-planner.md`.
- **Analytics:** daily snapshots of coverage and assessed mastery. `mastery_history` drives the per-topic progress charts.

### Events published (after commit)

| Event | Payload | Typical consumers |
|---|---|---|
| `MasteryChanged` | `userId`, `[{topicId, old, new}]` | Planner (flag "replan suggested" if a change is ≥ 0.15 or crosses a status band), Analytics |
| `TopicCovered` | `userId`, `topicId` | Planner (task progress), Analytics |
| `MisconceptionDetected` / `MisconceptionResolved` | `userId`, `topicId`, `misconceptionId` | Practice (targeted questions), Dashboard |

---

## 11. Configuration and versioning

All constants (weights, factors, ρ, n₀, thresholds, Leitner intervals) live in **one file**: `apps/api/src/modules/knowledge/mastery.config.ts`, together with a `FORMULA_VERSION` number.
- Any change to a constant → bump the version → run replay → record why in this document.
- Every `mastery_history` row stores `formula_version` and its `inputs`, so the data can always be traced back to the formula that produced it.

---

## 12. Testing plan

| Test | Type |
|---|---|
| The § 4 worked example reproduces exactly (3 decimal places) | Golden unit test |
| Properties in § 3.5 hold for thousands of random answer sequences | Property-based test (`fast-check`) |
| Incremental updates == replay for random sequences | Property-based test |
| Applying the same attempt twice changes nothing | Integration test (database) |
| Two parallel evaluations on one topic don't lose an update | Integration test (concurrency) |
| Status, certainty, weak-topic and recommendation rules at their boundary values (0.399 / 0.400, etc.) | Unit tests |
| No API lets one student read another's knowledge data | Authorization test |

---

## 13. Known limitations, and what could come later

| Limitation | Effect | Possible future improvement |
|---|---|---|
| Difficulty values come from the AI or a teacher, not from real student data | Weighting can be slightly off for a given question | **Item Response Theory (IRT)** calibration once many students have answered the same questions |
| Each topic is estimated on its own (except for prerequisite checks) | Doing well on 3NF says nothing about BCNF | **Bayesian Knowledge Tracing / graph-based** propagation along prerequisites |
| The constants are reasonable guesses, not fitted to data | Mastery may be miscalibrated | Fit ρ and the weights against later results (for example, does mastery predict mock-exam scores?) |
| AI-graded answers carry AI marking error | Noise in mastery | Already damped by `evaluation_confidence`. Disputes trigger replay |
| One topic per practice question | Questions mixing topics credit only one | Multi-topic attribution with split weights (already done for parent topics) |

**Why not Bayesian Knowledge Tracing now?** BKT needs four parameters per topic (initial knowledge, learning rate, slip, guess) that are normally **fitted from many students' data**. We would have to invent all four, which is less transparent than our two-pile model while being no better informed. The brief says to start rule-based and move to knowledge tracing only once there is enough data, and this design follows that.

---

## 14. Schema changes made by this document

These have been applied to [database-schema.md](database-schema.md):
1. `student_topic_mastery` gets **`review_stage smallint NOT NULL DEFAULT 0, CHECK 0–5`** (Leitner stage, § 5.4). `mastery` becomes `numeric(7,6)` and `evidence_weight` becomes `numeric(9,6)`, as does `mastery_history.old_mastery / new_mastery` (§ 4, storage precision).
2. `student_topic_mastery.evidence_weight` is defined as **α + β including the prior** (§ 3.1).
3. Rows exist **only for leaf topics** (§ 6).
4. `MasteryChangeReason` **drops `TIME_DECAY`**. Forgetting is applied at planning time and never written as fake evidence (§ 5.3). The remaining values are `ASSESSMENT`, `RECALCULATION` and `MANUAL_RESET`.

---

## 15. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **Thresholds:** are 0.40 / 0.70 / 0.85 for Weak / Developing / Proficient / Mastered sensible to the team? They are easy to change, but the UI copy depends on them.
2. **Manual "mark as studied":** allowing it makes *syllabus completion* partly self-reported. This design accepts that because it is shown separately from mastery. Agreed?
3. **Self-confidence prompts:** should quizzes ask "how sure are you?" for each question (better misconception detection, but more clicks), or only occasionally? Recommendation: only on descriptive questions and mock exams.
