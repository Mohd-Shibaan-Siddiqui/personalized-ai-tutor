# Module 3: Exam Intelligence

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). Nothing described here is implemented yet.
> **Owners:** Member 3 (extraction, classification, analytics, generation in Python), Member 2 (Node `exam-intel` APIs, storage, recompute triggers), Member 1 (review UI, analytics dashboard, revision mode).
> **Related:** [ai-architecture.md § 10–11](../ai-architecture.md#10-pyq-and-teacher-intelligence-ai-side) · [database-schema.md § 5G](../database-schema.md) · [student-knowledge-model.md](../student-knowledge-model.md) · [04-study-planner.md](04-study-planner.md)

---

## 1. Purpose and honesty rules

This module helps students prepare **intelligently** using their previous-year question papers (PYQs), their teacher's materials and their own performance. It is a major differentiator of the project, and also the module most at risk of **over-claiming**. These rules are non-negotiable:

| Rule | How it is enforced |
|---|---|
| **We never claim to know the real exam questions.** | Generated questions are always labelled *"Pattern-informed probable practice question"*. A fixed disclaimer appears on every exam-intelligence screen |
| **Every statistic comes from code over confirmed data.** | Frequencies, shares and trends are computed with pandas over **student-confirmed** questions. The LLM never states a number |
| **Every "why" is written by code.** | Reasons like *"appeared in 4 of 5 papers"* are built from template text plus database values (ai-architecture § 10, step 11) |
| **Uncertainty is always visible.** | A certainty badge (None / Low / Medium / High) plus the data basis (*"based on 3 papers, 2022–2025"*) on every ranking |
| **Objective and subjective evidence are kept apart.** | Teacher style shows *past papers*, *teacher materials* and *your description* as separate lines. They are never silently averaged |
| **No hype language.** | A code filter rejects generated text containing phrases like "will be asked", "guaranteed", "sure-shot" or "100% important" |

---

## 2. Pipeline overview

```mermaid
flowchart LR
    U["Upload PYQ paper<br/>(PDF / scan / photo)"] --> X["PYQ_EXTRACTION job<br/>OCR → questions → topics → types"]
    X --> R["Student review<br/>edit · merge · split · confirm"]
    R --> DB[("exam_papers + exam_questions<br/>(CONFIRMED)")]
    TM["Teacher materials<br/>slides · notes · important Qs"] --> TA["TEACHER_MATERIAL_ANALYSIS job"]
    SI["Student's description<br/>of the teacher"] --> TS
    DB --> AN["Analytics (pandas)<br/>frequency · marks · recency · clusters · patterns"]
    TA --> TS["Teacher style signals<br/>+ topic emphasis"]
    DB --> TS
    AN --> PE["Priority engine"]
    TS --> PE
    PE --> PS[("topic_priority_scores")]
    PS --> PQ["Probable practice questions"]
    PS --> RV["Quick revision mode"]
    PS --> PL["Planner · Knowledge (need score)"]
    TS --> PQ
    TS --> EA["Exam-oriented answers"]
```

---

## 3. PYQ extraction and review

### 3.1 Extraction (`PYQ_EXTRACTION` job, Python)

The steps are defined in [ai-architecture.md § 10](../ai-architecture.md#10-pyq-and-teacher-intelligence-ai-side). This module adds the **paper-level** steps:

1. **Paper metadata guess** using regex over the first page: year (`20\d\d`), term ("Nov–Dec", "May/June", "Mid Semester"), total marks ("Max. Marks: 70"), duration. Everything is editable in review.
2. **Question segmentation**: regex pass + LLM structuring per page → `{label, text, marks, choiceGroup, parentLabel}`.
3. **Diagram requirement**: `requires_diagram = true` when the text matches `draw|sketch|diagram|neat figure|illustrate with` **or** the LLM marks it as diagram-based.
4. **Topic mapping**: embedding top-3 candidates, then a constrained LLM choice (one primary topic, up to two secondary). Each mapping carries a confidence value.
5. **Question type and difficulty**: chosen from fixed enums.

### 3.2 Automatic consistency checks (shown in the review screen)

| Check | Warning shown when |
|---|---|
| **Marks add up** | Compulsory marks + (one alternative per OR-group) ≠ the paper's total marks |
| Numbering continuity | Q3 is followed by Q5, or (a) by (c) |
| Missing marks | A question has no marks detected |
| Low-confidence topic | Mapping confidence < 0.6 |
| Unmapped question | No topic chosen (may be out of syllabus) |
| Possible duplicate paper | Same subject + year + term already exists |

The marks check is especially valuable: if extraction merged or dropped a question, the total almost always stops matching.

### 3.3 Review screen (Member 1)

- **Side by side:** the page image on the left and the extracted questions on the right. Low-confidence fields are highlighted.
- Actions: edit text/marks/type, **merge** two questions, **split** one, change topics, mark an OR-group, mark "out of syllabus", delete noise (instructions, headers).
- **Confirm** → Node writes `exam_papers` (`review_status = CONFIRMED`), `exam_questions` and `exam_question_topics` (`classification_source = AI_CONFIRMED` for untouched fields, `STUDENT` for edited ones), then triggers clustering and priority recomputation (§ 6.6).

**Only confirmed papers feed analytics** (architecture AD-6). A draft never affects any number.

---

## 4. Counting rules (the foundation of every statistic)

Real papers have sub-parts, OR-choices and multi-topic questions. These rules decide how they count, and every analytic below uses them.

| Situation | Rule | Reason |
|---|---|---|
| **Sub-parts** (Q2 → 2a, 2b) | Count the **parts**. The parent counts only if it has no parts | Marks belong to the parts |
| **Multi-topic question** | **Appearance:** every mapped topic "appeared". **Marks:** primary topic gets 60%, secondary topics share 40% (100% if only one topic) | Combined questions do test each topic, but marks shouldn't be counted twice |
| **OR-alternatives** (group of size g) | **Appearance:** counts fully (the teacher chose to put it on the paper). **Marks:** multiplied by **1/g** | The student only answers one alternative, so the marks "at stake" are shared |
| **Out-of-syllabus / unmapped questions** | Excluded from topic statistics, but **shown** in an "unmapped" bucket with their share of marks | Nothing disappears silently |
| **Missing marks** | Counted for appearance, excluded from marks statistics | Don't invent numbers |
| **Papers excluded by the student** (`included_in_analysis = false`, e.g. a different teacher or an old syllabus) | Ignored everywhere | Student control |

**Which papers are used:** if a `scheduled_exam` is selected and there are **≥ 2 confirmed papers of the same `exam_type`**, use those (mid-sem papers predict mid-sems). Otherwise use all of the subject's included papers.

---

## 5. PYQ analytics (the nine analyses from the brief)

All of these are computed in **Python (pandas)** as one **pure function**. Node sends the confirmed questions, topics and units, and Python returns a report JSON (`POST /v1/analytics/pyq-report`). The data is small (≤ ~500 questions), so the report is computed **on demand** in well under a second, and it is unit-tested with fixture data.

| # | Analysis | Definition | Shown as |
|---|---|---|---|
| 1 | **Topic-wise frequency** | `papers in which the topic appeared ÷ papers analyzed` | Ranked bars: *"Normalization: 4 of 5 papers"* |
| 2 | **Repeated questions** | Pairs of questions with embedding cosine ≥ **0.92** (near-identical wording) | List of actual past questions with the years they appeared |
| 3 | **Repeated concepts, different wording** | Clusters at cosine ≥ **0.80** (union-find), each with an LLM-written **label** (the only LLM part) | Cluster cards: label, member questions, years, total marks |
| 4 | **Marks distribution** | Histogram of question marks values per paper. Attributed marks per topic and unit | Histogram + table |
| 5 | **Theory vs numerical** | Marks share by type group: *Theory* = DEFINITION, SHORT_THEORY, LONG_THEORY, COMPARISON, DERIVATION · *Applied* = NUMERICAL, PROGRAMMING, CASE_STUDY · plus DIAGRAM_BASED, MCQ, OTHER | Stacked bar per year |
| 6 | **Frequently combined topics** | Pairs of topics in the **same question**, with count ≥ 2 and **lift** = P(A∧B) ÷ (P(A)·P(B)) | Pair list: *"FDs + Normalization: together in 4 questions"* |
| 7 | **Recent patterns** | Share of each topic and type in the **latest 2 papers vs earlier papers**. *Emerging* = appeared in the latest 2 but never before. *Fading* = frequent earlier, absent from the latest 2 | Delta table with ▲/▼ |
| 8 | **Unit-wise importance** | Mean (and min–max) share of each paper's marks per unit | Bar with a range whisker per unit |
| 9 | **Difficulty distribution** | Share of EASY/MEDIUM/HARD per paper (AI-estimated, editable) | Stacked bar, labelled *AI-estimated difficulty* |

The **0.92 / 0.80 thresholds** are initial values, tuned on the team's real papers during evaluation (§ 11).

**Lift, explained simply:** lift > 1 means two topics appear together **more often than chance would predict**. "FDs + Normalization" with lift 3.2 means the teacher deliberately combines them, so studying them together is worthwhile.

---

## 6. Priority engine

### 6.1 Formula

```
priority(topic) = 0.35·frequency + 0.20·marks + 0.20·recency + 0.15·emphasis + 0.10·syllabus
```

These weights are the brief's **starting assumptions**. They are **configurable**, stored with every result (`topic_priority_scores.weights`), and **evaluated** (§ 6.5).

### 6.2 Component definitions (each in [0, 1])

| Component | Definition |
|---|---|
| **frequency** | `papers where topic appeared ÷ N` (§ 4 counting rules) |
| **marks** | Topic's attributed marks ÷ total marks of all analyzed papers, then **divided by the largest topic value** in the subject (the top topic = 1.0) |
| **recency** | Appearance weighted by paper age: `Σ appeared(t,p)·w(p) ÷ Σ w(p)`, where `w(p) = 0.5^((latest_year − year_p) / 2)`. A paper from 2 years earlier counts half as much |
| **emphasis** | Combines teacher-emphasis evidence (§ 7.3): `1 − Π(1 − weight_s × reliability_s)` over sources. Reliability: IMPORTANT_QUESTIONS 1.0 · TEACHER_MATERIAL 0.8 · STUDENT_REPORTED 0.6 |
| **syllabus** | `topics.syllabus_weight ÷ max syllabus_weight` in the subject |

**The emphasis combination, explained simply:** each source can only **raise** emphasis. Two independent sources together raise it more than either alone, but the result never exceeds 1. It works like "the chance that at least one source is right".

### 6.3 Missing data

| Situation | Behaviour |
|---|---|
| **No confirmed papers** (N = 0) | frequency, marks and recency are `NULL` (**not 0**). Their weights are **redistributed proportionally** to the components that exist. Certainty = **NONE**, and the UI says *"No past papers yet: ranking uses syllabus weights and teacher emphasis only"* |
| No teacher emphasis data | emphasis = `NULL`, weight redistributed |
| Topic has no PYQ appearances (N > 0) | frequency = marks = recency = **0** (it genuinely never appeared) |

### 6.4 Teacher-specific blending (shrinkage)

If the subject's teacher is known and some papers are tagged with that teacher:

```
λ = n_teacher / (n_teacher + 2)
priority = λ × priority(teacher's papers only) + (1 − λ) × priority(all papers)
```

With 1 teacher paper, λ = 0.33. With 4, λ = 0.67. **The less teacher-specific data there is, the more the estimate leans on the general pattern.** This is a standard statistical technique (shrinkage), and it avoids over-trusting one or two papers.

### 6.5 Evaluating the weights (backtesting)

The brief asks us to *"evaluate whether they produce useful results."* We do it the way forecasters do, with **leave-the-latest-paper-out**:

```
for each subject with ≥ 3 confirmed papers:
    hide the most recent paper
    compute priorities from the older papers only
    measure: if the student studied the top-K topics,
             what % of the hidden paper's marks would they have covered?   ("marks coverage@K")
compare against two baselines:
    (a) frequency only           (b) syllabus order / uniform
```

| Outcome | Action |
|---|---|
| Weighted formula beats both baselines | Keep it. Report the numbers in `docs/model-evaluation.md` |
| Frequency-only does as well or better | **Say so honestly**, and simplify the default weights |
| Too few papers to tell | Keep the defaults and report that evidence is insufficient |

Weights are **not** fitted per student (too little data, high risk of overfitting). Any tuning uses the **team's pooled papers** across subjects.

### 6.6 Certainty and recomputation

| Papers analyzed | 0 | 1–2 | 3–4 | ≥ 5 |
|---|---|---|---|---|
| Certainty | NONE | LOW | MEDIUM | HIGH |

**Recomputed** (Node calls `POST /v1/analytics/priority`, then replaces the rows) when: a paper is confirmed, edited or excluded · teacher emphasis or style input changes · topics change · weights change. Each recomputation stores `algorithm_version`, `weights` and `evidence` (`appearancesByYear`, `examQuestionIds`, `totalMarks`).

---

## 7. Teacher style intelligence

### 7.1 Three sources, kept separate

| Source (`EvidenceSource`) | Comes from | Nature |
|---|---|---|
| `PYQ_STATISTICS` | Confirmed papers set by this teacher | **Objective** |
| `TEACHER_MATERIAL` | Slides, notes, assignments, class tests, sample and important questions | **Objective**, but indirect |
| `STUDENT_REPORTED` | A short form filled in by the student | **Subjective** |

### 7.2 Style dimensions and how each source measures them

| Dimension | From past papers (`PYQ_STATISTICS`) | From teacher materials | From the student form |
|---|---|---|---|
| Long theory | Marks share of LONG_THEORY | Share of sample/class-test questions of that type | 5-point scale |
| Short theory / definitions | Marks share of SHORT_THEORY + DEFINITION | Same | 5-point scale |
| Numerical | Marks share of NUMERICAL | Same | 5-point scale |
| Comparison | Marks share of COMPARISON | Same | 5-point scale |
| Diagram | Share of marks with `requires_diagram` | Share of sample questions with diagrams | 5-point scale |
| Practical examples | Share of questions asking for examples (keyword + LLM flag) | Same | 5-point scale |
| Derivation / programming | Marks share of those types | Same | 5-point scale |
| **Point-wise answers** | **Not measurable from papers** | Format of teacher's model answers, if provided | Yes/no + note |

**Score → displayed level:** marks share ≥ 0.25 → **High** · 0.10–0.25 → **Medium** · < 0.10 → **Low**. The student's 5-point answer maps to `score = (answer − 1) / 4` with the same bands. `sample_size` = papers or questions counted (1 for the student's input).

### 7.3 Topic emphasis

| Source | Weight computed as |
|---|---|
| `IMPORTANT_QUESTIONS` (teacher-provided list, as `teacher_materials.material_type`) | Topics of the listed questions (mapped like PYQs). weight = 1.0 |
| `TEACHER_MATERIAL` (slides, notes) | **Share of the teacher's material chunks tagged with the topic**, normalized by the maximum. This is a SQL count over `document_chunks.topic_id`, with no LLM. "The teacher spent 12 slides on Normalization" is real evidence |
| `STUDENT_REPORTED` | Topics the student marks as "teacher repeatedly emphasizes". weight = 1.0, reliability 0.6 |

### 7.4 How the profile is shown

```
Teacher: DBMS teacher                           based on 4 papers (2022–2025) · 2 slide decks · your input
───────────────────────────────────────────────────────────────────────────────────────────────
Comparison questions   Past papers: HIGH (31% of marks)   Materials: MEDIUM   You said: HIGH
Numerical problems     Past papers: LOW (6%)              Materials: —        You said: MEDIUM   ⚠ differs
Diagrams               Past papers: HIGH (38% of marks)   Materials: HIGH     You said: HIGH
Point-wise answers     Not measurable from papers         Materials: —        You said: Preferred
```

- **Headline level:** taken from **past papers when there are ≥ 3**. Otherwise from the student's input, labelled *"based on your description"*.
- **Disagreement** of 2 or more bands is highlighted. It is useful information, not an error (for example, the teacher changed style recently).
- **Adjustable:** the student can edit their input at any time and exclude papers. Every signal shows its sample size.
- **Never presented as certain:** the header reads *"Patterns in past papers; teachers can and do change their style."*

### 7.5 Where the teacher profile is used

| Consumer | Use |
|---|---|
| Priority engine | `emphasis` component (§ 6.2) |
| Probable questions | Question type and marks mix (§ 8) |
| Exam-oriented answers | Point-wise vs paragraphs, include a diagram, add examples (§ 9) |
| Quick revision | Comparison tables when comparisons are High; diagrams when diagrams are High |

---

## 8. Probable practice questions

### 8.1 Two clearly separated sections

| Section | Content | Generated? |
|---|---|---|
| **"Frequently repeated past questions"** | **Real** PYQs: one representative per high-frequency cluster, with years and marks | **No.** Real evidence |
| **"Pattern-informed probable practice questions"** | **New** questions in the same style for high-priority topics | Yes (LLM), labelled |

Repeats are the strongest real signal, so they're shown as **real past questions**, never disguised as predictions.

### 8.2 Generation procedure

```
1. Rank topics in the exam's scope:
     "Likely topics" tab:            by priority
     "Likely + my weak topics" tab:  by priority × (0.5 + 0.5 × (1 − effective_mastery))
2. Pick the top K topics, ensuring every unit worth ≥ 10% of marks has at least one topic  (syllabus coverage)
3. For each topic, choose type and marks:
     marks = the topic's most common PYQ marks (else the paper's most common value)
     type  = the topic's most common PYQ type, adjusted toward the teacher's High-emphasis types
4. LLM (schema-constrained JSON) receives: topic + objectives · 2–3 real PYQs on that topic as STYLE examples ·
     retrieved notes or teacher material · required type and marks ·
     instruction: write a NEW question in this style, not a copy
5. Checks: schema · cosine < 0.95 against every existing PYQ (otherwise it's just a repeat, which belongs in 8.1) ·
     topic matches · hype-language filter · a rubric for descriptive questions
6. Reason and evidence are attached BY CODE (§ 8.3)
7. Saved as questions (source = PROBABLE_PRACTICE, generation_meta = reasons + evidence)
```

### 8.3 What each question card shows

```
Pattern-informed probable practice question                                  Certainty: MEDIUM
"Explain BCNF with a suitable example. How is it different from 3NF?"            [10 marks]
Why this topic:  Normalization appeared in 4 of 5 papers (2021–2025), usually 10 marks.
                 Comparison questions carry 31% of marks in this teacher's papers.
                 Your mastery: 35% (low certainty).
Evidence:        2023 Q4(b) · 2024 Q3 · 2025 Q5(a)   [open]
[Practice this]  [Add to mock exam]
```

### 8.4 Mock paper in the exam's format (stretch goal within Phase 8)
A mock exam that **copies the structure** of the latest confirmed paper (sections, marks per question, OR choices), filled with a mix of real PYQs and probable practice questions. It is graded through the normal assessment flow (`assessments.kind = MOCK_EXAM`, which carries weight 1.2 in the knowledge model).

---

## 9. Exam-oriented answers

| Marks | Structure (configurable template) | Target length |
|---|---|---|
| 2 | Direct definition · one key point | 40–80 words |
| 5 | Introduction · main explanation · example **or** diagram where relevant | 200–300 words |
| 10 | Introduction · detailed explanation · diagram · examples · important points · conclusion | 450–650 words |

- Other marks values (3, 4, 6, 8, 15…) use the **nearest template**, scaled in length.
- **Adapted to the teacher profile:** if point-wise answers are preferred, use bullet structure; if diagrams are High, always include one (via the diagram engine); if practical examples are High, include an applied example.
- **Grounded:** RAG over the student's notes and teacher materials, with citations. If the material doesn't support the answer, it is labelled `GENERAL` (ai-architecture § 5.3).
- **Cached** in `generated_materials` (`kind = EXAM_ANSWER`, `marks`). Marked stale if the source documents change.
- Shown with the note: *"A model structure for practice. Your teacher's expectations may differ."*

---

## 10. Quick revision mode

### 10.1 Inputs
Subject · exam (date comes from `scheduled_exams`) · **available minutes**: 15, 30, 45 or custom · focus: *balanced* (default), *weak topics*, or *most important topics*.

### 10.2 Selecting topics (deterministic, in Node)

```
candidates = leaf topics in the exam's scope
score(t)   = need(t)                         ← knowledge model § 9.2 (weakness × importance × proximity)
             adjusted by focus:  weak → (1 − m_eff) emphasised · important → priority emphasised

time(t) by status:  Mastered (review due) 3 min · Proficient 5 · Developing 7 · Weak 10 · Not covered 8 ("essentials only")
reserve 3 min for a final mixed quiz

pick topics by score ÷ time (best value per minute) until the minutes are used    (a greedy "knapsack")
order: highest score first, each topic stays short
```

| Exam proximity rule | Reason |
|---|---|
| Exam within 24 h: uncovered topics only get "essentials only" cards, never full lessons | Consolidating is more useful than starting new material the night before |
| Exam within 24 h: personal common mistakes come first | Fastest marks gained |

**Typical result:** 15 min ≈ 2–3 topics + quiz · 30 min ≈ 4–5 topics + quiz · 45 min ≈ 6–8 topics + quiz.

### 10.3 Content per topic (in this order, trimmed to its time)

1. **Short notes** and **definitions**
2. **Important formulas** (if any)
3. **Flowchart** or **comparison table** (from the diagram engine; prioritized by teacher style)
4. **Common mistakes**: the student's own `misconceptions` first, then general ones
5. **One real PYQ** (cluster representative) + **one probable practice question**
6. **A numerical example** for numerical topics

Content comes from the `generated_materials` cache. **Pre-generation** starts when an exam is added (ai-architecture § 11), so revision mode opens instantly. Anything missing is generated on the spot with streaming, cached items are shown first, and the UI never blocks.

### 10.4 Evidence
The final **mixed quiz** (3–5 questions) is an assessment with `kind = REVISION_QUIZ`. It updates mastery, writes `revision_history` (`QUICK_15/30/45`) and links to a study session, so revision produces **evidence**, not just reading time.

---

## 11. Evaluation (with the team's real papers)

| What | How | Target / report |
|---|---|---|
| Question segmentation | 5+ real papers per subject (2–3 subjects), hand-checked | Precision/recall of question boundaries · marks accuracy |
| Topic mapping (before review) | Same papers | Accuracy of the primary topic. % needing correction |
| Marks-sum check usefulness | Count how many extraction errors it caught | Report |
| Clustering thresholds | Team labels pairs as "same concept / not" | Choose thresholds; report precision |
| Priority engine | Backtest (§ 6.5) | marks coverage@K vs baselines |
| Probable question quality | Team rates 30 questions (style fit, correctness, not a copy) | Average rating, % unusable |
| Exam answers | Team (ideally a senior or teacher) rates 10 answers against the templates | Qualitative report |

---

## 12. Data changes from this document

Applied to [database-schema.md](../database-schema.md):
1. `exam_papers.included_in_analysis boolean NOT NULL DEFAULT true`, so the student can exclude a paper (§ 4).
2. `exam_questions.requires_diagram boolean NOT NULL DEFAULT false` for the diagram dimension (§ 7.2).
3. Enum `Certainty` gains **`NONE`** (no papers, § 6.3).
4. The `topic_priority_scores` components `frequency_score`, `marks_score`, `recency_score`, `emphasis_score` become **nullable**: `NULL` means "no data", which is different from 0 (§ 6.3).
5. `TeacherMaterialType` value `IMPORTANT_QUESTIONS` doubles as the `IMPORTANT_QUESTIONS` emphasis source. `EvidenceSource` stays as is (`PYQ_STATISTICS`, `TEACHER_MATERIAL`, `STUDENT_REPORTED`), and emphasis rows from an important-questions list use `TEACHER_MATERIAL` with `evidence.kind = "important_questions"` and reliability 1.0.

---

## 13. API outline (full contracts in `api-documentation.md`)

| Node endpoint (public) | Purpose | Calls Python |
|---|---|---|
| `POST /api/v1/exam-papers` | Upload a paper (creates document + extraction job) | Job `PYQ_EXTRACTION` |
| `GET /api/v1/exam-papers/{id}/draft` | Extraction result for review | — |
| `POST /api/v1/exam-papers/{id}/confirm` | Save the reviewed questions | `/v1/analytics/clusters`, `/v1/analytics/priority` |
| `PATCH /api/v1/exam-papers/{id}` | Edit or exclude | Recompute |
| `GET /api/v1/subjects/{id}/pyq-report` | The 9 analyses | `/v1/analytics/pyq-report` |
| `GET /api/v1/subjects/{id}/priorities?examId` | Ranked topics with components and evidence | — (stored) |
| `GET/PUT /api/v1/teachers/{id}/profile` | Combined profile view; student input | Recompute |
| `POST /api/v1/subjects/{id}/probable-questions` | Generate a set | `/v1/quiz/generate` (probable mode) |
| `POST /api/v1/exam-answers` | Answer for a question and marks | `/v1/materials/generate` |
| `POST /api/v1/revision-sessions` | Build a quick-revision plan | Content from cache or `/v1/materials/generate` |

---

## 14. Edge cases

| Case | Handling |
|---|---|
| Only one paper | Certainty LOW with a prominent warning. Recent-pattern analysis is hidden (it needs ≥ 3 papers) |
| Syllabus changed over the years | Questions on removed topics → "out of syllabus". The student can exclude old papers |
| Teacher changed | Tag papers by teacher; shrinkage (§ 6.4) uses only the current teacher's papers for the specific part |
| Same paper uploaded twice | SHA-256 dedupe + "same year/term exists" warning |
| Bilingual or non-English paper | Out of MVP scope (English assumption, architecture Q4). OCR quality warning |
| Handwritten paper | Out of scope. The student can type the questions in manually through the review screen |
| A question spanning units | Multi-topic rules (§ 4) |
| Internal choice inside a part ("answer any two of a–d") | Treated as an OR-group with "choose n" (marks × n/g) |
| Paper with no marks at all | Frequency still works. Marks-based components are `NULL` for that paper |

---

## 15. Testing plan

| Test | Type |
|---|---|
| Counting rules (§ 4) on a hand-made fixture paper with sub-parts, OR-groups and multi-topic questions | Unit (Python) |
| Every analysis (§ 5) against hand-computed expected values on fixture papers | Unit (Python) |
| Priority components, missing-data redistribution, shrinkage, certainty bands | Unit (Python) |
| Backtest harness produces stable numbers on fixed data | Unit |
| Marks-sum and numbering checks catch injected extraction errors | Unit |
| Hype-language filter blocks banned phrases | Unit |
| Reason text built from evidence matches the database counts exactly | Integration |
| Drafts never affect analytics; confirm triggers recompute | Integration (Node + Python, mock LLM) |
| One student's papers never appear in another's analytics | Authorization test |

---

## 16. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **Collecting real papers:** can each member gather **5+ real past papers** for 2–3 subjects early (by Phase 3)? The evaluation and backtest depend on them, and they make the demo convincing.
2. **Teacher names:** the profile stores only what the student types (e.g. "DBMS teacher"). Recommend **not** encouraging real names in the demo, to avoid presenting judgments about identifiable people.
3. **Mock paper (§ 8.4):** include in the Phase 8 scope, or keep as a stretch goal?
4. **Default revision focus:** *balanced* (recommended), *weak* or *important*?
