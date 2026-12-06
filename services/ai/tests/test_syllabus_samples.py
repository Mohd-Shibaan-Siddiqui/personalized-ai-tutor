"""The whole rule-based pipeline (mock mode) on three realistic syllabi: a plain-text
Indian university syllabus, a Markdown one and a generated PDF. Also writes and checks
the contract fixture that Node's tests validate (phase-2-plan § 7).
"""

import json
import os
from pathlib import Path

import pytest

from app.ingestion.text import extract_text
from app.syllabus.extract import RuleSource, extract_draft
from app.syllabus.schemas import DraftTopic, SyllabusDraft
from tests.samples import DATA_STRUCTURES, SYLLABI, write_pdf

pytestmark = pytest.mark.anyio

CONTRACT_FIXTURE = Path(__file__).parents[3] / "packages/contracts/fixtures/syllabus-draft.json"


async def draft_of(path: Path) -> SyllabusDraft:
    progress: list[int] = []

    async def report(percent: int) -> None:
        progress.append(percent)

    draft = await extract_draft(
        extract_text(path, path.suffix[1:]),  # type: ignore[arg-type]
        RuleSource(),
        [],
        report,
    )
    assert progress == sorted(progress) and progress[-1] == 95  # only moves forward
    return draft


def titles(topics: list[DraftTopic]) -> list[str]:
    return [t.title for t in topics]


def all_titles(draft: SyllabusDraft) -> list[str]:
    def walk(topics: list[DraftTopic]) -> list[str]:
        return [t for topic in topics for t in [topic.title, *walk(topic.children)]]

    return [u.title for u in draft.units] + [t for u in draft.units for t in walk(u.topics)]


def find(draft: SyllabusDraft, title: str) -> DraftTopic:
    def walk(topics: list[DraftTopic]) -> DraftTopic | None:
        for topic in topics:
            if topic.title == title:
                return topic
            if found := walk(topic.children):
                return found
        return None

    for unit in draft.units:
        if topic := walk(unit.topics):
            return topic
    raise AssertionError(f"{title!r} not in the draft")


async def test_plain_text_syllabus() -> None:
    draft = await draft_of(SYLLABI / "dbms.txt")
    assert [(u.unit_number, u.title) for u in draft.units] == [
        (1, "Introduction"),
        (2, "Relational Model and SQL"),
        (3, "Database Design"),
        (4, "Transactions and Concurrency Control"),
        (5, "Storage and Indexing"),
    ]
    assert titles(find(draft, "Normalization").children) == [
        "Functional dependencies",
        "1NF",
        "2NF",
        "3NF",
        "BCNF",
    ]
    assert titles(find(draft, "Keys").children)[0] == "Super key"
    every_title = " | ".join(all_titles(draft))
    assert "Silberschatz" not in every_title  # text books are not topics
    assert "understand" not in every_title  # nor the course objectives before Unit I
    # The containment rule: "SQL" before "Advanced SQL".
    sql, advanced = find(draft, "SQL"), find(draft, "Advanced SQL")
    assert [(p.from_temp_id, p.to_temp_id) for p in draft.suggested_prerequisites] == [
        (sql.id, advanced.id)
    ]
    assert draft.extraction.model_dump() == {
        "method": "RULES",
        "model": None,
        "promptVersion": None,
        "pageCount": 1,
    }


async def test_markdown_syllabus() -> None:
    draft = await draft_of(SYLLABI / "operating-systems.md")
    assert [u.title for u in draft.units] == [
        "Introduction and Processes",
        "Synchronization and Deadlocks",
        "Memory Management",
        "File Systems and Storage",
    ]
    assert titles(find(draft, "Paging").children) == [
        "Page tables",
        "Translation look-aside buffer",
    ]
    assert titles(find(draft, "page replacement").children) == ["FIFO", "LRU", "Optimal"]
    assert titles(find(draft, "File system interface").children) == [
        "File concept",
        "access methods",
        "directory structure",
    ]
    assert "Galvin" not in " | ".join(all_titles(draft))  # references
    assert "explain how" not in " | ".join(all_titles(draft))  # course outcomes


async def test_pdf_syllabus(tmp_path: Path) -> None:
    draft = await draft_of(write_pdf(tmp_path / "ds.pdf", DATA_STRUCTURES))
    assert [u.title for u in draft.units] == [
        "Arrays and Linked Lists",
        "Stacks and Queues",
        "Trees",
        "Graphs",
    ]
    assert titles(find(draft, "Linked lists").children) == [
        "Singly linked lists",
        "Doubly and circular linked lists",
    ]
    # A list item wrapped onto the next PDF line stays one item.
    assert "applications in expression evaluation" in titles(find(draft, "Stacks").children)
    assert titles(draft.units[3].topics) == [
        "Graph representation",
        "Breadth-first search",
        "Depth-first search",
        "Shortest paths",
        "Minimum spanning trees",
    ]
    assert draft.extraction.page_count == 2


async def test_contract_fixture_is_current() -> None:
    """packages/contracts/fixtures/syllabus-draft.json is this draft, exactly. Node's
    tests check it against Node's Zod schema, so the two sides can't drift silently.
    After an intended change: UPDATE_CONTRACT_FIXTURES=1 npm run test:ai, then commit.
    """
    draft = await draft_of(SYLLABI / "dbms.txt")
    current = json.dumps(draft.model_dump(mode="json", by_alias=True), indent=2) + "\n"
    if os.environ.get("UPDATE_CONTRACT_FIXTURES") == "1":
        CONTRACT_FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        CONTRACT_FIXTURE.write_text(current, "utf-8", newline="\n")
    assert CONTRACT_FIXTURE.exists(), "run UPDATE_CONTRACT_FIXTURES=1 npm run test:ai"
    assert CONTRACT_FIXTURE.read_text("utf-8") == current, (
        "The syllabus draft changed: run UPDATE_CONTRACT_FIXTURES=1 npm run test:ai, "
        "check the diff, and update Node's Zod schema if the shape changed."
    )
