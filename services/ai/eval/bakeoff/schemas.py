"""Output schemas for the structured bake-off tasks, shaped like the real Phase 4-5
outputs (diagram JSON, quiz question, rubric judgment). "Valid" means: parses AND passes
these models' checks, on the FIRST try (no retry), as ai-architecture § 2.4 requires.
"""

from typing import Literal, Self

from pydantic import BaseModel, Field, model_validator


class DiagramNode(BaseModel):
    id: str = Field(pattern=r"^n\d+$", examples=["n1"])
    label: str = Field(min_length=1, max_length=40)


class DiagramEdge(BaseModel):
    source: str
    target: str
    label: str | None = Field(default=None, max_length=30)


class Diagram(BaseModel):
    kind: Literal["flowchart", "concept_map"]
    title: str = Field(min_length=1, max_length=80)
    nodes: list[DiagramNode] = Field(min_length=3, max_length=15)
    edges: list[DiagramEdge] = Field(min_length=2, max_length=25)

    @model_validator(mode="after")
    def edges_use_known_nodes(self) -> Self:
        ids = {node.id for node in self.nodes}
        if len(ids) != len(self.nodes):
            raise ValueError("node ids must be unique")
        unknown = {e.source for e in self.edges} | {e.target for e in self.edges}
        if missing := unknown - ids:
            raise ValueError(f"edges refer to unknown nodes: {sorted(missing)}")
        return self


class QuizOption(BaseModel):
    label: Literal["A", "B", "C", "D"]
    text: str = Field(min_length=1, max_length=200)


class QuizQuestion(BaseModel):
    stem: str = Field(min_length=15, max_length=400)
    options: list[QuizOption] = Field(min_length=4, max_length=4)
    correct: Literal["A", "B", "C", "D"]
    explanation: str = Field(min_length=10, max_length=600)

    @model_validator(mode="after")
    def labels_are_a_to_d(self) -> Self:
        if sorted(o.label for o in self.options) != ["A", "B", "C", "D"]:
            raise ValueError("options must be labelled A, B, C, D exactly once")
        return self


class CriterionScore(BaseModel):
    criterion: str = Field(min_length=1, max_length=120)
    awarded: float = Field(ge=0)
    maximum: float = Field(gt=0)
    evidence_quote: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def not_above_maximum(self) -> Self:
        if self.awarded > self.maximum:
            raise ValueError("awarded marks exceed the maximum")
        return self


class RubricJudgment(BaseModel):
    # No total: in the product, totals are computed by code, never by the model.
    criteria: list[CriterionScore] = Field(min_length=1, max_length=8)
    feedback: str = Field(min_length=10, max_length=800)


SCHEMAS: dict[str, type[BaseModel]] = {
    "diagram": Diagram,
    "quiz": QuizQuestion,
    "rubric": RubricJudgment,
}
