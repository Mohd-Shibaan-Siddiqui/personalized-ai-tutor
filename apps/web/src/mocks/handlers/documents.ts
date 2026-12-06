// Mock documents and jobs (docs/api-documentation.md § 6.1, § 7.4). Same rules as the
// real API where the UI can see them: SYLLABUS uploads only, the type decided from the
// content (PDF header; UTF-8 text without NUL bytes), 25 MB limit, duplicates → 409 with
// the existing ID, owner-only access (404), and the job cancel rules.
import type { DocumentUploadResponse, Job } from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import { db, fileBytes, type MockDocument, type MockJob, type MockUser } from '../db';
import { errorResponse, requireUser } from '../http';
import { advanceMockJob } from './syllabusImport';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KINDS: Record<string, { pdf: boolean; mimeType: string }> = {
  pdf: { pdf: true, mimeType: 'application/pdf' },
  txt: { pdf: false, mimeType: 'text/plain; charset=utf-8' },
  md: { pdf: false, mimeType: 'text/markdown; charset=utf-8' },
  markdown: { pdf: false, mimeType: 'text/markdown; charset=utf-8' },
};

/** FNV-1a: a cheap stand-in for the real SHA-256, enough to spot the same bytes. */
function fingerprint(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return `${bytes.length}:${hash.toString(16)}`;
}

function isUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const notFound = (what: string) => errorResponse(404, 'NOT_FOUND', `${what} not found.`);
const invalid = (path: string, message: string) =>
  errorResponse(400, 'VALIDATION_FAILED', 'Upload fields are invalid.', [{ path, message }]);

function publicDocument(doc: MockDocument): DocumentUploadResponse['document'] {
  const { userId: _owner, fingerprint: _print, ...rest } = doc;
  return rest;
}

export function publicJob(job: MockJob): Job {
  const {
    userId: _owner,
    documentId: _doc,
    subjectId: _subject,
    finalizedAt: _final,
    failMessage: _fail,
    ...rest
  } = job;
  return rest;
}

const ownDocument = (user: MockUser, id: string | readonly string[] | undefined) =>
  db.state.documents.find((d) => d.id === id && d.userId === user.id);
const ownJob = (user: MockUser, id: string | readonly string[] | undefined) =>
  db.state.jobs.find((j) => j.id === id && j.userId === user.id);

export const documentHandlers = [
  http.post('/api/v1/documents', async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return invalid('file', 'Attach a PDF, TXT or MD file');
    if (form.get('docType') !== 'SYLLABUS') {
      return invalid('docType', 'Only syllabus uploads are possible for now (docType SYLLABUS)');
    }
    const subjectId = form.get('subjectId');
    if (typeof subjectId !== 'string' || !UUID.test(subjectId)) {
      return invalid('subjectId', 'Choose the subject this syllabus belongs to');
    }
    const subject = db.state.subjects.find((s) => s.id === subjectId && s.userId === user.id);
    if (!subject) return notFound('Subject');

    if (file.size > MAX_UPLOAD_BYTES) {
      return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'The file is larger than 25 MB.');
    }
    const name = file.name.split(/[\\/]/).pop() || 'file';
    const kind = KINDS[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''];
    if (!kind) {
      return errorResponse(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Only PDF, TXT and MD files can be uploaded.',
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0) return invalid('file', 'The file is empty');
    const header = new TextDecoder().decode(bytes.subarray(0, 5));
    if (kind.pdf ? header !== '%PDF-' : !isUtf8Text(bytes)) {
      return errorResponse(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        kind.pdf
          ? 'This file is not a PDF, although its name ends in .pdf.'
          : 'This file is not plain UTF-8 text. Upload text and Markdown files as UTF-8.',
      );
    }
    const print = fingerprint(bytes);
    const existing = db.state.documents.find(
      (d) => d.userId === user.id && d.fingerprint === print,
    );
    if (existing) {
      return errorResponse(409, 'DUPLICATE_DOCUMENT', 'You have already uploaded this file.', {
        existingDocumentId: existing.id,
      });
    }

    const title = form.get('title');
    const doc: MockDocument = {
      id: crypto.randomUUID(),
      userId: user.id,
      fingerprint: print,
      title:
        typeof title === 'string' && title.trim()
          ? title.trim()
          : name.replace(/\.[a-z0-9]+$/i, '') || 'Untitled',
      docType: 'SYLLABUS',
      courseId: subject.courseId,
      subjectId: subject.id,
      originalFilename: name,
      mimeType: kind.mimeType,
      sizeBytes: bytes.length,
      status: 'QUEUED',
      pageCount: null,
      extractionMethod: null,
      errorMessage: null,
      processedAt: null,
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      s.documents.push(doc);
    });
    fileBytes.set(doc.id, bytes);
    const body: DocumentUploadResponse = { document: publicDocument(doc), jobId: null };
    return HttpResponse.json(body, { status: 201 });
  }),

  http.get('/api/v1/documents/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const doc = ownDocument(user, params.id);
    return doc ? HttpResponse.json(publicDocument(doc)) : notFound('Document');
  }),

  http.get('/api/v1/documents/:id/file', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const doc = ownDocument(user, params.id);
    if (!doc) return notFound('Document');
    const bytes = fileBytes.get(doc.id);
    if (!bytes) {
      return errorResponse(
        500,
        'INTERNAL',
        'The stored file could not be read (mock: lost on reload).',
      );
    }
    return new HttpResponse(bytes, {
      headers: {
        'Content-Type': doc.mimeType,
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.originalFilename)}`,
      },
    });
  }),

  http.delete('/api/v1/documents/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const doc = ownDocument(user, params.id);
    if (!doc) return notFound('Document');
    db.update((s) => {
      s.documents = s.documents.filter((d) => d.id !== doc.id);
      s.jobs = s.jobs.filter((j) => j.documentId !== doc.id);
    });
    fileBytes.delete(doc.id);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('/api/v1/jobs/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const job = ownJob(user, params.id);
    if (!job) return notFound('Job');
    advanceMockJob(job); // mock extraction jobs move on with each poll
    return HttpResponse.json(publicJob(job));
  }),

  http.post('/api/v1/jobs/:id/cancel', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const job = ownJob(user, params.id);
    if (!job) return notFound('Job');
    if (job.status === 'SUCCEEDED' || job.status === 'FAILED') {
      return errorResponse(409, 'INVALID_STATE', 'This job has already finished.', {
        status: job.status,
      });
    }
    if (job.status !== 'CANCELLED') {
      db.update(() => {
        job.status = 'CANCELLED';
        job.finishedAt = new Date().toISOString();
      });
    }
    return HttpResponse.json(publicJob(job), { status: 202 });
  }),
];
