"""Text extraction for syllabi (ai-architecture § 4.1–4.2, phase-2-plan § 7).

The result is a list of LINES with what the syllabus parser needs to see structure:
font size and boldness (headings) and indentation (nested lists).

- PDF: PyMuPDF's text layer. Each line keeps its largest font size, whether all of it is
  bold, and its distance from the page's left margin in points.
- TXT / MD: lines of the file. Markdown headings (#, ##) get a larger "size" and bold, so
  they look like PDF headings; indentation is counted in columns (tab = 4). The text is
  cut into pseudo-pages of ~3,000 characters, so page numbers mean something.

The file is checked again before parsing, because Python never trusts its input: size,
PDF magic bytes / UTF-8, at most 300 pages, no password. A PDF where most pages have
almost no text is a scan, which needs OCR (Phase 3): it is refused with a clear message.

CPU-bound: call it with asyncio.to_thread so the server stays responsive.
"""

import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from app.ingestion.errors import UnreadableDocument
from app.ingestion.storage import FileKind

MAX_FILE_BYTES = 25 * 1024 * 1024  # same limit as the upload (Node)
MAX_PAGES = 300
# A page with fewer visible characters than this has "no text" (likely a scanned image).
MIN_PAGE_CHARS = 50
PSEUDO_PAGE_CHARS = 3000
TEXT_BODY_SIZE = 10.0  # the "font size" given to plain text lines
COLUMN_POINTS = 6.0  # one indent column of a text file, as PDF points
_BOLD = 16  # PyMuPDF span flag

_MD_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_MD_BOLD_LINE = re.compile(r"^\*\*(.+)\*\*:?$|^__(.+)__:?$")


@dataclass(frozen=True)
class Line:
    text: str
    page: int  # 1-based
    size: float  # font size in points (text files: TEXT_BODY_SIZE, more for headings)
    bold: bool
    indent: float  # distance from the left margin in points (text: 6 per column)


@dataclass(frozen=True)
class ExtractedText:
    lines: list[Line]
    page_count: int
    body_size: float  # the most common font size, i.e. the size of normal text

    @property
    def text(self) -> str:
        return "\n".join(line.text for line in self.lines)


def extract_text(path: Path, kind: FileKind) -> ExtractedText:
    size = path.stat().st_size
    if size > MAX_FILE_BYTES:
        raise UnreadableDocument("FILE_TOO_LARGE", "The file is larger than 25 MB.")
    if kind == "pdf":
        return _extract_pdf(path)
    return _extract_plain(path, markdown=kind == "md")


# ── PDF ─────────────────────────────────────────────────────────────────────────


def _extract_pdf(path: Path) -> ExtractedText:
    with path.open("rb") as file:
        if file.read(5) != b"%PDF-":
            raise UnreadableDocument("NOT_A_PDF", "This file is not a PDF.")
    try:
        document = pymupdf.open(path, filetype="pdf")
    except Exception as error:
        raise UnreadableDocument(
            "DAMAGED_PDF", "This PDF could not be opened. It may be damaged."
        ) from error

    with document:
        if document.needs_pass or document.is_encrypted:
            raise UnreadableDocument(
                "ENCRYPTED_PDF",
                "This PDF is password-protected. Remove the password and upload it again.",
            )
        page_count = document.page_count
        if page_count > MAX_PAGES:
            raise UnreadableDocument(
                "TOO_MANY_PAGES", f"This PDF has {page_count} pages; the limit is {MAX_PAGES}."
            )
        lines: list[Line] = []
        pages_with_text = 0
        for index in range(page_count):
            page: pymupdf.Page = document.load_page(index)
            page_lines = _pdf_page_lines(page, index + 1)
            if sum(len(line.text.replace(" ", "")) for line in page_lines) >= MIN_PAGE_CHARS:
                pages_with_text += 1
            lines.extend(page_lines)

    if page_count == 0 or pages_with_text == 0 or pages_with_text * 2 < page_count:
        raise UnreadableDocument(
            "SCANNED_SYLLABUS_NOT_SUPPORTED_YET",
            "This PDF looks scanned: most pages have no selectable text. Reading scanned "
            "syllabi (OCR) comes in a later version. For now, add the units and topics by "
            "hand, or upload a PDF whose text you can select.",
        )
    return ExtractedText(lines, page_count, _body_size(lines))


def _pdf_page_lines(page: pymupdf.Page, number: int) -> list[Line]:
    found: list[tuple[str, float, bool, float]] = []
    data = page.get_text("dict", sort=True)
    for block in data["blocks"]:
        if block.get("type") != 0:  # 1 = image
            continue
        for raw in block["lines"]:
            spans = [s for s in raw["spans"] if s["text"].strip()]
            if not spans:
                continue
            text = _clean("".join(s["text"] for s in raw["spans"]))
            size = max(float(s["size"]) for s in spans)
            bold = all(s["flags"] & _BOLD or "bold" in s["font"].lower() for s in spans)
            found.append((text, size, bold, float(raw["bbox"][0])))
    if not found:
        return []
    margin = min(x for *_, x in found)
    return [Line(text, number, round(size, 1), bold, x - margin) for text, size, bold, x in found]


# ── TXT / MD ────────────────────────────────────────────────────────────────────


def _extract_plain(path: Path, *, markdown: bool) -> ExtractedText:
    raw = path.read_bytes()
    if b"\x00" in raw:
        raise UnreadableDocument("NOT_UTF8_TEXT", "This file is not plain UTF-8 text.")
    try:
        content = raw.decode("utf-8-sig")  # -sig: drop a byte-order mark if there is one
    except UnicodeDecodeError as error:
        raise UnreadableDocument(
            "NOT_UTF8_TEXT", "This file is not plain UTF-8 text. Save it as UTF-8."
        ) from error

    lines: list[Line] = []
    characters = 0
    for raw_line in content.splitlines():
        expanded = raw_line.replace("\t", "    ")
        text = _clean(expanded)
        if not text:
            continue
        page = 1 + characters // PSEUDO_PAGE_CHARS
        characters += len(text) + 1
        indent = COLUMN_POINTS * (len(expanded) - len(expanded.lstrip(" ")))
        size, bold = TEXT_BODY_SIZE, False
        if markdown:
            heading = _MD_HEADING.match(text)
            bold_line = _MD_BOLD_LINE.match(text)
            if heading:
                level = len(heading.group(1))
                text = heading.group(2).strip("*_ ")
                size, bold, indent = TEXT_BODY_SIZE + 2 * (7 - level), True, 0.0
            elif bold_line:
                text, bold = (bold_line.group(1) or bold_line.group(2)).strip(), True
            if not text:
                continue
        lines.append(Line(text, page, size, bold, indent))

    if not lines:
        raise UnreadableDocument("NO_TEXT", "The file has no text in it.")
    page_count = 1 + (characters - 1) // PSEUDO_PAGE_CHARS
    return ExtractedText(lines, page_count, TEXT_BODY_SIZE)


# ── Helpers ─────────────────────────────────────────────────────────────────────


def _clean(text: str) -> str:
    """One line of visible text: no control characters, single spaces, trimmed."""
    text = "".join(c if c.isprintable() else " " for c in text)
    return " ".join(text.split())


def _body_size(lines: list[Line]) -> float:
    """The font size used by the most characters: the size of normal text."""
    weights: Counter[float] = Counter()
    for line in lines:
        weights[line.size] += len(line.text)
    return weights.most_common(1)[0][0] if weights else TEXT_BODY_SIZE
