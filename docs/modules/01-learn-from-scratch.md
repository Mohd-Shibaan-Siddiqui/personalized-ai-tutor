# Module 1: Learn From Scratch (Personalized AI Tutor)

> **Status:** v1.0, approved 2026-12-05. Nothing described here is implemented yet.
> **Owners:** Member 2 (academics + tutor modules in Node: lesson state machine, adaptation rules), Member 3 (syllabus extraction, lesson-turn generation, diagrams), Member 1 (onboarding, syllabus review, lesson UI, diagram rendering).
> **Related:** [ai-architecture.md § 6–7](../ai-architecture.md#6-teaching-engine-learn-from-scratch) (teaching engine, diagrams) · [student-knowledge-model.md](../student-knowledge-model.md) · [api-documentation.md § 7.2–7.5](../api-documentation.md#72-profile-and-onboarding-phase-1-full-detail)

Several building blocks of this module are already specified in the AI architecture and knowledge-model docs. This document **ties them into the student's experience** and adds what is specific to the module: onboarding, syllabus understanding, the lesson state machine and subject-level learning paths.

---

## 1. What the student experiences

```mermaid
flowchart LR
    O["Onboarding<br/>profile · course · subjects<br/>study hours · familiarity"] --> S["Syllabus<br/>upload → review → confirm<br/>topic tree + prerequisites"]
    S --> P["Learning path<br/>'Teach me DBMS from zero'"]
    P --> L["Lesson on one topic<br/>short sections · diagrams · checks"]
    L --> Q["Topic quiz"]
    Q --> D{"Mastery?"}
    D -- proficient --> P
    D -- weak --> R["Re-explain / prerequisite first"] --> L
```

---

## 2. Academic onboarding (brief § 2, Module 1 A)

### 2.1 What is collected, and where it goes

| Brief item | Collected in | Stored in |
|---|---|---|
| Name, academic details, degree/program | Wizard step 1 | `student_profiles` |
| Semester and academic year | Step 2 | `courses` (the active course) |
| Subjects | Step 2 | `subjects` |
| Existing familiarity per subject | Step 2 (0–4 slider per subject) | `subjects.self_rated_familiarity`, a **weak prior** only (knowledge model § 3.2) |
| Syllabus | Step 3 (optional during onboarding) | `documents` (`SYLLABUS`) → extraction job |
| Upcoming exam dates | Step 3 | `scheduled_exams` |
| Available study hours | Step 4 | `student_profiles.max_daily_study_minutes`, `preferred_session_minutes`; weekly slots in `availability_slots` (required from Phase 9) |
| Preferred explanation language | Step 4 | `student_profiles.explanation_language` |
| Preferred explanation depth | Step 4 | `student_profiles.default_explanation_level` (a starting preference, not a label) |
| Other uploads (notes, PPTs, textbooks, assignments, PYQs) | Any time after onboarding | `documents` with the matching `doc_type` |

### 2.2 Wizard design rules
- **Four short steps** with a progress indicator. Each step saves immediately, so the student can leave and resume.
- Only **profile + one active course + one subject** are required to finish (api-documentation § 7.2). Everything else can be added later from the subject page.
- Copyright note at upload: *"Textbooks and teacher materials you upload stay private to your account."*

---

## 3. Syllabus understanding (brief § 2, Module 1 B)

### 3.1 Extraction (`SYLLABUS_EXTRACTION` job)

Small, focused LLM steps rather than one giant prompt (ai-architecture principle 5):

| Step | Method | Output |
|---|---|---|
| 1. Find units | Regex for "Unit I/1/One", "Module 3" etc., then the LLM fixes boundaries | Units with titles |
| 2. Topics per unit | LLM per unit (schema-constrained JSON) | Topics with subtopics (depth ≤ 3) |
| 3. Learning objectives | LLM per topic, 1–4 short objectives ("Decompose a relation into 3NF") | `learningObjectives[]` |
| 4. Estimates | LLM: `estimatedMinutes`, `difficulty` (1–5) | Editable suggestions |
| 5. Prerequisites | LLM given the **whole topic list**: "which topics must be understood before which?", choosing **only from listed topics** | `suggestedPrerequisites[]` |

**Code-side validation before the draft is shown:**
- Removes duplicate siblings (same `normalizedTitle`) and limits depth to 3.
- Drops prerequisite suggestions that point to unknown topics, **form a cycle** (graph check), or link a topic to its own ancestor or descendant (redundant).
- Flags suspicious items (single-word topics, very long titles, units with no topics) for the reviewer.

### 3.2 Review and confirm (Member 1)
- **Tree editor:** rename, add, delete, drag to reorder or re-parent, edit objectives and estimates.
- **Prerequisite graph** (React Flow): AI suggestions shown as dashed edges. The student confirms or removes them. **Only confirmed prerequisites influence teaching order and blocking**; unconfirmed ones are only hints.
- **Confirm modes:** `REPLACE` (first time) or `MERGE` (re-uploaded or updated syllabus). MERGE matches topics by `normalizedTitle` under the same parent, so **existing mastery, chunks and questions stay attached**.
- No syllabus PDF? The student can build the tree manually with the same editor.

### 3.3 Subject concept map and mind map: built **without the LLM**
The subject overview is drawn **directly from the confirmed topic tree and prerequisite graph**: hierarchy as a mind map, prerequisites as arrows, nodes coloured by mastery status. It is exact by construction, and costs no model time. This is the concept map the student sees most often. LLM-generated diagrams are used **inside lessons** (§ 5) to explain a single concept.

---

## 4. Learning from absolute scratch (brief § 2, Module 1 C–D)

### 4.1 Subject-level path: "Teach me this subject from zero"
1. Node computes the **learning order**: a **topological sort** of the subject's leaf topics using confirmed REQUIRED prerequisites, with ties broken by unit order and then exam priority (`nextTopicToLearn`, knowledge model § 10).
2. The path view shows that order with each topic's status: *Not started · Studied, not assessed · Weak · Developing · Proficient · Mastered*.
3. "Continue learning" opens the next topic that is not yet proficient and whose prerequisites are `READY`.
4. If a prerequisite is `AT_RISK`, the path suggests going back to it first, but the student may override.

### 4.2 Lesson state machine (one topic)

The brief's 12 steps are grouped into **turns** (ai-architecture § 6.2). Node stores the state in `conversations.lesson_step` and `lesson_state`. Python generates content for each turn.

```mermaid
stateDiagram-v2
    [*] --> Intro
    Intro --> Explain : understood / CONTINUE
    Intro --> Intro : EXPLAIN_SIMPLER
    Explain --> Explain : next sub-concept (check CORRECT)
    Explain --> ReExplain : check PARTIAL or INCORRECT
    ReExplain --> Explain : check CORRECT
    ReExplain --> PrereqDetour : 3rd failure and prerequisite AT_RISK
    ReExplain --> Visual : 3rd failure, no prerequisite issue (topic flagged 'needs review')
    PrereqDetour --> [*] : student switches to the prerequisite lesson
    Explain --> Visual : all sub-concepts covered
    Visual --> Examples
    Examples --> Checks
    Checks --> Practice : most checks correct
    Checks --> ReExplain : most checks wrong
    Practice --> Review : quiz evaluated
    Review --> Completed : decision = move on
    Review --> Explain : decision = relearn weak sub-concepts
    Completed --> [*]
```

| State | Brief steps | What the student sees | Ends with |
|---|---|---|---|
| **Intro** | 1 Introduction · 2 Purpose · 3 Fundamentals | What it is, why it matters, key terms (a mini glossary) | "Ready to go deeper?" + one quick check |
| **Explain** (×N sub-concepts) | 4 Detailed explanation | One sub-concept per turn (the list of 2–5 sub-concepts is generated at Intro from the objectives and stored in `lesson_state.subConcepts`) | One understanding check |
| **ReExplain** | 11–12 (adaptive) | Simpler language, a **new** example, smaller pieces, targeting the detected misconception | A simpler check |
| **Visual** | 5 Visual explanation | Diagram (flowchart, process, decision tree or ER, depending on the topic) | A diagram-based check |
| **Examples** | 6 Real-world · 7 Practical/worked example | One everyday analogy + one worked example in the subject's style | "Try this similar one" |
| **Checks** | 8 Understanding checks | 2–3 short questions | Judgments |
| **Practice** | 9 Practice · 10 Assessment | A **topic quiz** (5 questions, `kind = TOPIC_QUIZ`) through the assessments module | Evaluated attempt → **mastery update** |
| **Review** | 11 Misconceptions · 12 Decision | Summary of strengths and gaps, the misconceptions found, and the decision | Move on / relearn parts / prerequisite first |

**Decision rules at Review** (deterministic, in Node):
- Topic quiz score ≥ 70% and no unresolved repeated misconception → **Completed**: `markCovered`, next topic offered.
- Score < 70% → **relearn only the sub-concepts tied to the wrong answers** (questions carry the sub-concept in `generation_meta`), then a short re-quiz.
- Two consecutive Review failures → mark *needs review*, create a planner task, and move on (avoids frustration loops). The student can always choose to stay.

**Coverage** (`covered_at`) is set at **Completed**, or when the student explicitly marks the topic as studied. **Mastery** changes **only** from the Checks/Practice evidence (`UNDERSTANDING_CHECK` weight 0.5, `TOPIC_QUIZ` weight 1.0).

### 4.3 Manageable sections, never a chapter dump
- Each turn targets **150–350 words** (Beginner) or up to ~500 (Advanced), plus at most one diagram or example.
- Every turn **ends with an interaction**: a check, a choice, or "continue".
- Quick actions are always available: `CONTINUE`, `EXPLAIN_SIMPLER`, `ANOTHER_EXAMPLE`, `SHOW_DIAGRAM`, `CHECK_MY_UNDERSTANDING`, `SKIP_TO_PRACTICE`.

### 4.4 Off-topic questions during a lesson
If the student asks something unrelated mid-lesson ("wait, what's a primary key again?"), the turn answers it **as a short doubt** (RAG, cited), then offers to return to the lesson. The lesson state is unchanged. Python's judgment includes `isOffTopic` for this purpose.

### 4.5 Adaptive teaching (brief § 2, Module 1 D)
Fully specified in [ai-architecture.md § 6.3](../ai-architecture.md#63-adaptation-rules-deterministic-in-node). In short: correct checks advance the lesson, and two in a row without hints raise the level. Failures lead to a simpler re-explanation with a new example, then smaller parts, then a prerequisite detour or moving on with a review flag. **Levels belong to the conversation, never to the student.**

---

## 5. Visual learning engine (brief § 2, Module 1 E)

| Brief diagram type | How it's produced | Renderer |
|---|---|---|
| Flowcharts, process diagrams | LLM → diagram JSON → validation → Mermaid | Mermaid |
| Concept maps, mind maps (subject level) | **From the topic tree + prerequisites, no LLM** (§ 3.3) | React Flow |
| Concept maps (inside a lesson) | LLM diagram JSON (`concept_map`) | React Flow, with Mermaid as fallback |
| ER diagrams | LLM `er_diagram` JSON | Mermaid `erDiagram` |
| Decision trees | LLM `decision_tree` JSON | Mermaid flowchart |
| Comparison tables | LLM `comparison_table` JSON | HTML table |
| Numerical solution steps | Markdown with numbered steps + the **restricted evaluator** checking the final value (ai-architecture § 8.3) | Markdown |
| Graphs (numerical data) | LLM `chart` JSON (data points), values checked by code where possible | Recharts |
| Architecture diagrams | `flowchart` with groups (subgraphs) | Mermaid |

**When diagrams appear:** automatically in the **Visual** turn, on the `SHOW_DIAGRAM` action, and in revision notes. The validation rules, Mermaid compilation and the "diagram is wrong" button are specified in [ai-architecture.md § 7](../ai-architecture.md#7-diagram-engine).

---

## 6. Student understanding tracking (brief § 2, Module 1 F)

Implemented entirely by the **knowledge model** ([student-knowledge-model.md](../student-knowledge-model.md)). This module **produces** evidence (checks, topic quizzes, coverage, study time) and **consumes** state (level, misconceptions, prerequisite status, `nextTopicToLearn`) through the student context. It never computes mastery itself.

---

## 7. UI components (Member 1)

| Screen / component | Notes |
|---|---|
| Onboarding wizard | 4 steps, resumable |
| Subject page | Units, topic tree with status colours, coverage vs mastery bar, "Teach me from zero" button |
| Syllabus review | Tree editor + prerequisite graph (dashed = suggested) + warnings list |
| Learning path | Ordered topics with status, prerequisite badges, "Continue" |
| Lesson view | Step indicator (Intro → Review), streaming text, check inputs, quick actions, diagram panel, citation chips, grounding label |
| `MermaidView` | Strict mode + DOMPurify, error fallback "diagram unavailable" |
| `ConceptMap` | React Flow, read-only by default, click a node → topic page |

---

## 8. Edge cases

| Case | Handling |
|---|---|
| No documents uploaded for the subject | Lessons still work from general knowledge, labelled **GENERAL** ("Not based on your materials"). The subject page encourages uploading notes |
| Topic has no objectives | Sub-concepts are generated from the title + retrieved chunks. The student can edit the objectives later |
| Student leaves mid-lesson | State is persisted. "Resume" continues at the same turn with a one-line recap |
| Student changes level mid-lesson | Applies from the next turn; recorded in `lesson_state` |
| Very long student reply (> 4,000 characters) | Rejected with a friendly message (API limit) |
| Student asks to skip ahead | `SKIP_TO_PRACTICE`: allowed, and the quiz then decides the outcome |
| Prerequisite cycle in a manual edit | `422 PREREQUISITE_CYCLE` with the cycle path shown |
| Syllabus re-uploaded | MERGE keeps the existing topics and their data |
| AI unavailable | Lesson view shows "Tutor offline"; topic tree, path and past lessons remain readable |

---

## 9. Testing and evaluation

| Test | Type |
|---|---|
| Lesson state machine: every transition in § 4.2 with mocked judgments | Unit (Node) |
| Review decision rules at the 70% boundary; two-failure rule | Unit |
| Topological learning order with ties; `AT_RISK` detour | Unit |
| Syllabus draft validation: duplicates, depth, cycles, unknown references | Unit (Python) |
| MERGE keeps existing topic IDs and mastery | Integration |
| Lesson SSE end-to-end in mock mode (meta → tokens → done → state saved) | Integration |
| **Quality:** 15 lessons (DBMS/CN, beginner/advanced) rated blind by two members for correctness, clarity, level fit and section size | Evaluation (`model-evaluation.md`) |
| **Syllabus extraction:** 3 real syllabi, % of topics needing correction | Evaluation |
