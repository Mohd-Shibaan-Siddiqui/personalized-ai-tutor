"""Step 1 of syllabus extraction: find the units (phase-2-plan § 7).

A unit heading is a short line like "UNIT I", "Unit 2: Relational Model", "Module three –
Memory Management (8 Hours)" or "## Unit IV". Its title is the rest of the line, or the
next line when the heading line has none ("UNIT I" / "Introduction").

Real syllabi often list the units twice: a summary table first, the detailed contents
later. When a unit number appears more than once, the copy with the most text wins.
Sections like "Text Books", "References" or "Course Outcomes" end the current unit, so
book titles don't become topics.
"""

import re
from dataclasses import dataclass, field

from app.ingestion.text import Line
from app.syllabus.titles import clean_title, strip_tags

MAX_UNIT_NUMBER = 50
MAX_HEADING_CHARS = 150

_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}  # fmt: skip
_ROMAN = {"i": 1, "v": 5, "x": 10, "l": 50}

UNIT_HEADING = re.compile(
    rf"""^[\W_]{{0,4}}                      # "#", "*", "•" before the word
        (?:unit|module)\s*[-–—:.#]?\s*
        (?P<number>\d{{1,2}}|[ivxl]{{1,6}}|{"|".join(_WORDS)})
        (?![\w])                            # not "Unit 1a", "Module Ix…"
        [\s\-–—:.)\]]*
        (?P<title>.*)$""",
    re.IGNORECASE | re.VERBOSE,
)
# Headings that end the unit list: what follows is not syllabus content.
END_OF_UNITS = re.compile(
    r"""^[\W_]{0,4}(?:
        text\s*books?|reference\s*books?|references|suggested\s+readings?|
        (?:course|learning)\s+outcomes?|e-?\s?resources|web\s+(?:resources|links)|
        online\s+resources|list\s+of\s+(?:experiments|practicals)|
        (?:mode\s+of\s+)?evaluation|assessment\s+(?:scheme|pattern)|reading\s+list
    )\b""",
    re.IGNORECASE | re.VERBOSE,
)


@dataclass
class UnitSection:
    number: int
    title: str  # may be "" when neither the heading nor the next line gives one
    lines: list[Line] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(line.text for line in self.lines)


def parse_number(token: str) -> int | None:
    token = token.lower()
    if token.isdigit():
        return int(token)
    if token in _WORDS:
        return _WORDS[token]
    if not all(c in _ROMAN for c in token):
        return None
    total = 0
    for i, char in enumerate(token):
        value = _ROMAN[char]
        following = _ROMAN[token[i + 1]] if i + 1 < len(token) else 0
        total += -value if value < following else value
    return total if total > 0 else None


def match_heading(line: Line) -> tuple[int, str] | None:
    """(unit number, title from the same line) if this line starts a unit."""
    if len(line.text) > MAX_HEADING_CHARS:
        return None  # a sentence that mentions a unit, not a heading
    match = UNIT_HEADING.match(line.text)
    if not match:
        return None
    number = parse_number(match["number"])
    if number is None or not 1 <= number <= MAX_UNIT_NUMBER:
        return None
    return number, clean_title(strip_tags(match["title"]))


def is_end_of_units(line: Line) -> bool:
    return len(line.text) <= 60 and bool(END_OF_UNITS.match(line.text))


def _usable_as_title(line: Line, body_size: float) -> bool:
    """Can the line after a bare "UNIT I" be its title? A short heading-like line can;
    a list of topics ("ER model, attributes, keys") can't."""
    text = line.text
    if len(text) > 100 or match_heading(line) or is_end_of_units(line):
        return False
    looks_like_heading = line.bold or line.size > body_size * 1.1
    return looks_like_heading or (text.count(",") + text.count(";") == 0 and len(text) <= 80)


def split_units(lines: list[Line], body_size: float) -> list[UnitSection]:
    """The units in order of their numbers (each number once)."""
    sections: list[UnitSection] = []
    current: UnitSection | None = None
    take_title_from_next = False

    for line in lines:
        heading = match_heading(line)
        if heading:
            number, title = heading
            current = UnitSection(number, title)
            sections.append(current)
            take_title_from_next = not title
            continue
        if is_end_of_units(line):
            current, take_title_from_next = None, False
            continue
        if current is None:
            continue  # before the first unit (course objectives…) or after the units
        if take_title_from_next:
            take_title_from_next = False
            if _usable_as_title(line, body_size):
                current.title = clean_title(line.text)
                continue
        current.lines.append(line)

    best: dict[int, UnitSection] = {}
    for section in sections:
        kept = best.get(section.number)
        if kept is None or len(section.text) > len(kept.text):
            if kept is not None and not section.title:
                section.title = kept.title
            best[section.number] = section
        elif not kept.title:
            kept.title = section.title
    return [best[number] for number in sorted(best)]
