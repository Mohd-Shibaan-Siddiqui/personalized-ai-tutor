"""The SYLLABUS_EXTRACTION job handler: checks the job, reads the file, runs the pipeline.

The payload comes from Node, but the document row is the authority for WHICH file is
read: it must exist, belong to the job's owner, be a SYLLABUS and still belong to the
subject named in the payload. The file path is checked by ingestion/storage.py.
"""

import asyncio
import logging
from pathlib import Path

from pydantic import ValidationError

from app.ingestion.errors import UnreadableDocument
from app.ingestion.storage import InvalidStorageKey, stored_file
from app.ingestion.text import extract_text
from app.jobs.repository import DocumentUpdate, JobRepository
from app.jobs.worker import JobContext, JobFailed, JobOutcome
from app.syllabus.extract import TopicSource, extract_draft
from app.syllabus.schemas import SyllabusExtractionPayload

log = logging.getLogger("app.syllabus")

JOB_TYPE = "SYLLABUS_EXTRACTION"
_NOT_FOUND = "The uploaded syllabus no longer exists. Please upload it again."


class SyllabusExtractionHandler:
    def __init__(self, repository: JobRepository, storage_dir: Path, source: TopicSource):
        self._repository = repository
        self._storage_dir = storage_dir
        self._source = source

    async def __call__(self, ctx: JobContext) -> JobOutcome:
        job = ctx.job
        try:
            payload = SyllabusExtractionPayload.model_validate(job.payload)
        except ValidationError as error:
            log.error("invalid job payload", extra={"jobId": str(job.id), "errors": str(error)})
            raise JobFailed("INVALID_PAYLOAD", "This job's input is invalid.") from error

        if job.document_id is not None and job.document_id != payload.document_id:
            raise JobFailed("INVALID_PAYLOAD", "This job's input is invalid.")
        document = await self._repository.document(payload.document_id)
        if document is None or document.user_id != job.user_id:
            raise JobFailed("DOCUMENT_NOT_FOUND", _NOT_FOUND)
        if document.doc_type != "SYLLABUS":
            raise JobFailed("NOT_A_SYLLABUS", "This document was not uploaded as a syllabus.")
        if document.subject_id != payload.subject_id:
            raise JobFailed(
                "SUBJECT_CHANGED",
                "The subject of this syllabus was deleted or changed. Upload it again.",
            )
        await ctx.progress(5)

        try:
            path, kind = stored_file(self._storage_dir, document.storage_key, job.user_id)
            text = await asyncio.to_thread(extract_text, path, kind)
        except UnreadableDocument as error:
            raise JobFailed(error.code, error.message) from error
        except InvalidStorageKey as error:
            log.error("invalid storage key", extra={"documentId": str(document.id)})
            raise JobFailed("DOCUMENT_NOT_FOUND", _NOT_FOUND) from error
        await ctx.progress(15)

        existing = [topic.title for topic in payload.existing_topics]
        draft = await extract_draft(text, self._source, existing, ctx.progress)
        return JobOutcome(
            result=draft.model_dump(mode="json", by_alias=True),
            document=DocumentUpdate(text.page_count, "TEXT_LAYER"),
        )
