"""The syllabus extraction job: its input (payload, written by Node), its output (the
draft tree, read by Node), and the shapes the LLM must return in live mode.

The draft follows api-documentation.md § 7.3 with temporary IDs ("tmp-1", …) and
`suggestedPrerequisites`; Node assigns real IDs when the student confirms (step 7).
Pydantic is the source of truth for this output; Node checks it with Zod against the
shared fixture packages/contracts/fixtures/syllabus-draft.json (phase-2-plan § 7).
"""

from typing import Literal
from uuid import UUID

from pydantic import Field

from app.schemas.common import CamelModel

# ── Job payload (Node → Python) ─────────────────────────────────────────────────


class ExistingTopic(CamelModel):
    title: str = Field(max_length=200)


class SyllabusExtractionPayload(CamelModel):
    document_id: UUID
    subject_id: UUID
    # The subject's current topic titles. Live mode asks the model to reuse them when
    # the syllabus means the same topic, so MERGE (step 7) matches instead of duplicating.
    existing_topics: list[ExistingTopic] = Field(default_factory=list, max_length=2000)


# ── Draft (the job result) ──────────────────────────────────────────────────────

TempId = str  # "tmp-<n>", unique across units and topics of one draft

WarningCode = Literal[
    "NO_UNITS_FOUND",
    "EMPTY_UNIT",
    "DUPLICATE_MERGED",
    "DEPTH_FLATTENED",
    "LONG_TITLE",
    "SINGLE_WORD_TOPIC",
    "NOT_IN_SOURCE",
    "UNIT_TEXT_TRUNCATED",
    "UNIT_EXTRACTED_BY_RULES",
    "UNIT_RENUMBERED",
    "TOO_MANY_TOPICS",
    "PREREQUISITES_DROPPED",
    "PREREQUISITES_UNAVAILABLE",
]


class DraftWarning(CamelModel):
    code: WarningCode
    message: str  # safe to show the student
    temp_id: TempId | None = None  # the unit or topic it is about, if any


class DraftTopic(CamelModel):
    id: TempId
    title: str
    position: int
    learning_objectives: list[str]
    estimated_minutes: int | None
    difficulty: int | None
    syllabus_weight: float
    source: Literal["EXTRACTED"]
    children: list["DraftTopic"]


class DraftUnit(CamelModel):
    id: TempId
    unit_number: int
    title: str
    topics: list[DraftTopic]


class SuggestedPrerequisite(CamelModel):
    """`fromTempId` must be learned before `toTempId` (the arrow in the prerequisite
    graph points from the prerequisite to the topic that needs it)."""

    from_temp_id: TempId
    to_temp_id: TempId
    strength: Literal["REQUIRED", "HELPFUL"]


class ExtractionInfo(CamelModel):
    method: Literal["RULES", "LLM"]  # mock mode: rules only (phase-2-plan P2-8)
    model: str | None
    prompt_version: str | None
    page_count: int


class SyllabusDraft(CamelModel):
    units: list[DraftUnit]
    topics_without_unit: list[DraftTopic]
    suggested_prerequisites: list[SuggestedPrerequisite]
    warnings: list[DraftWarning]
    extraction: ExtractionInfo


# ── LLM output shapes (live mode) ───────────────────────────────────────────────
# Kept small and shallow: a 4B model is more reliable with simple shapes. Limits keep
# one answer inside the context window; code validates everything again afterwards.


class LlmLeaf(CamelModel):
    title: str = Field(min_length=1, max_length=200)


class LlmSubtopic(CamelModel):
    title: str = Field(min_length=1, max_length=200)
    subtopics: list[LlmLeaf] = Field(default_factory=list, max_length=20)


class LlmTopic(CamelModel):
    title: str = Field(min_length=1, max_length=200)
    learning_objectives: list[str] = Field(default_factory=list, max_length=3)
    estimated_minutes: int = Field(ge=10, le=600)
    difficulty: int = Field(ge=1, le=5)
    subtopics: list[LlmSubtopic] = Field(default_factory=list, max_length=25)


class LlmUnitTopics(CamelModel):
    topics: list[LlmTopic] = Field(max_length=40)


class LlmUnitBoundary(CamelModel):
    unit_number: int = Field(ge=1, le=50)
    title: str = Field(min_length=1, max_length=200)
    first_line: int = Field(ge=1, description="Number of the line where the unit starts")


class LlmUnitBoundaries(CamelModel):
    units: list[LlmUnitBoundary] = Field(max_length=50)


class LlmPrerequisite(CamelModel):
    topic_id: TempId = Field(pattern=r"^tmp-\d+$", examples=["tmp-7"])
    requires_topic_id: TempId = Field(pattern=r"^tmp-\d+$", examples=["tmp-3"])
    strength: Literal["REQUIRED", "HELPFUL"]


class LlmPrerequisites(CamelModel):
    prerequisites: list[LlmPrerequisite] = Field(max_length=60)
