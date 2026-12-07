"""The job worker against the real TEST database, connected as tutor_ai like in
production (rows are created as tutor_app, which tutor_ai may not do)."""

import asyncio
import uuid
from pathlib import Path
from typing import Any

import pytest

from app.db.pool import Pool
from app.jobs.repository import JobRepository
from app.jobs.worker import CRASHED, GENERIC_FAILURE, Handler, JobContext, JobOutcome, Worker
from app.syllabus.extract import RuleSource
from app.syllabus.job import JOB_TYPE, SyllabusExtractionHandler
from app.syllabus.schemas import SyllabusDraft
from tests.db import SetupDb
from tests.samples import SYLLABI, PdfLine, write_pdf

pytestmark = pytest.mark.anyio


def make_worker(pool: Pool, storage_dir: Path, handler: Handler | None = None) -> Worker:
    repository = JobRepository(pool, "test-worker")
    real = SyllabusExtractionHandler(repository, storage_dir, RuleSource())
    return Worker(repository, {JOB_TYPE: handler or real}, retry_delays=(30, 120))


def syllabus_job(
    db: SetupDb, storage_dir: Path, content: bytes, extension: str = "txt", **payload: Any
) -> tuple[uuid.UUID, uuid.UUID]:
    user = db.user()
    subject = db.subject(user)
    document, _ = db.document(user, subject, storage_dir, content, extension)
    body = {"documentId": str(document), "subjectId": str(subject), **payload}
    return db.job(user, body, document), document


async def test_a_syllabus_job_produces_a_draft(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    job_id, document_id = syllabus_job(
        setup_db, storage_dir, (SYLLABI / "dbms.txt").read_bytes(), existingTopics=[]
    )
    worker = make_worker(pool, storage_dir)

    assert await worker.run_once() is True
    job = setup_db.job_row(job_id)
    assert (job["status"], job["progress"], job["attempts"], job["error_message"]) == (
        "SUCCEEDED",
        100,
        1,
        None,
    )
    assert job["finished_at"] is not None and job["locked_by"] is None
    draft = SyllabusDraft.model_validate(job["result"])  # the result is a valid draft
    assert [u.title for u in draft.units][:2] == ["Introduction", "Relational Model and SQL"]
    # The document's facts are stored in the same transaction; its status is Phase 3's.
    assert setup_db.document_row(document_id) == {
        "page_count": 1,
        "extraction_method": "TEXT_LAYER",
        "status": "QUEUED",
    }
    assert await worker.run_once() is False  # nothing left


async def test_unreadable_files_fail_at_once_with_a_code(
    pool: Pool, setup_db: SetupDb, storage_dir: Path, tmp_path: Path
) -> None:
    scan = write_pdf(tmp_path / "scan.pdf", [[], []]).read_bytes()
    job_id, _ = syllabus_job(setup_db, storage_dir, scan, "pdf")
    await make_worker(pool, storage_dir).run_once()
    job = setup_db.job_row(job_id)
    assert (job["status"], job["attempts"]) == ("FAILED", 1)  # not retried
    assert "looks scanned" in job["error_message"]
    assert job["result"]["error"]["code"] == "SCANNED_SYLLABUS_NOT_SUPPORTED_YET"


async def test_jobs_that_dont_match_their_document_fail(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    content = b"Unit 1: Basics\nArrays, lists\n"
    owner, stranger = setup_db.user(), setup_db.user()
    subject = setup_db.subject(owner)
    document, _ = setup_db.document(owner, subject, storage_dir, content)
    notes, _ = setup_db.document(
        owner, subject, storage_dir, content + b" ", "txt", "LECTURE_NOTES"
    )
    payload = {"documentId": str(document), "subjectId": str(subject)}
    jobs = {
        # Another student's document: as if it did not exist.
        "DOCUMENT_NOT_FOUND": setup_db.job(stranger, payload),
        "SUBJECT_CHANGED": setup_db.job(owner, {**payload, "subjectId": str(uuid.uuid4())}),
        "NOT_A_SYLLABUS": setup_db.job(owner, {**payload, "documentId": str(notes)}),
        "INVALID_PAYLOAD": setup_db.job(owner, {"documentId": "not-a-uuid"}),
    }
    worker = make_worker(pool, storage_dir)
    while await worker.run_once():
        pass
    for code, job_id in jobs.items():
        job = setup_db.job_row(job_id)
        assert (job["status"], job["result"]["error"]["code"]) == ("FAILED", code)


async def test_a_corrupted_row_cant_lead_into_another_students_folder(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    # The document belongs to `owner`, but its key points into `stranger`'s folder, and
    # the job is `stranger`'s. The key's folder matches the job, so only the check that
    # the DOCUMENT belongs to the job's owner stops the worker from reading the file.
    owner, stranger = setup_db.user(), setup_db.user()
    subject = setup_db.subject(owner)
    document, _ = setup_db.document(
        owner, subject, storage_dir, b"Unit 1: Secret\nPrivate notes\n", folder_owner=stranger
    )
    job_id = setup_db.job(stranger, {"documentId": str(document), "subjectId": str(subject)})
    await make_worker(pool, storage_dir).run_once()
    job = setup_db.job_row(job_id)
    assert (job["status"], job["result"]["error"]["code"]) == ("FAILED", "DOCUMENT_NOT_FOUND")


async def test_a_cancel_is_respected_and_a_late_result_is_discarded(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    user = setup_db.user()
    stopped, late = setup_db.job(user, {}), setup_db.job(user, {})
    seen: list[str] = []

    async def handler(ctx: JobContext) -> JobOutcome:
        await ctx.progress(42)
        row = setup_db.job_row(ctx.job.id)
        seen.append(f"{row['status']} {row['progress']}")
        setup_db.execute(  # the student cancels (what Node's cancel endpoint does)
            "UPDATE processing_jobs SET status = 'CANCELLED', finished_at = now() "
            "WHERE id = %(id)s",
            {"id": ctx.job.id},
        )
        if ctx.job.id == stopped:
            await ctx.progress(50)  # the next step notices the cancel and stops
            seen.append("not reached")
        return JobOutcome({"units": []})

    worker = make_worker(pool, storage_dir, handler)
    await worker.run_once()
    await worker.run_once()
    assert seen == ["RUNNING 42", "RUNNING 42"]
    for job_id in (stopped, late):
        job = setup_db.job_row(job_id)
        assert (job["status"], job["result"]) == ("CANCELLED", None)  # never overwritten


async def test_unexpected_errors_are_retried_with_back_off_then_fail(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    job_id = setup_db.job(setup_db.user(), {})

    async def broken(ctx: JobContext) -> JobOutcome:
        raise RuntimeError(r"connection to C:\secret\path failed")

    worker = make_worker(pool, storage_dir, broken)
    for attempt in (1, 2):
        assert await worker.run_once() is True
        job = setup_db.job_row(job_id)
        assert (job["status"], job["attempts"], job["waiting"]) == ("PENDING", attempt, True)
        assert job["error_message"] == GENERIC_FAILURE  # never the exception text
        assert await worker.run_once() is False  # backing off
        setup_db.execute(
            "UPDATE processing_jobs SET run_after = now() WHERE id = %(id)s", {"id": job_id}
        )
    await worker.run_once()
    job = setup_db.job_row(job_id)
    assert (job["status"], job["attempts"]) == ("FAILED", 3)
    assert job["finished_at"] is not None


async def test_expired_leases_are_requeued_or_failed(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    user = setup_db.user()
    crashed: dict[str, Any] = {"status": "RUNNING", "locked_by": "dead-worker", "attempts": 1}
    old = "now() - interval '20 minutes'"
    again = setup_db.job(user, {}, **crashed)
    gave_up = setup_db.job(user, {}, **{**crashed, "attempts": 3})
    fresh = setup_db.job(user, {}, **crashed)  # still within its lease: left alone
    setup_db.execute(
        f"UPDATE processing_jobs SET locked_at = {old} WHERE id = ANY(%(ids)s)",  # noqa: S608
        {"ids": [again, gave_up]},
    )
    setup_db.execute(
        "UPDATE processing_jobs SET locked_at = now() WHERE id = %(id)s", {"id": fresh}
    )

    async def ok(ctx: JobContext) -> JobOutcome:
        return JobOutcome({"done": True})

    await make_worker(pool, storage_dir, ok).run_once()
    assert setup_db.job_row(again)["status"] == "SUCCEEDED"
    assert setup_db.job_row(again)["attempts"] == 2
    assert (setup_db.job_row(gave_up)["status"], setup_db.job_row(gave_up)["error_message"]) == (
        "FAILED",
        CRASHED,
    )
    assert setup_db.job_row(fresh)["status"] == "RUNNING"


async def test_shutdown_gives_the_job_back_without_using_an_attempt(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    job_id = setup_db.job(setup_db.user(), {})
    started = asyncio.Event()

    async def slow(ctx: JobContext) -> JobOutcome:
        started.set()
        await asyncio.sleep(3600)
        raise AssertionError("not reached")

    task = asyncio.create_task(make_worker(pool, storage_dir, slow).run_once())
    await asyncio.wait_for(started.wait(), 10)
    assert setup_db.job_row(job_id)["status"] == "RUNNING"
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    job = setup_db.job_row(job_id)
    assert (job["status"], job["attempts"], job["locked_by"]) == ("PENDING", 0, None)


async def test_only_due_jobs_of_known_types_are_claimed(
    pool: Pool, setup_db: SetupDb, storage_dir: Path
) -> None:
    user = setup_db.user()
    ingest = setup_db.job(user, {}, job_type="DOCUMENT_INGEST")  # Phase 3: not ours yet
    later = setup_db.job(user, {})
    setup_db.execute(
        "UPDATE processing_jobs SET run_after = now() + interval '1 hour' WHERE id = %(id)s",
        {"id": later},
    )
    assert await make_worker(pool, storage_dir).run_once() is False
    assert setup_db.job_row(ingest)["status"] == "PENDING"
    assert setup_db.job_row(later)["status"] == "PENDING"


async def test_a_pdf_syllabus_end_to_end(
    pool: Pool, setup_db: SetupDb, storage_dir: Path, tmp_path: Path
) -> None:
    pdf = write_pdf(
        tmp_path / "s.pdf",
        [
            [
                PdfLine("Unit 1: Sorting", 12, bold=True),
                PdfLine("Bubble sort, merge sort, quick sort, heap sort, radix sort"),
            ]
        ],
    )
    job_id, document_id = syllabus_job(setup_db, storage_dir, pdf.read_bytes(), "pdf")
    await make_worker(pool, storage_dir).run_once()
    result = setup_db.job_row(job_id)["result"]
    assert [t["title"] for t in result["units"][0]["topics"]] == [
        "Bubble sort",
        "merge sort",
        "quick sort",
        "heap sort",
        "radix sort",
    ]
    assert setup_db.document_row(document_id)["page_count"] == 1
