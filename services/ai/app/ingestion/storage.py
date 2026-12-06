"""Uploaded files, READ-ONLY (architecture AD-4: Node writes them, Python only reads).

A document's `storage_key` is `{userId}/{uuid}.{ext}`, built by Node from IDs. A key is
checked against that exact pattern, its folder must be the job owner's ID, and the
resolved path must stay inside STORAGE_DIR. A bad value in the database therefore can't
make the worker read another student's file or anything outside the folder (the same
rule as apps/api/src/integrations/storage/localStorage.ts).
"""

import re
from pathlib import Path
from typing import Literal
from uuid import UUID

from app.ingestion.errors import UnreadableDocument

_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
KEY_PATTERN = re.compile(rf"(?P<user>{_UUID})/{_UUID}\.(?P<ext>pdf|txt|md)")

type FileKind = Literal["pdf", "txt", "md"]


class InvalidStorageKey(ValueError):
    """A programming or data error, never the student's fault: logged, job fails."""


def stored_file(storage_dir: Path, key: str, owner_id: UUID) -> tuple[Path, FileKind]:
    """The absolute path of a stored file and its kind (from the key's extension)."""
    match = KEY_PATTERN.fullmatch(key)
    if not match or match["user"] != str(owner_id):
        raise InvalidStorageKey(f"invalid storage key {key!r}")
    root = storage_dir.resolve()
    path = (root / key).resolve()
    if not path.is_relative_to(root) or path == root:
        raise InvalidStorageKey(f"storage key {key!r} leaves the storage folder")
    if not path.is_file():
        raise UnreadableDocument(
            "FILE_MISSING", "The uploaded file could not be found. Please upload it again."
        )
    kind: FileKind = match["ext"]  # type: ignore[assignment]  # the regex allows only these
    return path, kind
