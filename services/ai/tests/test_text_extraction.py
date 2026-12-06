"""Reading stored files: the path check, and text extraction with its refusals."""

import uuid
from pathlib import Path

import pymupdf
import pytest

from app.ingestion.errors import UnreadableDocument
from app.ingestion.storage import InvalidStorageKey, stored_file
from app.ingestion.text import MAX_PAGES, extract_text
from tests.samples import DATA_STRUCTURES, PdfLine, write_pdf

USER = uuid.UUID("11111111-1111-4111-8111-111111111111")
OTHER = uuid.UUID("22222222-2222-4222-8222-222222222222")
FILE_ID = "33333333-3333-4333-8333-333333333333"


def refused(path: Path, kind: str) -> str:
    with pytest.raises(UnreadableDocument) as error:
        extract_text(path, kind)  # type: ignore[arg-type]
    return error.value.code


# ── Storage keys ────────────────────────────────────────────────────────────────


def test_a_valid_key_gives_the_file_and_its_kind(storage_dir: Path) -> None:
    key = f"{USER}/{FILE_ID}.pdf"
    (storage_dir / str(USER)).mkdir()
    (storage_dir / key).write_bytes(b"%PDF-1.7")
    assert stored_file(storage_dir, key, USER) == ((storage_dir / key).resolve(), "pdf")


@pytest.mark.parametrize(
    "key",
    [
        f"{OTHER}/{FILE_ID}.pdf",  # another student's folder
        f"{USER}/../{OTHER}/{FILE_ID}.pdf",
        f"{USER}/{FILE_ID}.exe",
        f"{USER}/{FILE_ID}pdf",  # the dot matters (a regex "." would accept this)
        f"{USER}/{FILE_ID}.pdf.txt",  # the whole key must match, not a part of it
        f"evil-{USER}/{FILE_ID}.pdf",  # another folder that contains the user ID
        f"/{USER}/{FILE_ID}.pdf",
        f"{USER}\\{FILE_ID}.pdf",
        "../../etc/passwd",
        "",
    ],
)
def test_keys_outside_the_pattern_are_refused(storage_dir: Path, key: str) -> None:
    with pytest.raises(InvalidStorageKey):
        stored_file(storage_dir, key, USER)


def test_a_missing_file_is_a_clear_error(storage_dir: Path) -> None:
    with pytest.raises(UnreadableDocument) as error:
        stored_file(storage_dir, f"{USER}/{FILE_ID}.txt", USER)
    assert error.value.code == "FILE_MISSING"


# ── PDF ─────────────────────────────────────────────────────────────────────────


def test_pdf_lines_keep_size_bold_indent_and_page(tmp_path: Path) -> None:
    text = extract_text(write_pdf(tmp_path / "ds.pdf", DATA_STRUCTURES), "pdf")
    assert text.page_count == 2
    assert text.body_size == 10
    by_text = {line.text: line for line in text.lines}
    heading = by_text["Unit 1: Arrays and Linked Lists"]
    assert (heading.size, heading.bold, heading.page) == (12, True, 1)
    item, sub = by_text["· Linked lists"], by_text["· Singly linked lists"]
    assert (item.bold, item.indent) == (False, 0)
    assert sub.indent == pytest.approx(18, abs=0.5)
    assert by_text["Unit 4: Graphs"].page == 2


def test_password_protected_pdf_is_refused(tmp_path: Path) -> None:
    path = write_pdf(tmp_path / "plain.pdf", DATA_STRUCTURES)
    document = pymupdf.open(path)
    locked = tmp_path / "locked.pdf"
    document.save(locked, encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="o", user_pw="u")
    document.close()
    assert refused(locked, "pdf") == "ENCRYPTED_PDF"


def test_scanned_pdf_is_refused_with_a_helpful_message(tmp_path: Path) -> None:
    # Pages without a text layer, like a scan (one short line of text on the first).
    path = write_pdf(tmp_path / "scan.pdf", [[PdfLine("Page 1")], [], []])
    with pytest.raises(UnreadableDocument) as error:
        extract_text(path, "pdf")
    assert error.value.code == "SCANNED_SYLLABUS_NOT_SUPPORTED_YET"
    assert "add the units and topics by hand" in error.value.message


def test_too_many_pages(tmp_path: Path) -> None:
    path = write_pdf(tmp_path / "long.pdf", [[] for _ in range(MAX_PAGES + 1)])
    assert refused(path, "pdf") == "TOO_MANY_PAGES"


def test_files_that_are_not_pdfs(tmp_path: Path) -> None:
    fake = tmp_path / "fake.pdf"
    fake.write_bytes(b"MZ\x90\x00 an executable")
    assert refused(fake, "pdf") == "NOT_A_PDF"
    damaged = tmp_path / "damaged.pdf"
    damaged.write_bytes(b"%PDF-1.7\n" + b"\x00garbage" * 50)
    assert refused(damaged, "pdf") in {"DAMAGED_PDF", "SCANNED_SYLLABUS_NOT_SUPPORTED_YET"}


# ── TXT / MD ────────────────────────────────────────────────────────────────────


def test_markdown_headings_bold_lines_and_indentation(tmp_path: Path) -> None:
    path = tmp_path / "s.md"
    path.write_text(
        "﻿## Module 1: Basics\n\n**Sorting**\n- Arrays\n    - Insertion sort\n\tTabbed\n",
        "utf-8",
    )
    lines = extract_text(path, "md").lines
    assert [(ln.text, ln.bold, ln.indent) for ln in lines] == [
        ("Module 1: Basics", True, 0),  # the byte-order mark is gone
        ("Sorting", True, 0),
        ("- Arrays", False, 0),
        ("- Insertion sort", False, 24),  # 4 columns x 6 points
        ("Tabbed", False, 24),  # tab = 4 columns
    ]
    assert lines[0].size > lines[2].size


def test_text_is_cut_into_pseudo_pages(tmp_path: Path) -> None:
    path = tmp_path / "long.txt"
    path.write_text(("x" * 99 + "\n") * 70, "utf-8")  # 7,000 characters
    text = extract_text(path, "txt")
    assert text.page_count == 3
    assert [text.lines[0].page, text.lines[-1].page] == [1, 3]


@pytest.mark.parametrize(
    ("content", "code"),
    [
        (b"caf\xe9 latin-1", "NOT_UTF8_TEXT"),
        (b"text\x00with nul", "NOT_UTF8_TEXT"),
        (b"  \n\t\n", "NO_TEXT"),
    ],
)
def test_unusable_text_files(tmp_path: Path, content: bytes, code: str) -> None:
    path = tmp_path / "bad.txt"
    path.write_bytes(content)
    assert refused(path, "txt") == code
