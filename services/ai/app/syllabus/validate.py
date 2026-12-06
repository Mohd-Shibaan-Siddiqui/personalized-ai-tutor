"""Validation in code (phase-2-plan § 7): whatever produced the tree (rules or the LLM),
these checks make the draft safe for Node and honest for the student.

Tree: titles cleaned and shortened to 200 characters; siblings with the same normalized
title merged (their subtopics too); nothing deeper than depth 3 (deeper items move up
to depth 3); numbers clamped to the database ranges; at most MAX_TOPICS topics.

Prerequisites: suggestions are dropped if they name an unknown topic, link a topic to
itself or to its own ancestor/descendant (a parent "requiring" its own subtopic says
nothing), repeat a link, or would close a cycle. Links are tried in the order given, so
the earlier (more confident) one wins.

Every change the student should know about becomes a warning.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field

from app.syllabus.rules import RawTopic
from app.syllabus.schemas import (
    DraftTopic,
    DraftUnit,
    DraftWarning,
    SuggestedPrerequisite,
    WarningCode,
)
from app.syllabus.titles import clean_title, normalize_title, shorten

MAX_DEPTH = 3  # topics.depth CHECK 0–3
MAX_TOPICS = 500
MAX_OBJECTIVES = 20
MAX_OBJECTIVE_CHARS = 300
LONG_TITLE = 120  # longer reads like a sentence, not a topic name
MAX_UNIT_NUMBER = 50


@dataclass
class RawUnit:
    number: int
    title: str
    topics: list[RawTopic]
    source_text: str = ""  # for the "not in the source" check (LLM output)
    truncated: bool = False  # the unit text sent to the model was cut
    by_rules_fallback: bool = False  # the model's answer was unusable


@dataclass(frozen=True)
class RawPrerequisite:
    from_temp_id: str  # the prerequisite
    to_temp_id: str  # the topic that needs it
    strength: str  # "REQUIRED" | "HELPFUL"


@dataclass
class TreeIndex:
    """What prerequisite checks need: every topic ID, its title, and its ancestors."""

    titles: dict[str, str] = field(default_factory=dict)
    ancestors: dict[str, set[str]] = field(default_factory=dict)
    top_level: list[str] = field(default_factory=list)  # depth-0 topic IDs, in order


@dataclass
class CheckedTree:
    units: list[DraftUnit]
    topics_without_unit: list[DraftTopic]
    warnings: list[DraftWarning]
    index: TreeIndex


class _Builder:
    def __init__(self, check_source: bool) -> None:
        self.next_id = 0
        self.count = 0
        self.warnings: list[DraftWarning] = []
        self.index = TreeIndex()
        self.check_source = check_source
        self.limit_warned = False

    def temp_id(self) -> str:
        self.next_id += 1
        return f"tmp-{self.next_id}"

    def warn(self, code: WarningCode, message: str, temp_id: str | None = None) -> None:
        self.warnings.append(DraftWarning(code=code, message=message, temp_id=temp_id))

    def topics(
        self, raw: list[RawTopic], depth: int, ancestors: tuple[str, ...], source: str
    ) -> list[DraftTopic]:
        out: list[DraftTopic] = []
        for topic in _merge_siblings(raw, depth, self):
            if self.count >= MAX_TOPICS:
                if not self.limit_warned:
                    self.limit_warned = True
                    self.warn(
                        "TOO_MANY_TOPICS",
                        f"Only the first {MAX_TOPICS} topics were kept. Check the end of "
                        "the syllabus and add anything missing by hand.",
                    )
                break
            title = shorten(topic.title)
            temp_id = self.temp_id()
            self.count += 1
            if len(topic.title) > LONG_TITLE:
                self.warn(
                    "LONG_TITLE",
                    f"“{shorten(title, 60)}” is long for a topic name. Consider shortening "
                    "it or splitting it.",
                    temp_id,
                )
            if depth == 0 and not topic.children and len(normalize_title(title).split()) == 1:
                self.warn(
                    "SINGLE_WORD_TOPIC",
                    f"“{title}” is a single word. Check that it is a whole topic and not "
                    "part of a longer title.",
                    temp_id,
                )
            if self.check_source and source and not _in_source(title, source):
                self.warn(
                    "NOT_IN_SOURCE",
                    f"“{title}” does not appear in the syllabus text. The model may have "
                    "added it: keep it only if it belongs.",
                    temp_id,
                )
            self.index.titles[temp_id] = title
            self.index.ancestors[temp_id] = set(ancestors)
            if depth == 0:
                self.index.top_level.append(temp_id)
            children = self.topics(topic.children, depth + 1, (*ancestors, temp_id), source)
            out.append(
                DraftTopic(
                    id=temp_id,
                    title=title,
                    position=len(out),
                    learning_objectives=_objectives(topic.learning_objectives),
                    estimated_minutes=_in_range(topic.estimated_minutes, 1, 1000),
                    difficulty=_in_range(topic.difficulty, 1, 5),
                    syllabus_weight=1.0,
                    source="EXTRACTED",
                    children=children,
                )
            )
        return out


def check_tree(
    units: list[RawUnit], loose: RawUnit | None = None, *, check_source: bool
) -> CheckedTree:
    """`loose`: the topics found when the syllabus has no units (its number is unused)."""
    builder = _Builder(check_source)
    checked_units: list[DraftUnit] = []
    used_numbers: set[int] = set()
    for unit in sorted(units, key=lambda u: u.number):
        unit_id = builder.temp_id()
        number = unit.number
        if number in used_numbers or not 1 <= number <= MAX_UNIT_NUMBER:
            number = next(n for n in range(1, MAX_UNIT_NUMBER + 1) if n not in used_numbers)
            builder.warn(
                "UNIT_RENUMBERED",
                f"A unit was numbered {unit.number}, which was already used or out of "
                f"range; it is now Unit {number}.",
                unit_id,
            )
        used_numbers.add(number)
        title = shorten(clean_title(unit.title)) or f"Unit {number}"
        if unit.truncated:
            builder.warn(
                "UNIT_TEXT_TRUNCATED",
                f"Unit {number} is very long; only its beginning was read. Check its topics.",
                unit_id,
            )
        if unit.by_rules_fallback:
            builder.warn(
                "UNIT_EXTRACTED_BY_RULES",
                f"The model's answer for Unit {number} was unusable, so its topics were "
                "read by simple rules. Check them carefully.",
                unit_id,
            )
        topics = builder.topics(unit.topics, 0, (), unit.source_text)
        if not topics:
            builder.warn(
                "EMPTY_UNIT",
                f"No topics were found in Unit {number}. Add them by hand.",
                unit_id,
            )
        checked_units.append(DraftUnit(id=unit_id, unit_number=number, title=title, topics=topics))

    without_unit = builder.topics(loose.topics, 0, (), loose.source_text) if loose else []
    if not units:
        builder.warn(
            "NO_UNITS_FOUND",
            "No units (“Unit 1”, “Module 2”…) were found, so the topics are not grouped. "
            "Add units and move the topics into them.",
        )
    return CheckedTree(checked_units, without_unit, builder.warnings, builder.index)


def check_prerequisites(
    suggestions: Iterable[RawPrerequisite], index: TreeIndex
) -> tuple[list[SuggestedPrerequisite], list[DraftWarning]]:
    kept: dict[tuple[str, str], SuggestedPrerequisite] = {}
    requires: dict[str, set[str]] = {}  # topic -> its prerequisites (accepted so far)
    dropped = {"unknown": 0, "self": 0, "family": 0, "cycle": 0}

    for s in suggestions:
        source, target = s.from_temp_id, s.to_temp_id
        if source not in index.titles or target not in index.titles:
            dropped["unknown"] += 1
            continue
        if source == target:
            dropped["self"] += 1
            continue
        if source in index.ancestors[target] or target in index.ancestors[source]:
            dropped["family"] += 1
            continue
        strength = "REQUIRED" if s.strength == "REQUIRED" else "HELPFUL"
        if (source, target) in kept:
            if strength == "REQUIRED":  # the stronger claim wins, once
                kept[(source, target)] = kept[(source, target)].model_copy(
                    update={"strength": "REQUIRED"}
                )
            continue
        if _reaches(requires, source, target):
            dropped["cycle"] += 1  # target is already (indirectly) needed by source
            continue
        requires.setdefault(target, set()).add(source)
        kept[(source, target)] = SuggestedPrerequisite(
            from_temp_id=source,
            to_temp_id=target,
            strength=strength,
        )

    reasons = {
        "unknown": "named topics that are not in the draft",
        "self": "linked a topic to itself",
        "family": "linked a topic to its own subtopic or parent",
        "cycle": "would have formed a loop",
    }
    warnings = [
        DraftWarning(
            code="PREREQUISITES_DROPPED",
            message=f"{n} suggested prerequisite{'s' if n > 1 else ''} removed: "
            f"{'they' if n > 1 else 'it'} {reasons[key]}.",
        )
        for key, n in dropped.items()
        if n
    ]
    return list(kept.values()), warnings


# ── Helpers ─────────────────────────────────────────────────────────────────────


def _merge_siblings(raw: list[RawTopic], depth: int, builder: _Builder) -> list[RawTopic]:
    """Cleaned titles, duplicates merged, and anything below MAX_DEPTH lifted up."""
    merged: dict[str, RawTopic] = {}
    for topic in raw:
        title = clean_title(topic.title)
        key = normalize_title(title)
        if not key:
            continue
        children = topic.children
        if depth == MAX_DEPTH and children:
            builder.warn(
                "DEPTH_FLATTENED",
                f"“{shorten(title, 60)}” had more levels below it than allowed (3); they "
                "were moved up.",
            )
            itself = RawTopic(
                title,
                [],
                list(topic.learning_objectives),
                topic.estimated_minutes,
                topic.difficulty,
            )
            _add(merged, key, itself, builder, depth)
            for extra in _flatten(children):
                extra_title = clean_title(extra.title)
                extra_key = normalize_title(extra_title)
                if extra_key:
                    _add(merged, extra_key, RawTopic(extra_title), builder, depth)
            continue
        _add(
            merged,
            key,
            RawTopic(
                title,
                list(children),
                list(topic.learning_objectives),
                topic.estimated_minutes,
                topic.difficulty,
            ),
            builder,
            depth,
        )
    return list(merged.values())


def _add(
    merged: dict[str, RawTopic], key: str, topic: RawTopic, builder: _Builder, depth: int
) -> None:
    existing = merged.get(key)
    if existing is None:
        merged[key] = topic
        return
    builder.warn(
        "DUPLICATE_MERGED",
        f"“{shorten(existing.title, 60)}” appeared twice at the same level; the copies "
        "were merged.",
    )
    existing.children.extend(topic.children)
    existing.learning_objectives.extend(topic.learning_objectives)
    existing.estimated_minutes = existing.estimated_minutes or topic.estimated_minutes
    existing.difficulty = existing.difficulty or topic.difficulty


def _flatten(topics: list[RawTopic]) -> list[RawTopic]:
    out: list[RawTopic] = []
    for topic in topics:
        out.append(topic)
        out.extend(_flatten(topic.children))
    return out


def _objectives(values: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = " ".join(value.split())[:MAX_OBJECTIVE_CHARS]
        key = normalize_title(text)
        if key and key not in seen:
            seen.add(key)
            out.append(text)
    return out[:MAX_OBJECTIVES]


def _in_range(value: int | None, low: int, high: int) -> int | None:
    return value if value is not None and low <= value <= high else None


_STOP = {"the", "and", "of", "to", "in", "for", "on", "a", "an", "its", "with", "by", "vs"}


def _in_source(title: str, source: str) -> bool:
    """At least half of the title's meaningful words occur in the source text."""
    words = [w for w in normalize_title(title).split() if w not in _STOP and len(w) > 2]
    if not words:
        return True
    haystack = f" {normalize_title(source)} "
    found = sum(1 for w in words if f" {w}" in haystack)  # word starts: "normal" ~ "normal…"
    return found * 2 >= len(words)


def _reaches(requires: dict[str, set[str]], start: str, goal: str) -> bool:
    """Does `start` (transitively) require `goal`? Then goal -> start closes a loop."""
    stack, seen = [start], set()
    while stack:
        node = stack.pop()
        if node == goal:
            return True
        if node in seen:
            continue
        seen.add(node)
        stack.extend(requires.get(node, ()))
    return False
