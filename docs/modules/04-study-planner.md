# Module 4: AI Study Planner and Consistency Engine

> **Status:** v1.0, approved 2026-12-05 (all recommendations accepted, see development-roadmap.md § 9). Nothing described here is implemented yet.
> **Owners:** Member 2 (scheduler + APIs in Node `planner` / `analytics`), Member 1 (planner UI + dashboards).
> **Related:** [architecture.md](../architecture.md) (AD-11, AD-12, AD-14) · [database-schema.md](../database-schema.md) (§ 5H, 5I) · [student-knowledge-model.md](../student-knowledge-model.md) (effective mastery, need, review schedule)

---

## 1. Purpose

The problem this module solves is **procrastination and inconsistency**: deciding *what to study when* is a daily mental burden, and it's easy to lose track of whether studying is actually working. The planner should:

1. **Remove the planning work.** It generates a realistic daily and weekly plan automatically.
2. **Recover from misses without guilt.** A missed session is redistributed, not marked as a failure.
3. **Make progress visible and real.** It shows **evidence** (quiz results, mastery changes), not just ticked boxes.
4. **Explain itself.** Every scheduling decision can be explained in one sentence.

It must **not** become a to-do list, a surveillance tool, or a source of guilt-based notifications.

### Why the "AI" planner is not an LLM

Scheduling is **deterministic code** in Node (architecture AD-14). An LLM can't reliably do arithmetic over time slots, its output would be different every time, and it couldn't explain *why* Normalization is on Tuesday. The "intelligence" comes from the **inputs**: mastery from the knowledge model, exam importance from PYQ analysis, and the student's own completion patterns. Reinforcement-learning schedulers are postponed, as the brief specifies.

---

## 2. Inputs

| Input | Source | Used for |
|---|---|---|
| Weekly availability + one-off overrides | `availability_slots`, `availability_overrides` | Where blocks can go |
| Session length, break length, daily maximum | `student_profiles` | Block sizes, load cap |
| Upcoming exams and their scope | `scheduled_exams`, `scheduled_exam_units` | Deadlines, which topics matter |
| Topics, estimated minutes, difficulty, prerequisites | `topics`, `topic_prerequisites` | How much work, and in what order |
| Coverage, effective mastery, review due dates | Knowledge module (`getTopicState`) | What kind of work each topic needs |
| Exam importance per topic | `topic_priority_scores` | Priority |
| Student's own tasks (assignments, custom), with deadlines and priorities | `study_tasks` (origin `USER`) | Planned alongside the generated tasks |
| Past completion rate | `schedule_blocks` + `study_sessions` (last 14 days) | **Realistic load** (§ 4) |

---

## 3. Overview of the algorithm

```mermaid
flowchart TD
    A["1. Generate / refresh tasks<br/>from exams + knowledge model"] --> B["2. Daily capacity<br/>availability × realistic load factor"]
    B --> C["3. Score task priorities"]
    C --> D["4. Feasibility check per exam<br/>(does the work fit before the deadline?)"]
    D -- fits --> E["5. Place blocks day by day<br/>highest priority first, deadline-safe"]
    D -- doesn't fit --> T["Triage: show what doesn't fit<br/>+ options for the student"] --> E
    E --> F["6. Save as a new schedule version<br/>+ 'what changed' summary"]
```

Two modes run this pipeline:

| Mode | When | What it changes |
|---|---|---|
| **REBUILD** | First plan, new or changed exam, availability changed, "rebuild my plan" button, weekly refresh (Monday) | Everything from now onward, except **pinned** blocks |
| **REPAIR** | Missed or partial blocks found during reconciliation, task finished early | **As little as possible**: fits the unfinished work into buffer time first (§ 7) |

The planning horizon runs to the **last scheduled exam, capped at 21 days**. With no exams, it is a rolling 7 days.

---

## 4. Step 2: Realistic daily capacity

The brief says *"generate a realistic schedule rather than filling every available minute."* This is how:

```
window_minutes(day)   = sum of availability windows that day (override replaces it if present)
cap(day)              = min(window_minutes, max_daily_study_minutes)
planned_study(day)    = cap(day) × load_factor
buffer(day)           = what is left after study blocks and breaks (a visible "catch-up" block)
```

### Adaptive load factor (to avoid repeatedly overloading the student)

| Situation (over the last 14 days, needing ≥ 10 planned blocks) | load_factor |
|---|---|
| New student / not enough history | **0.75** |
| Completion ratio r = actual ÷ planned minutes | `clamp(r + 0.10, 0.55, 0.85)` |
| Change from one rebuild to the next | at most ± 0.10 |

A student who completes only 50% of what was planned gets a **lighter plan** (0.60 of capacity), not the same overloaded plan again. As they keep up, the plan grows again. It never goes above 0.85, so some slack always remains.

### Special days
| Day | Rule |
|---|---|
| **Day before an exam** | At least ⅔ of blocks are **revision for that exam**. No new LEARN tasks for that subject |
| **Exam day** | Load × 0.5. Nothing for the exam's own subject after the exam |
| Rest days | Days with no availability slots. The student sets them; the scheduler never overrides them |

---

## 5. Step 1: Generating tasks from the knowledge model

The planner **creates tasks automatically** (`origin = AUTO`) for every **leaf topic in the scope of an upcoming exam**:

| Topic state (from the knowledge model) | Task created | Minutes |
|---|---|---|
| Not covered | `LEARN` | `topics.estimated_minutes` (default 40) |
| Covered but **weak** (m < 0.40) | `LEARN` (relearn, targeting known misconceptions) | 50% of estimated minutes |
| Effective mastery < 0.40 | `PRACTICE` | 30 |
| 0.40 ≤ effective mastery < 0.70 | `PRACTICE` | 20 |
| Review due (Leitner, knowledge model § 5.4) | `REVISE` | 15 |
| Every in-scope topic, last day before the exam | `REVISE` (part of the final revision) | 10–15 per topic, highest priority first, up to the day's capacity |

Rules:
- **Idempotent.** Generating tasks twice gives the same tasks. Each AUTO task is unique per `(user, topic, exam, task_type)` while it is open (a partial unique index, see § 12). Regeneration **updates** minutes on open tasks and never duplicates them.
- **The student's tasks are never touched**: assignments and custom tasks (`origin = USER`).
- **Accepted recommendations** from the dashboard become tasks with `origin = RECOMMENDATION`.
- **Remaining minutes shrink with real work**: logged sessions reduce `remaining_minutes`, and evidence (next section) can finish a task.

### When a task counts as done: evidence first

| Task type | Done when | Evidence level |
|---|---|---|
| `LEARN` | The topic's lesson is finished (`covered_at` set) | **Verified** |
| `PRACTICE` | A practice or quiz attempt on the topic is evaluated (≥ 3 questions) | **Verified** |
| `REVISE` | A `revision_history` entry for the topic, ideally with a quiz | **Verified** (with quiz) / **Timed** |
| `ASSIGNMENT`, `CUSTOM` | Student marks it done, optionally with a timer session | **Timed** / **Self-reported** |
| Any | Student marks it done with no session or activity | **Self-reported** |

The **evidence level is always shown**. The student can always mark things done, but the dashboard shows the difference between *"I said I did it"* and *"my quiz shows I did it"*. This is the visual validation the brief asks for (§ 9).

---

## 6. Steps 3–5: Priority, feasibility and placement

### 6.1 Priority of a task

```
priority = urgency × importance × gap × user_weight × postpone_boost
```

| Term | Formula | Meaning |
|---|---|---|
| **urgency** | `1 + 4 / (days_until_due + 1)`; tasks with no due date: 1.0 | Due today → 5.0 · in 3 days → 2.0 · in 7 days → 1.5 · in 12 days → 1.31 |
| **importance** | `0.5 + 0.5 × exam_priority` (0.75 if there is no PYQ data) | From Exam Intelligence (`topic_priority_scores`) |
| **gap** | LEARN (not covered) 1.0 · LEARN (relearn) or PRACTICE `1 − effective_mastery` · REVISE `0.5 + 0.5 × (1 − effective_mastery)` · ASSIGNMENT 1.0 · CUSTOM 0.8 | How much the student needs it |
| **user_weight** | LOW 0.7 · NORMAL 1.0 · HIGH 1.5 | **The student stays in control** |
| **postpone_boost** | `1 + 0.1 × times_missed`, max 1.3 | Repeatedly missed work doesn't sink to the bottom forever |

**Topic difficulty** affects **how many minutes** a task gets (via `estimated_minutes`), not its priority. **Past completion patterns** affect **capacity** (§ 4) and **postpone_boost**.

### 6.2 Feasibility check (before placing anything)

For each exam deadline D, in date order:

```
work_due_by(D)     = remaining minutes of all tasks due on or before D
capacity_until(D)  = planned study minutes from now until D (respecting special-day rules)
feasible           = work_due_by(D) ≤ capacity_until(D)
```

This **earliest-deadline-first test** is the standard check of whether all deadlines can be met. If any deadline fails, **the planner does not silently cram**. It shows a **triage panel**:

> *"DBMS needs about 9 h 30 m before Monday, but you have about 7 h 15 m planned.
> These lowest-priority topics won't fit: ER-to-Relational mapping (practice), File organization (learn).
> Options: ① add 45 min/day of availability · ② accept, and they will be scheduled only if time frees up · ③ mark topics as skipped."*

The topics left out are chosen by **lowest priority first**, so the most important and weakest topics always get time.

### 6.3 Placing blocks (greedy, deadline-safe)

The scheduler walks **day by day** from now to the horizon. On each day it fills the planned study minutes block by block:

```
for each day in horizon:
    open_windows = availability windows (minus pinned blocks, minus the past if today)
    while study minutes remain for the day:
        candidates = open tasks that are allowed on this day (rules below)
        pick = highest-priority candidate
        if placing `pick` would make an EARLIER deadline infeasible (§ 6.2 recheck):
            pick = the highest-priority task with the earliest deadline instead
        block_length = min(pick.remaining, preferred_session_minutes), rounded to 5 min, ≥ 15 min
        place block at the next free time in open_windows; add a break after it
    put the leftover time into a BUFFER block
```

"Highest priority first, **unless that would make an earlier exam impossible**" keeps the plan both sensible and safe.

**Rules a candidate must satisfy on a given day:**

| Rule | Type | Reason |
|---|---|---|
| Before the task's due date | Hard | Deadlines |
| Not on a rest day; inside availability windows; no overlaps | Hard | Respect the student's time |
| `LEARN` of a topic only after `LEARN` of its uncovered **REQUIRED prerequisites** (earlier day, or earlier block the same day) | Hard | Learning order (knowledge model § 5.5) |
| Day-before-exam and exam-day rules (§ 4) | Hard | Exam preparation |
| At most **2 consecutive blocks of the same subject** | Soft | **Interleaving**: mixing subjects improves long-term retention and reduces fatigue |
| At most **90 minutes on the same topic per day** | Soft | **Spacing**: spread practice across days |
| `PRACTICE` of a topic preferably **≥ 1 day after** its `LEARN` | Soft | Spaced retrieval is more effective than immediate repetition |
| Short `REVISE` tasks placed **first** in the day | Soft | A quick warm-up of review-due topics |

Soft rules are relaxed, in reverse order of the table, when nothing else fits (for example in the last days before an exam).

**Breaks:** `break_minutes` after each block, and a longer 20-minute break after 3 consecutive blocks. Breaks are real blocks (`BREAK`), so the timeline shows them.

### 6.4 Why a greedy algorithm and not an optimizer?

An optimization solver (for example integer programming with OR-Tools) could find a "mathematically better" plan. But:
- the result is **hard to explain** to a student ("why is this here?"),
- **small input changes can reshuffle the whole plan**, which destroys trust,
- at our size (≤ 200 tasks, ≤ 21 days) greedy placement with a feasibility guard is already near-optimal for practical purposes, and runs in milliseconds.

An optimizer could be added later behind the same interface if evaluation shows a real need.

---

## 7. Rescheduling (REPAIR mode)

### 7.1 Detecting what happened (lazy reconciliation, architecture AD-12)

When the student opens the app, every `PLANNED` block that has already ended is classified:

| Status | Rule |
|---|---|
| `COMPLETED` | Its task got verified evidence during or after the block, **or** study sessions overlapping the block cover ≥ 80% of it |
| `PARTIAL` | Sessions cover 25–80% of the block. The task keeps the unfinished minutes |
| `MISSED` | Less than 25% covered and no evidence |

Unplanned study (a session with no block) still counts toward the task and the analytics.

### 7.2 The repair procedure

```
1. Collect unfinished work: the remaining minutes of tasks behind MISSED/PARTIAL blocks.
2. Keep every future block that is pinned, or whose task is still open and still fits its deadline.
3. Place unfinished work, in priority order:
     a. into BUFFER time before its due date (earliest first)        ← that's what buffers are for
     b. if not enough: push the lowest-priority future blocks with LATER deadlines
        further out (only if they remain feasible after moving)
     c. if still not enough: triage (§ 6.2), with the student deciding
4. Never exceed any day's planned study minutes + its buffer.
5. Save a new version with a plain-language change summary.
```

The **change summary** is generated by code from the difference between the old and new versions:
> *"Moved 'Practice: 3NF' (missed Tuesday) to Thursday 18:00 using your buffer time. Nothing else changed."*

### 7.3 Avoiding endless postponement

| Pattern | Response (constructive, never judgmental) |
|---|---|
| The same task has been missed **3 times** | Marked **stuck**. Instead of moving it again, ask: *"'Learn: Transactions' has been moved 3 times. Would it help to split it into two 20-minute parts, schedule it at a different time, or lower its priority?"* |
| The same weekday/time slot is missed in **3 of the last 4 weeks** | Suggest changing availability: *"Your Friday evening sessions often don't happen. Want to free up Friday and add time elsewhere?"* |
| Daily completion stays below 50% for a week | The load factor decreases automatically (§ 4), and the student is told the plan was made lighter, and why |

### 7.4 Early completion
If a task is finished early, its future blocks are released. Released time becomes **buffer**, and the student gets a one-tap offer: *"You're ahead on DBMS. Pull 'Learn: Routing' (CN) forward into this slot?"*. The time is **not** refilled without asking, because being ahead should feel like a reward.

### 7.5 Manual control (the student is always in charge)

| Action | Effect |
|---|---|
| Drag a block to another time | Block becomes **pinned**. Repair and rebuild never move it |
| Change a block's length | Pinned; the task's remaining minutes are adjusted |
| Delete a block | The task's work is placed elsewhere at the next repair, unless the task is cancelled |
| Add, edit or cancel a task | Triggers a repair |
| Block out a day | Creates an availability override (0 minutes), triggering a repair |
| "Rebuild my plan" | REBUILD mode (pinned blocks are still kept) |

### 7.6 What triggers re-planning

| Event | Action |
|---|---|
| Missed or partial blocks found | **Automatic REPAIR** |
| New or changed exam, availability change, new or cancelled task | **Automatic REPAIR** (REBUILD if an exam date or scope changed) |
| Task finished early | Release time + offer (§ 7.4) |
| `MasteryChanged` with a large change (≥ 0.15 or a status band crossed) | **Suggest** ("Your Normalization quiz suggests more practice. Update the plan?"). Not automatic, because a plan that changes after every quiz feels unstable |
| Monday, first open of the week | REBUILD, to keep the plan fresh while keeping pinned blocks |

---

## 8. Worked example from the brief

> DBMS exam in 7 days · Computer Networks exam in 12 days · 3 hours available daily · weak in DBMS Normalization · CN syllabus incomplete.

**Settings:** 180 min/day of availability, 45-minute sessions, 10-minute breaks, new student (load factor 0.75).
**Capacity:** 3 blocks × 45 = **135 study minutes/day** + 2 breaks (20 min) + **25 min buffer**.

**Generated work (illustrative topic counts):**

| Subject | Tasks | Minutes |
|---|---|---|
| DBMS (due day 8) | LEARN ×3 uncovered (Transactions, Concurrency Control, Recovery) | 135 |
| | LEARN (relearn) 2NF/3NF + PRACTICE 1NF, 2NF, 3NF, BCNF (all weak) | 20 + 120 |
| | PRACTICE ×3 developing topics | 60 |
| | Final revision (day 7) | ~90 |
| CN (due day 13) | LEARN ×7 uncovered | 315 |
| | PRACTICE ×4 developing topics | 80 |
| | Final revision (day 12) | ~90 |

**Feasibility:** DBMS needs ~425 min before day 8 against 7 × 135 = 945 available ✓. DBMS + CN need ~910 min before day 13 against 12 × 135 = 1,620 ✓. The plan fits, with roughly 700 minutes of slack for buffers and repairs.

**Priorities on day 1** (showing how the numbers drive the order):

| Task | urgency | importance | gap | priority |
|---|---|---|---|---|
| DBMS LEARN Transactions (exam priority 0.6) | 1 + 4/8 = 1.50 | 0.80 | 1.00 | **1.20** |
| CN LEARN Routing (priority 0.7) | 1 + 4/13 = 1.31 | 0.85 | 1.00 | **1.11** |
| DBMS PRACTICE 3NF (priority 0.8, eff. mastery 0.35) | 1.50 | 0.90 | 0.65 | **0.88** |
| CN PRACTICE TCP (priority 0.5, eff. mastery 0.55) | 1.31 | 0.75 | 0.45 | **0.44** |

**Shape of the resulting plan:**

| Day | Block 1 | Block 2 | Block 3 | Why |
|---|---|---|---|---|
| 1 | DBMS Learn: Transactions | CN Learn: Routing | DBMS Relearn: 2NF/3NF (targets "partial vs transitive dependency") | Highest priorities, interleaved |
| 2 | DBMS Learn: Concurrency Control | DBMS Practice: 2NF/3NF | CN Learn: IP Addressing | Practice ≥ 1 day after relearn (spacing) |
| 3 | DBMS Learn: Recovery | CN Learn: Transport Layer | DBMS Practice: BCNF | |
| 4–6 | DBMS practice (transactions, normalization mixed, mock test) + 1 CN learn block per day | | | DBMS urgency rising, CN keeps progressing |
| 7 | DBMS Final revision | DBMS Final revision (weak topics first) | CN Practice (light) | Day-before-exam rule |
| 8 | *(DBMS exam)* | CN Learn (evening) | — | Exam-day load × 0.5 |
| 9–11 | CN learn remaining + CN practice | | | Only CN remains |
| 12 | CN Final revision | CN Final revision | CN Practice: weakest topic | Day-before-exam rule |

Block lengths follow task sizes. For example, the day-1 relearn task is 20 minutes, so that block is 20 minutes and the rest of the day is buffer.

**If the student misses all of day 2** (3 blocks, 135 min), the repair works through § 7.2:
- *Learn: Concurrency Control* (45 min, DBMS, most urgent): day 3 has only 25 min of buffer, so step (b) applies. Day 3's CN block (*Transport Layer*, later deadline) moves to day 9, and *Concurrency Control* takes its place.
- *Practice: 2NF/3NF* (45 min): split into the buffers of day 3 (25 min) and day 4 (20 min).
- *CN Learn: IP Addressing* (45 min): CN has slack, so it moves to day 10.

The change summary lists exactly these four moves. Nothing else changes, and no day exceeds its cap.

This scenario (with fixed inputs) becomes a **test fixture**. The actual output is snapshot-tested, so any change to the algorithm that alters it is visible in review.

---

## 9. Visual validation (progress you can trust)

The brief says *"do not rely exclusively on a student clicking Completed."* The **evidence chain** in the schema makes this possible:

```
schedule_block (planned) → study_session (actual time) → assessment_attempt (result) → mastery change
```

### Dashboard views

| View (from the brief) | Data | Chart (Recharts) |
|---|---|---|
| Daily progress | Today's blocks with status and evidence level | Timeline with status colours + an evidence icon on each block |
| Weekly consistency | Days with ≥ 50% of planned minutes done | 7-day row + 12-week calendar heatmap |
| Subject progress | **Syllabus completion vs assessed mastery** side by side | Paired horizontal bars per subject (e.g. DBMS 70% covered / 40% mastered) |
| Topic mastery progression | `mastery_history` | Line chart per topic, with markers for the attempts behind each change |
| Planned vs actual time | Blocks vs sessions per day | Grouped bars |
| Completed vs pending tasks | `study_tasks` by status and evidence level | Stacked bar (verified / timed / self-reported / pending) |
| Revision history | `revision_history` | Per-topic list with last revised date and next review due |
| Assessment improvement | Attempt scores over time per subject | Line chart with a trend line |

**Design rules for these views:**
- **Coverage and mastery are never one combined number.**
- Every mastery figure shows its **certainty** (low / medium / high).
- **Self-reported completions look visibly different** from verified ones, but are not hidden or penalized.
- Empty states explain how to get data ("Take a 5-question quiz on Normalization to see your mastery").

---

## 10. Consistency analytics

### 10.1 Questions answered (from the brief)

| Question | Computation (SQL over blocks, sessions and attempts) |
|---|---|
| Which days do I study most consistently? | Completion rate (actual ÷ planned minutes) **by weekday**, and by time of day (morning / afternoon / evening / night) |
| Which subjects do I postpone? | Share of each subject's blocks that were `MISSED` or carried over (`carried_from_block_id` lineage) |
| How often do I miss sessions? | Missed ÷ planned blocks, weekly |
| Is my study time improving? | Weekly actual minutes and its trend (simple linear slope over the last 4–6 weeks) |
| Are my results improving? | Weekly average attempt score per subject and its trend; change in mastery |

### 10.2 Insights (rule-based, constructive)

Insights are produced by **rules with thresholds**, and the text is generated by code from templates using the actual numbers. **At least 10 planned blocks** of history are required before any pattern is shown, and each insight states how much data it is based on.

| Rule | Example message |
|---|---|
| Completion rate by time of day differs by ≥ 30 points | *"You complete 85% of morning sessions but 35% of late-night ones (based on 24 sessions). Try moving some sessions earlier?"* |
| One subject's postponement rate is ≥ 2× the average | *"CN sessions get moved more often than others. Shorter CN sessions might be easier to start."* |
| Study time trend up, scores flat | *"You're studying more, but quiz scores haven't changed yet. Mixing in more practice and fewer re-reads usually helps."* |
| Scores trend up | *"Your DBMS quiz average rose from 48% to 71% over 3 weeks."* |

### 10.3 What we deliberately don't do
- No streak-loss messages ("You broke your 12-day streak!"), no countdowns designed to create anxiety, and no manipulative or guilt-based notifications. We show **active days this week** (for example 4/5) instead of fragile streaks.
- No camera, no emotion detection, no app or website monitoring, no idle tracking. Time comes **only** from sessions the student starts, lessons and quizzes.
- Notifications (if added later) are **opt-in**, limited to one daily summary and exam reminders, and the student can turn them off.

---

## 11. Integration with the other modules

| From → To | Mechanism | Example |
|---|---|---|
| Knowledge → Planner | `getTopicState`, `getWeakTopics` during task generation | Weak Normalization → relearn + practice tasks |
| Knowledge → Planner | `MasteryChanged` event | Big drop → "update plan?" suggestion |
| Exam Intelligence → Planner | `topic_priority_scores` | High-frequency topic → higher importance |
| Learn → Planner | `TopicCovered` event | LEARN task completed with *verified* evidence |
| Practice → Planner | `AssessmentEvaluated` event | PRACTICE task completed; attempt linked to the session |
| Planner → Learn / Practice | Block "Start" button | Opens the lesson or a generated practice set for that exact topic and starts a session timer |
| Planner → Analytics | Block and session status changes | Consistency metrics, daily snapshots |

The "Start" button matters: starting a block from the planner **automatically produces evidence**. It opens the right lesson or quiz, the session is timed, and the result is linked. Doing the planned work becomes the easiest path.

---

## 12. Data changes from this document

Applied to [database-schema.md](../database-schema.md):
1. **Partial unique index on `study_tasks`:** `(user_id, topic_id, scheduled_exam_id, task_type) NULLS NOT DISTINCT WHERE origin = 'AUTO' AND status IN ('PENDING', 'IN_PROGRESS')`, so task generation is idempotent (§ 5).
2. `study_schedules.params` documents the stored keys: `loadFactor`, `horizonDays`, `weightsVersion`, `capacityByDay`.

No other changes: *times missed*, *stuck*, *evidence level* and *completion ratio* are all **derived** from existing tables.

---

## 13. API outline (full contracts in `api-documentation.md`)

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/planner/today` | Reconcile (§ 7.1), repair if needed, return today's blocks + change summary |
| `GET /api/v1/planner/schedule?from&to` | Calendar view |
| `POST /api/v1/planner/rebuild` | REBUILD mode |
| `GET /api/v1/planner/feasibility` | Triage information per exam |
| `PATCH /api/v1/planner/blocks/{id}` | Move, resize, pin or unpin |
| `POST /api/v1/planner/blocks/{id}/start` | Start a session (and open the linked lesson or quiz) |
| `POST /api/v1/sessions/{id}/stop` | End a session |
| `GET/POST/PATCH /api/v1/planner/tasks` | Student tasks (assignments, custom) |
| `PUT /api/v1/availability` | Weekly slots + overrides |
| `GET /api/v1/analytics/progress?subjectId` | Dashboard data (§ 9) |
| `GET /api/v1/analytics/consistency` | Patterns and insights (§ 10) |

---

## 14. Frontend notes (Member 1)

- **Today view:** a vertical timeline. Each block has a Start button, status, and an evidence icon. A "what changed" banner appears after a repair.
- **Week view:** a calendar grid with drag-and-drop. Library choice is deferred to the frontend plan: **FullCalendar** (core is MIT; fast to build) vs a **custom grid with `dnd-kit`** (full control over styling). Both are free; neither is needed until Phase 9.
- **Triage panel:** shown only when a deadline isn't feasible. Options appear as clear buttons.
- **Timezone:** all display in the student's `timezone`. The backend uses **Luxon** for timezone-correct day boundaries. Pure UTC arithmetic would put "today" in the wrong place near midnight IST.

---

## 15. Edge cases

| Case | Handling |
|---|---|
| No availability set | Onboarding requires at least one slot. Until then the planner shows setup instructions, not an empty plan |
| No exams | Rolling 7-day plan from review-due topics, weak topics and the student's own tasks |
| Exam date already passed | Excluded. Its open AUTO tasks are cancelled |
| Exam today | Exam-day rule. Nothing for that subject after the exam's start time |
| Task longer than any free window | Split across days into blocks of at least 15 minutes |
| All windows taken by pinned blocks | Plan contains only the pinned blocks; feasibility warning if needed |
| Student studies at unplanned times | Sessions count toward tasks and analytics. The overlapped block (if any) is reconciled |
| Opening the app after a week away | Reconciliation marks all past blocks; a single repair (or a REBUILD if more than half the horizon passed); **one** summary message, not seven |
| Overlapping sessions (two tabs) | The API rejects starting a session while one is running |
| A topic is deleted | Its tasks cascade-delete; future blocks become buffer |
| Clock/timezone change | Day boundaries recomputed from `timezone`; past blocks unaffected |

---

## 16. Testing plan

| Test | Type |
|---|---|
| Capacity and load-factor rules, including clamps and the ±0.10 change limit | Unit |
| Priority formula values (§ 8 table reproduced exactly) | Unit |
| Feasibility check: feasible / infeasible / triage selection order | Unit |
| **Placement invariants** for random inputs: no overlaps · inside availability · ≤ daily planned minutes · before due date · prerequisite order · pinned blocks unchanged · no study on rest days | **Property-based** (`fast-check`) |
| Repair: only the necessary blocks change; uses buffer first; never exceeds the cap | Unit + property-based |
| Stuck-task and missed-slot detection thresholds | Unit |
| § 8 scenario snapshot | Snapshot test |
| Reconciliation is idempotent (opening the planner twice changes nothing the second time) | Integration (database) |
| Timezone: blocks around midnight IST land on the correct day | Unit |
| One student can't read or move another's blocks | Authorization test |

---

## 17. Open questions (resolved 2026-12-05, see development-roadmap.md § 9)

1. **Default load factor 0.75:** acceptable, or start more conservatively (0.65) for students who self-identify as procrastinators?
2. **Weekly Monday rebuild:** useful freshness, or should rebuilds only ever be manual / event-triggered? Recommendation: keep it, since pinned blocks are preserved anyway.
3. **Mastery changes suggest rather than auto-replan:** agreed?
4. **Calendar library:** decide in the frontend plan (FullCalendar vs custom `dnd-kit` grid).
