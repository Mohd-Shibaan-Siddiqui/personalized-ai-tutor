"""SYLLABUS_EXTRACTION, the pipeline (phase-2-plan § 7):

1. Units by regex (units.py). Only if it finds none, live mode asks the model where the
   units start; otherwise the topics are returned without units.
2. Topics per unit: rules (mock mode) or one LLM call per unit, given ONLY that unit's
   text (so the model can't mix units or invent from elsewhere).
3. Prerequisites: rules (mock) or one LLM call that may only choose from the listed IDs.
4. Validation in code (validate.py) on everything, whichever source produced it.

Each LLM call takes the inference slot at BATCH priority, one call at a time, so a
student's chat request waits for at most one step, never for the whole job.
`progress` is called between steps; it raises if the job was cancelled.
"""

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Literal, Protocol

from pydantic import BaseModel

from app.core.errors import AppError
from app.ingestion.text import ExtractedText, Line
from app.llm.provider import GenerationOptions, LLMProvider
from app.llm.scheduler import InferenceScheduler, Priority
from app.llm.untrusted import unescape
from app.syllabus import prompts
from app.syllabus.rules import RawTopic, topics_from_lines
from app.syllabus.schemas import (
    DraftWarning,
    ExtractionInfo,
    LlmPrerequisites,
    LlmTopic,
    LlmUnitBoundaries,
    LlmUnitTopics,
    SyllabusDraft,
)
from app.syllabus.titles import normalize_title
from app.syllabus.units import UnitSection, split_units
from app.syllabus.validate import (
    RawPrerequisite,
    RawUnit,
    check_prerequisites,
    check_tree,
)

log = logging.getLogger("app.syllabus")

type Progress = Callable[[int], Awaitable[None]]

MAX_UNIT_CHARS = 10_000  # ~3k tokens: the unit, the prompt and the answer fit in 8k
MAX_BOUNDARY_LINES = 400
MAX_PREREQUISITE_TOPICS = 120


@dataclass(frozen=True)
class TopicRef:
    temp_id: str
    title: str
    unit_number: int | None


class TopicSource(Protocol):
    method: Literal["RULES", "LLM"]

    @property
    def model(self) -> str | None: ...

    async def find_units(self, text: ExtractedText) -> list[UnitSection]: ...

    async def unit_topics(
        self, section: UnitSection, body_size: float, existing: list[str]
    ) -> RawUnit: ...

    async def prerequisites(self, topics: list[TopicRef]) -> list[RawPrerequisite] | None:
        """None: suggestions unavailable this time (the draft gets a warning)."""
        ...


async def extract_draft(
    text: ExtractedText, source: TopicSource, existing: list[str], progress: Progress
) -> SyllabusDraft:
    sections = split_units(text.lines, text.body_size) or await source.find_units(text)
    await progress(20)

    units: list[RawUnit] = []
    loose: RawUnit | None = None
    if sections:
        for done, section in enumerate(sections, start=1):
            units.append(await source.unit_topics(section, text.body_size, existing))
            await progress(20 + 65 * done // len(sections))
    else:
        loose = await source.unit_topics(UnitSection(0, "", text.lines), text.body_size, existing)
        await progress(85)

    tree = check_tree(units, loose, check_source=source.method == "LLM")
    refs = [TopicRef(t.id, t.title, u.unit_number) for u in tree.units for t in u.topics]
    refs += [TopicRef(t.id, t.title, None) for t in tree.topics_without_unit]
    suggestions = await source.prerequisites(refs) if len(refs) >= 2 else []
    await progress(95)

    warnings = list(tree.warnings)
    if suggestions is None:
        warnings.append(
            DraftWarning(
                code="PREREQUISITES_UNAVAILABLE",
                message="Prerequisites could not be suggested this time. You can add them "
                "by hand after saving.",
            )
        )
        suggestions = []
    prerequisites, dropped = check_prerequisites(suggestions, tree.index)
    return SyllabusDraft(
        units=tree.units,
        topics_without_unit=tree.topics_without_unit,
        suggested_prerequisites=prerequisites,
        warnings=warnings + dropped,
        extraction=ExtractionInfo(
            method=source.method,
            model=source.model,
            prompt_version=prompts.PROMPT_VERSION if source.method == "LLM" else None,
            page_count=text.page_count,
        ),
    )


# ── Mock mode: rules only ──────────────────────────────────────────────────────


class RuleSource:
    """Deterministic (phase-2-plan P2-8): the same file always gives the same draft."""

    method: Literal["RULES", "LLM"] = "RULES"

    @property
    def model(self) -> str | None:
        return None

    async def find_units(self, text: ExtractedText) -> list[UnitSection]:
        return []

    async def unit_topics(
        self, section: UnitSection, body_size: float, existing: list[str]
    ) -> RawUnit:
        topics = topics_from_lines(section.lines, body_size)
        return RawUnit(section.number, section.title, topics, source_text=section.text)

    async def prerequisites(self, topics: list[TopicRef]) -> list[RawPrerequisite] | None:
        """A topic whose title contains another topic's whole title builds on it:
        "SQL" -> "Advanced SQL Queries" (HELPFUL). Simple, explainable, no guessing."""
        found: list[RawPrerequisite] = []
        words = {t.temp_id: f" {normalize_title(t.title)} " for t in topics}
        for basic in topics:
            for advanced in topics:
                inner, outer = words[basic.temp_id], words[advanced.temp_id]
                if basic is not advanced and inner != outer and inner in outer:
                    found.append(RawPrerequisite(basic.temp_id, advanced.temp_id, "HELPFUL"))
        return found


# ── Live mode: the LLM, checked by code ─────────────────────────────────────────

_OPTIONS = GenerationOptions(temperature=0.1, max_tokens=3000, system=prompts.SYSTEM)


class LlmSource:
    method: Literal["RULES", "LLM"] = "LLM"

    def __init__(self, llm: LLMProvider, scheduler: InferenceScheduler) -> None:
        self._llm = llm
        self._scheduler = scheduler
        self._rules = RuleSource()

    @property
    def model(self) -> str | None:
        return self._llm.model_name

    async def _ask[T: BaseModel](self, prompt: str, schema: type[T], step: str) -> T:
        async with self._scheduler.slot(Priority.BATCH):
            result = await self._llm.generate_structured(prompt, schema, _OPTIONS)
        log.info(
            "syllabus step done",
            extra={
                "step": step,
                "latencyMs": result.latency_ms,
                "promptTokens": result.prompt_tokens,
                "completionTokens": result.completion_tokens,
                "attempts": result.attempts,
            },
        )
        return result.value

    async def find_units(self, text: ExtractedText) -> list[UnitSection]:
        lines = text.lines[:MAX_BOUNDARY_LINES]
        numbered = "\n".join(f"{i}: {line.text[:120]}" for i, line in enumerate(lines, 1))
        try:
            answer = await self._ask(
                prompts.unit_boundaries_prompt(numbered), LlmUnitBoundaries, "units"
            )
        except AppError as error:
            if error.code != "MODEL_OUTPUT_INVALID":
                raise
            return []
        return _sections_from_boundaries(answer, lines)

    async def unit_topics(
        self, section: UnitSection, body_size: float, existing: list[str]
    ) -> RawUnit:
        text = section.text
        truncated = len(text) > MAX_UNIT_CHARS
        if truncated:
            text = text[:MAX_UNIT_CHARS].rsplit("\n", 1)[0]
        prompt = prompts.unit_topics_prompt(section.number, section.title, text, existing)
        try:
            answer = await self._ask(prompt, LlmUnitTopics, f"unit {section.number}")
        except AppError as error:
            if error.code != "MODEL_OUTPUT_INVALID":
                raise  # MODEL_UNAVAILABLE: the whole job is retried later
            fallback = await self._rules.unit_topics(section, body_size, existing)
            fallback.by_rules_fallback = True
            return fallback
        topics = [_raw_topic(t) for t in answer.topics]
        return RawUnit(section.number, section.title, topics, source_text=text, truncated=truncated)

    async def prerequisites(self, topics: list[TopicRef]) -> list[RawPrerequisite] | None:
        listed = topics[:MAX_PREREQUISITE_TOPICS]
        lines = "\n".join(
            f"{t.temp_id}: {t.title}" + (f" (Unit {t.unit_number})" if t.unit_number else "")
            for t in listed
        )
        try:
            answer = await self._ask(
                prompts.prerequisites_prompt(lines), LlmPrerequisites, "prerequisites"
            )
        except AppError as error:
            if error.code != "MODEL_OUTPUT_INVALID":
                raise
            return None
        return [
            RawPrerequisite(p.requires_topic_id, p.topic_id, p.strength)
            for p in answer.prerequisites
        ]


def _raw_topic(topic: LlmTopic) -> RawTopic:
    return RawTopic(
        unescape(topic.title),
        [
            RawTopic(
                unescape(sub.title), [RawTopic(unescape(leaf.title)) for leaf in sub.subtopics]
            )
            for sub in topic.subtopics
        ],
        [unescape(o) for o in topic.learning_objectives],
        topic.estimated_minutes,
        topic.difficulty,
    )


def _sections_from_boundaries(answer: LlmUnitBoundaries, lines: list[Line]) -> list[UnitSection]:
    """Only boundaries that point at real lines, in increasing order, numbers unique."""
    starts: list[tuple[int, int, str]] = []
    for unit in answer.units:
        line_number = unit.first_line
        if not 1 <= line_number <= len(lines):
            continue
        if starts and (line_number <= starts[-1][0] or unit.unit_number in {s[1] for s in starts}):
            continue
        starts.append((line_number, unit.unit_number, unescape(unit.title)))
    sections: list[UnitSection] = []
    for i, (line_number, number, title) in enumerate(starts):
        end = starts[i + 1][0] - 1 if i + 1 < len(starts) else len(lines)
        sections.append(UnitSection(number, title, lines[line_number:end]))  # after heading
    return sections
