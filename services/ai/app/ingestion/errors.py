"""A document that can't be processed, with a message that is safe to show the student.

These are permanent: retrying the same file gives the same result, so the job fails at
once instead of being retried.
"""

from typing import Literal

UnreadableCode = Literal[
    "FILE_MISSING",
    "FILE_TOO_LARGE",
    "NOT_A_PDF",
    "NOT_UTF8_TEXT",
    "DAMAGED_PDF",
    "ENCRYPTED_PDF",
    "TOO_MANY_PAGES",
    "NO_TEXT",
    "SCANNED_SYLLABUS_NOT_SUPPORTED_YET",
]


class UnreadableDocument(Exception):
    def __init__(self, code: UnreadableCode, message: str) -> None:
        super().__init__(message)
        self.code: UnreadableCode = code
        self.message = message
