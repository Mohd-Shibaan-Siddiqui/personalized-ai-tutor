"""Titles, unit detection and rule-based topics (no database, no model)."""

import json
from pathlib import Path

import pytest

from app.ingestion.text import Line
from app.syllabus.rules import RawTopic, paragraph_topics, topics_from_lines
from app.syllabus.titles import clean_title, normalize_title, shorten
from app.syllabus.units import match_heading, parse_number, split_units


def line(text: str, *, bold: bool = False, size: float = 10, indent: float = 0) -> Line:
    return Line(text, 1, size, bold, indent)


def tree(topics: list[RawTopic]) -> list[object]:
    """Titles only, nested: ["A", ["a1", "a2"], "B"]."""
    out: list[object] = []
    for topic in topics:
        out.append(topic.title)
        if topic.children:
            out.append(tree(topic.children))
    return out


# ── Titles ──────────────────────────────────────────────────────────────────────


SHARED_TITLES = Path(__file__).parents[3] / "packages/contracts/fixtures/normalized-titles.json"


@pytest.mark.parametrize(
    ("title", "normalized"),
    [(c["title"], c["normalized"]) for c in json.loads(SHARED_TITLES.read_text("utf-8"))["cases"]],
)
def test_normalize_title_matches_node(title: str, normalized: str) -> None:
    # Node's titles.test.ts checks the same file: MERGE depends on both agreeing.
    assert normalize_title(title) == normalized


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("• Normalization.", "Normalization"),
        ("1.2 Functional dependencies;", "Functional dependencies"),
        ("(iv) Deadlock handling", "Deadlock handling"),
        ("a) Paging", "Paging"),
        ("Introduction (8 Hours)", "Introduction"),
        ("Query processing 10 hrs", "Query processing"),
        ("Database Design [CO3]", "Database Design"),
        ("Normal forms (CO1, CO2) (6 Lectures)", "Normal forms"),
        ("Sorting, searching etc.", "Sorting, searching"),
        ("Hashing (static", "Hashing static"),  # unbalanced bracket
        ("etc.", ""),
        ("— ", ""),
        ("1NF", "1NF"),  # a title that starts with a digit is not a list number
    ],
)
def test_clean_title(raw: str, clean: str) -> None:
    assert clean_title(raw) == clean


def test_shorten_cuts_at_a_word() -> None:
    title = "word " * 60
    short = shorten(title.strip())
    assert len(short) <= 200 and short.endswith("word…")


# ── Units ───────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("UNIT I", (1, "")),
        ("Unit 2: Relational Model", (2, "Relational Model")),
        ("UNIT – III Database Design (8 Hours)", (3, "Database Design")),
        ("Module three – Memory Management", (3, "Memory Management")),
        ("Module-4: File Systems [CO4]", (4, "File Systems")),
        ("unit iv. Transactions", (4, "Transactions")),
        ("UNIT-XII Advanced Topics", (12, "Advanced Topics")),
    ],
)
def test_unit_headings(text: str, expected: tuple[int, str]) -> None:
    assert match_heading(line(text)) == expected


@pytest.mark.parametrize(
    "text",
    [
        "Unitary matrices",
        "Units 1 and 2 are covered in the first test",
        "Unit Introduction",
        "Module Outcomes",
        "Unit 51: Too many",
        "Unit 3 " + "covers a great many things in a long sentence " * 4,  # not a heading
    ],
)
def test_not_unit_headings(text: str) -> None:
    assert match_heading(line(text)) is None


@pytest.mark.parametrize(
    ("token", "number"),
    [("1", 1), ("iv", 4), ("IX", 9), ("xii", 12), ("five", 5), ("Twelve", 12), ("q", None)],
)
def test_parse_number(token: str, number: int | None) -> None:
    assert parse_number(token) == number


def test_split_units_title_on_next_line_summary_table_and_end_markers() -> None:
    lines = [
        line("Course objectives: understand databases"),
        # A summary table first …
        line("Unit 1 Introduction"),
        line("Unit 2 Relational Model"),
        # … then the details. The longer copy of each unit wins.
        line("UNIT I"),
        line("Introduction"),
        line("Applications, purpose of database systems, view of data"),
        line("UNIT II"),
        line("Keys, relational algebra, SQL basics"),
        line("Text Books:"),
        line("Silberschatz, Database System Concepts"),
    ]
    units = split_units(lines, 10)
    assert [(u.number, u.title) for u in units] == [(1, "Introduction"), (2, "Relational Model")]
    assert units[0].text == "Applications, purpose of database systems, view of data"
    assert units[1].text == "Keys, relational algebra, SQL basics"  # the book is not in it


def test_a_topic_list_after_a_bare_heading_is_not_its_title() -> None:
    units = split_units([line("UNIT 1"), line("Arrays, stacks, queues, linked lists")], 10)
    assert units[0].title == ""
    assert units[0].text == "Arrays, stacks, queues, linked lists"


# ── Rule-based topics ───────────────────────────────────────────────────────────


def test_paragraph_with_heads_brackets_and_sentences() -> None:
    text = (
        "Applications, Purpose of DBMS, View of Data: abstraction, schemas; "
        "Normal forms (1NF, 2NF, BCNF). Indexing and Hashing - B+ tree, static hashing etc."
    )
    assert tree(paragraph_topics(text)) == [
        "Applications",
        "Purpose of DBMS",
        "View of Data",
        ["abstraction", "schemas"],
        "Normal forms",
        ["1NF", "2NF", "BCNF"],
        "Indexing and Hashing",
        ["B+ tree", "static hashing"],
    ]


def test_list_items_nest_by_indentation_and_numbering() -> None:
    lines = [
        line("Process Management", bold=True),
        line("• Processes"),
        line("– Process states", indent=12),
        line("* Threads"),
        line("1. Paging"),
        line("1.1 Page tables"),
        line("1.2 Translation look-aside buffer with a long"),
        line("name that wraps"),
        line("2. Segmentation"),
    ]
    assert tree(topics_from_lines(lines, 10)) == [
        "Process Management",
        [
            "Processes",
            ["Process states"],
            "Threads",
            "Paging",
            ["Page tables", "Translation look-aside buffer with a long name that wraps"],
            "Segmentation",
        ],
    ]


def test_a_list_item_is_split_only_when_it_is_clearly_a_list() -> None:
    assert tree(paragraph_topics("File concept, access methods, directory", single=True)) == [
        "File concept",
        "access methods",
        "directory",
    ]
    # Two parts, or long parts: one topic, as written.
    assert tree(paragraph_topics("Insertion, deletion", single=True)) == ["Insertion, deletion"]
    assert tree(
        paragraph_topics(
            "Design of a relational database schema from a conceptual model, keys, joins",
            single=True,
        )
    ) == ["Design of a relational database schema from a conceptual model, keys, joins"]
