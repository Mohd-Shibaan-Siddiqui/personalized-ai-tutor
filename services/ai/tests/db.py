"""Test database helpers. The tests use the shared TEST database (ai_tutor_test, the
same one the API tests and the E2E use), never the development database.

Two connections, like in production:
- tutor_ai (TEST_DATABASE_URL): what the code under test uses.
- tutor_app (TEST_SETUP_DATABASE_URL): only to create the users, subjects, documents and
  jobs that tutor_ai is not allowed to insert, and to read back what happened.
"""

import hashlib
import os
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import psycopg
import pytest
from psycopg.rows import DictRow, dict_row
from psycopg.types.json import Jsonb
from pydantic_settings import BaseSettings, SettingsConfigDict

EMAIL_PREFIX = "ai-test-"


class DatabaseUrls(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore", env_ignore_empty=True
    )
    test_database_url: str | None = None
    test_setup_database_url: str | None = None


def database_urls_or_skip() -> DatabaseUrls:
    urls = DatabaseUrls()
    if urls.test_database_url and urls.test_setup_database_url:
        return urls
    message = (
        "TEST_DATABASE_URL / TEST_SETUP_DATABASE_URL are not set: run `npm run setup:env` "
        "and `npm run db:up` in the repository root"
    )
    if os.environ.get("CI"):
        pytest.fail(message)  # CI must never skip the database tests silently
    pytest.skip(message)


class SetupDb:
    def __init__(self, conn: psycopg.Connection[DictRow]) -> None:
        self.conn = conn

    def clean(self) -> None:
        # Jobs first: tests claim "the next PENDING job", so leftovers from other test
        # runs (the API tests create jobs too) must not be there.
        self.conn.execute("DELETE FROM processing_jobs")
        self.conn.execute("DELETE FROM users WHERE email LIKE %s", (f"{EMAIL_PREFIX}%",))

    def one(self, sql: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        row = self.conn.execute(sql, params).fetchone()
        assert row is not None
        return dict(row)

    def user(self) -> uuid.UUID:
        row = self.one(
            "INSERT INTO users (email, password_hash, updated_at) "
            "VALUES (%(email)s, 'x', now()) RETURNING id",
            {"email": f"{EMAIL_PREFIX}{uuid.uuid4().hex[:12]}@example.test"},
        )
        return uuid.UUID(str(row["id"]))

    def subject(self, user_id: uuid.UUID) -> uuid.UUID:
        course = self.one(
            "INSERT INTO courses (user_id, name, semester_number, academic_year, updated_at) "
            "VALUES (%(user)s, 'B.Tech CSE', 3, '2026-27', now()) RETURNING id",
            {"user": user_id},
        )
        row = self.one(
            "INSERT INTO subjects (user_id, course_id, name, updated_at) "
            "VALUES (%(user)s, %(course)s, 'DBMS', now()) RETURNING id",
            {"user": user_id, "course": course["id"]},
        )
        return uuid.UUID(str(row["id"]))

    def document(
        self,
        user_id: uuid.UUID,
        subject_id: uuid.UUID | None,
        storage_dir: Path,
        content: bytes,
        extension: str = "txt",
        doc_type: str = "SYLLABUS",
        folder_owner: uuid.UUID | None = None,  # only to simulate a corrupted row
    ) -> tuple[uuid.UUID, str]:
        """Stores the file the way Node does ({userId}/{uuid}.{ext}) and inserts the row."""
        key = f"{folder_owner or user_id}/{uuid.uuid4()}.{extension}"
        path = storage_dir / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        mime = {"pdf": "application/pdf", "md": "text/markdown; charset=utf-8"}.get(
            extension, "text/plain; charset=utf-8"
        )
        row = self.one(
            """INSERT INTO documents (user_id, subject_id, doc_type, title, original_filename,
                                      storage_key, mime_type, size_bytes, sha256, updated_at)
               VALUES (%(user)s, %(subject)s, %(type)s::"DocumentType", 'Syllabus',
                       %(name)s, %(key)s, %(mime)s, %(size)s, %(sha)s, now())
               RETURNING id""",
            {
                "user": user_id,
                "subject": subject_id,
                "type": doc_type,
                "name": f"syllabus.{extension}",
                "key": key,
                "mime": mime,
                "size": len(content),
                "sha": hashlib.sha256(content + key.encode()).hexdigest(),
            },
        )
        return uuid.UUID(str(row["id"])), key

    def job(
        self,
        user_id: uuid.UUID,
        payload: dict[str, Any],
        document_id: uuid.UUID | None = None,
        job_type: str = "SYLLABUS_EXTRACTION",
        **columns: Any,
    ) -> uuid.UUID:
        extra = "".join(f", {name}" for name in columns)
        values = "".join(f", %({name})s" for name in columns)
        row = self.one(
            f"""INSERT INTO processing_jobs (user_id, job_type, payload, document_id,
                                             updated_at{extra})
                VALUES (%(user)s, %(type)s::"JobType", %(payload)s, %(document)s,
                        now(){values})
                RETURNING id""",  # noqa: S608  (column names come from this test file)
            {
                "user": user_id,
                "type": job_type,
                "payload": Jsonb(payload),
                "document": document_id,
                **columns,
            },
        )
        return uuid.UUID(str(row["id"]))

    def job_row(self, job_id: uuid.UUID) -> dict[str, Any]:
        return self.one(
            "SELECT *, status::text AS status, run_after > now() AS waiting "
            "FROM processing_jobs WHERE id = %(id)s",
            {"id": job_id},
        )

    def document_row(self, document_id: uuid.UUID) -> dict[str, Any]:
        return self.one(
            "SELECT page_count, extraction_method::text AS extraction_method, status::text "
            "AS status FROM documents WHERE id = %(id)s",
            {"id": document_id},
        )

    def execute(self, sql: str, params: dict[str, Any] | None = None) -> None:
        self.conn.execute(sql, params)


@contextmanager
def open_setup_db(urls: DatabaseUrls) -> Iterator[SetupDb]:
    assert urls.test_setup_database_url
    with psycopg.connect(
        urls.test_setup_database_url, autocommit=True, row_factory=dict_row
    ) as conn:
        exists = conn.execute("SELECT to_regclass('processing_jobs') IS NOT NULL AS ok")
        row = exists.fetchone()
        if not row or not row["ok"]:
            pytest.fail("The test database has no tables: run `npm run db:migrate:test`")
        db = SetupDb(conn)
        db.clean()
        try:
            yield db
        finally:
            db.clean()
