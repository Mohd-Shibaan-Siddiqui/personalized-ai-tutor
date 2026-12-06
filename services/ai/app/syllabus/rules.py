"""Rule-based topics (phase-2-plan P2-8): no LLM, deterministic, used in mock mode and as
the fallback when the model's answer for a unit is unusable.

Syllabi write a unit's contents in three ways, often mixed:

1. Lists: "• Normalization" with "  – 1NF" under it, or "1.2 Normalization" /
   "1.2.1 1NF". Nesting comes from the numbering if there is one, otherwise from the
   indentation (ranked, so 2-space and 4-space styles both work).
2. Sub-headings: a bold or larger short line; the items after it become its subtopics.
3. Paragraphs: "Introduction: applications, purpose; Normal forms (1NF, 2NF, 3NF)."
   Sentences and ";" separate topics. "Head: a, b" and "Head – a, b" make a topic with
   subtopics. "Title (a, b, c)" makes subtopics from the brackets. Otherwise commas
   separate topics.
"""

import re
from dataclasses import dataclass, field

from app.ingestion.text import Line
from app.syllabus.titles import clean_title, normalize_title

# A list item: bullet characters, or "1." "1.2" "a)" "(iv)" followed by text.
_BULLET = re.compile(r"^\s*(?:[•●○◦▪▫■□►▸‣⁃∙·*+>]|[-–—](?=\s))\s*")
_NUMBERED = re.compile(r"^\s*(?P<num>\d{1,2}(?:\.\d{1,2}){0,3})(?:[.)\]:]|(?<=\d)(?=\s))\s+(?=\S)")
_LETTERED = re.compile(r"^\s*\(?(?:[a-z]|[ivx]{1,5})[.)\]]\s+(?=\S)", re.IGNORECASE)
_HEAD_SPLIT = re.compile(r"^(?P<head>[^:–—]{2,300}?)\s*(?::|\s[-–—]\s)\s*(?P<rest>.+)$")
_SENTENCE_END = re.compile(r"(?<!\be\.g)(?<!\bi\.e)(?<!\betc)\.\s+(?=[A-Z0-9])")
_INDENT_TOLERANCE = 2.5


@dataclass
class RawTopic:
    title: str
    children: list["RawTopic"] = field(default_factory=list)
    learning_objectives: list[str] = field(default_factory=list)
    estimated_minutes: int | None = None
    difficulty: int | None = None


@dataclass
class _Item:
    """One list item, heading or paragraph of the unit, before nesting."""

    kind: str  # "item" | "heading" | "paragraph"
    text: str
    indent: float = 0.0
    numbered_depth: int | None = None  # "1.2" -> 1, "1.2.3" -> 2 (None: not numbered)
    level: int = 0


# ── Public ──────────────────────────────────────────────────────────────────────


def topics_from_lines(lines: list[Line], body_size: float) -> list[RawTopic]:
    items = _items(lines, body_size)
    topics: list[RawTopic] = []
    heading: RawTopic | None = None
    stack: list[tuple[int, RawTopic]] = []  # open list items: (level, topic)

    def place(topic: RawTopic, level: int) -> None:
        while stack and stack[-1][0] >= level:
            stack.pop()
        if stack:
            stack[-1][1].children.append(topic)
        elif heading is not None:
            heading.children.append(topic)
        else:
            topics.append(topic)
        stack.append((level, topic))

    for item in items:
        if item.kind == "heading":
            title = clean_title(item.text)
            if not title:
                continue
            heading = RawTopic(title)
            topics.append(heading)
            stack.clear()
        elif item.kind == "item":
            for topic in paragraph_topics(item.text, single=True):
                place(topic, item.level)
        else:
            stack.clear()
            for topic in paragraph_topics(item.text):
                (heading.children if heading is not None else topics).append(topic)
    return topics


def paragraph_topics(text: str, *, single: bool = False) -> list[RawTopic]:
    """Topics from running text. `single`: the text is ONE list item, so it is split
    only by "Head: a, b", brackets, or a clear list of 3+ short comma-separated names."""
    found: list[RawTopic] = []
    parts = [text] if single else _split_top_level(_SENTENCE_END.sub(";", text), ";")
    for part in parts:
        part = part.strip()
        if not part:
            continue
        head = _HEAD_SPLIT.match(part)
        if head:
            # "A, B, View of Data: x, y" → A, B, and "View of Data" with x, y under it:
            # only the last item before the colon owns the list after it.
            before = [] if single else _split_top_level(head["head"], ",")
            owner = before.pop() if before else head["head"]
            title = clean_title(owner)
            children = [t for c in _split_top_level(head["rest"], ",;") for t in _leaf(c)]
            if title and children and len(owner.split()) <= 8:
                for piece in before:
                    found.extend(_leaf(piece))
                found.append(RawTopic(title, children))
                continue
        pieces = _split_top_level(part, ",")
        if single and not (len(pieces) >= 3 and all(len(p.split()) <= 6 for p in pieces)):
            # One list item stays one topic unless it is clearly a list of short names
            # ("File concept, access methods, directory structure").
            pieces = [part]
        for piece in pieces:
            found.extend(_leaf(piece))
    return found


# ── Lines → items ───────────────────────────────────────────────────────────────


def _items(lines: list[Line], body_size: float) -> list[_Item]:
    items: list[_Item] = []
    paragraph: list[str] = []

    def flush() -> None:
        if paragraph:
            items.append(_Item("paragraph", _join(paragraph)))
            paragraph.clear()

    for line in lines:
        text = line.text
        marker = _NUMBERED.match(text) or _BULLET.match(text) or _LETTERED.match(text)
        if marker:
            flush()
            number = marker.groupdict().get("num")
            depth = number.count(".") if number else None  # "2." -> 0, "2.1" -> 1
            items.append(_Item("item", text[marker.end() :], line.indent, depth))
        elif _is_heading(line, body_size):
            flush()
            items.append(_Item("heading", text))
        elif items and items[-1].kind == "item" and not paragraph and _continues(text):
            items[-1].text = _join([items[-1].text, text])  # a wrapped list item
        else:
            paragraph.append(text)
    flush()

    # Nesting: "1.2.3" numbering wins; otherwise rank the distinct indents of the
    # list items (values closer than _INDENT_TOLERANCE count as the same level).
    levels: list[float] = []
    for value in sorted({i.indent for i in items if i.kind == "item"}):
        if not levels or value - levels[-1] > _INDENT_TOLERANCE:
            levels.append(value)
    numbered = [i.numbered_depth for i in items if i.numbered_depth is not None]
    shallowest = min(numbered, default=0)  # under "Unit 3", "3.1" is a top-level item
    for item in items:
        if item.kind != "item":
            continue
        if item.numbered_depth is not None:
            item.level = item.numbered_depth - shallowest
        else:
            item.level = next(
                (rank for rank, v in enumerate(levels) if item.indent <= v + _INDENT_TOLERANCE),
                0,
            )
    return items


def _is_heading(line: Line, body_size: float) -> bool:
    text = line.text
    if len(text) > 80 or text.endswith((",", ";")) or text.count(",") >= 2:
        return False
    return line.bold or line.size > body_size * 1.15


def _continues(text: str) -> bool:
    """A line that carries on the previous list item (PDF line wrapping)."""
    return text[:1].islower() or text[:1] in "(,;&"


def _join(parts: list[str]) -> str:
    out = ""
    for part in parts:
        if out.endswith("-") and part[:1].islower():
            out = out[:-1] + part  # "normaliza-" + "tion"
        else:
            out = f"{out} {part}" if out else part
    return out


# ── Text → topics ───────────────────────────────────────────────────────────────


def _leaf(text: str) -> list[RawTopic]:
    """One topic from "Title" or "Title (a, b, c)" (the brackets become subtopics)."""
    text = text.strip()
    bracket = re.fullmatch(r"(?P<title>[^()]+?)\s*\((?P<inner>[^()]*)\)\s*\.?", text)
    if bracket:
        inner = [p for p in _split_top_level(bracket["inner"], ",;") if p.strip()]
        title = clean_title(bracket["title"])
        if title and len(inner) >= 2:
            children = [RawTopic(t) for p in inner if (t := clean_title(p))]
            return [RawTopic(title, children)]
    title = clean_title(text)
    return [RawTopic(title)] if title else []


def _split_top_level(text: str, separators: str) -> list[str]:
    """Split at separators that are not inside brackets."""
    parts: list[str] = []
    depth = 0
    current: list[str] = []
    for char in text:
        if char in "([{":
            depth += 1
        elif char in ")]}" and depth:
            depth -= 1
        if char in separators and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)
    parts.append("".join(current))
    return [p.strip() for p in parts if normalize_title(p)]
