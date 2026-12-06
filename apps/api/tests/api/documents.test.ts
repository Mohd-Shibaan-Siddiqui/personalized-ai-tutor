// Documents API (phase-2-plan § 6, § 10 "Uploads"): SYLLABUS uploads (PDF, TXT, MD),
// content checks, duplicates, download headers, delete, ownership and the upload limit.
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { DEFAULT_RATE_LIMITS } from '../../src/middleware/rateLimits.js';
import { MAX_UPLOAD_BYTES } from '../../src/modules/documents/documents.schemas.js';
import { buildApp, studentWithSubject } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

// A storage folder of this file's own, so the checks below see only its files.
const storageDir = await mkdtemp(join(tmpdir(), 'documents-test-'));
const config = testConfig({ storageDir });
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

beforeEach(async () => {
  await resetDatabase(prisma);
  // Deleting rows doesn't delete files: clear the stored ones too (keep .incoming,
  // which multer created when the app was built).
  for (const entry of await readdir(storageDir)) {
    if (entry !== '.incoming') await rm(join(storageDir, entry), { recursive: true });
  }
});
afterAll(async () => {
  await prisma.$disconnect();
  await rm(storageDir, { recursive: true, force: true });
});

type UploadOptions = { docType?: string; subjectId?: string; title?: string };

function upload(
  token: string,
  content: Buffer | string,
  filename: string,
  fields: UploadOptions,
  target = app,
) {
  const req = request(target)
    .post('/api/v1/documents')
    .auth(token, { type: 'bearer' })
    .attach('file', Buffer.from(content), filename);
  for (const [name, value] of Object.entries({ docType: 'SYLLABUS', ...fields })) {
    if (value !== undefined) void req.field(name, value);
  }
  return req;
}

/** Files under the storage folder: stored ones and uploads still in progress. */
async function stored() {
  const all = (await readdir(storageDir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) =>
      join(e.parentPath, e.name)
        .slice(storageDir.length + 1)
        .replaceAll('\\', '/'),
    );
  return {
    files: all.filter((p) => !p.startsWith('.incoming/')),
    incoming: all.filter((p) => p.startsWith('.incoming/')),
  };
}

async function withSubject() {
  const s = await studentWithSubject(app);
  const send = (content: Buffer | string, filename: string, fields: UploadOptions = {}) =>
    upload(s.accessToken, content, filename, { subjectId: s.subject.id, ...fields });
  return { ...s, send };
}

describe('POST /api/v1/documents', () => {
  it('stores a syllabus PDF under {userId}/{uuid}.pdf and answers 201 with jobId null', async () => {
    const { send, subject, course, userId } = await withSubject();
    const res = await send(PDF, 'DBMS Syllabus 2026.pdf');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      document: {
        id: expect.any(String),
        title: 'DBMS Syllabus 2026',
        docType: 'SYLLABUS',
        courseId: course.id,
        subjectId: subject.id,
        originalFilename: 'DBMS Syllabus 2026.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        status: 'QUEUED',
        pageCount: null,
        extractionMethod: null,
        errorMessage: null,
        processedAt: null,
        createdAt: expect.any(String),
      },
      jobId: null,
    });
    // Internal fields never leave the server.
    expect(JSON.stringify(res.body)).not.toMatch(/storage|sha256/i);

    const row = await prisma.document.findUniqueOrThrow({ where: { id: res.body.document.id } });
    expect(row.storageKey).toMatch(new RegExp(`^${userId}/[0-9a-f-]{36}\\.pdf$`));
    expect(await readFile(join(storageDir, row.storageKey))).toEqual(PDF);
    expect(await stored()).toEqual({ files: [row.storageKey], incoming: [] });
  });

  it('accepts UTF-8 text and Markdown, a given title, and a non-ASCII filename', async () => {
    const { send } = await withSubject();
    const md = await send('# Unit 1\n- Keys\n', 'डेटाबेस.md', { title: 'Official syllabus' });
    expect(md.status).toBe(201);
    expect(md.body.document).toMatchObject({
      title: 'Official syllabus',
      originalFilename: 'डेटाबेस.md',
      mimeType: 'text/markdown; charset=utf-8',
    });
    const txt = await send('Unit 1: Keys', 'C:\\Users\\asha\\notes.txt');
    expect(txt.body.document).toMatchObject({ originalFilename: 'notes.txt', title: 'notes' });
  });

  it('decides the type from the content: a renamed file is refused with 415, nothing kept', async () => {
    const { send } = await withSubject();
    const fake = await send('MZ this is not a PDF', 'syllabus.pdf');
    expect(fake.status).toBe(415);
    expect(fake.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect((await send(PDF, 'slides.pptx')).status).toBe(415);
    expect((await send(Buffer.from([0x68, 0, 0x69]), 'notes.txt')).status).toBe(415);
    expect(await prisma.document.count()).toBe(0);
    expect(await stored()).toEqual({ files: [], incoming: [] });
  });

  it('refuses files over 25 MB with 413 and leaves nothing on disk', async () => {
    const { send } = await withSubject();
    const big = Buffer.concat([PDF, Buffer.alloc(MAX_UPLOAD_BYTES)]);
    const res = await send(big, 'huge.pdf');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(await stored()).toEqual({ files: [], incoming: [] });
  });

  it('the same file twice → 409 with the existing ID; another student may upload it too', async () => {
    const { send } = await withSubject();
    const first = await send(PDF, 'a.pdf');
    const again = await send(PDF, 'renamed copy.pdf');
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'DUPLICATE_DOCUMENT',
      details: { existingDocumentId: first.body.document.id },
    });

    const other = await studentWithSubject(app, 'Ravi');
    const theirs = await upload(other.accessToken, PDF, 'a.pdf', { subjectId: other.subject.id });
    expect(theirs.status).toBe(201);
    expect((await stored()).files).toHaveLength(2);
  });

  it('two identical uploads at the same moment: one 201, one 409, one file', async () => {
    const { send } = await withSubject();
    const results = await Promise.all([send(PDF, 'a.pdf'), send(PDF, 'b.pdf')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.document.count()).toBe(1);
    expect(await stored()).toMatchObject({ files: [expect.any(String)], incoming: [] });
  });

  it('losing the race (pre-check missed, unique index refuses the insert): 409, file removed', async () => {
    // In the test above the second request usually sees the first row already, so the
    // insert never collides. Here the pre-check is made to miss once, exactly as when
    // two requests check at the same instant: the unique index (user_id, sha256) must
    // then refuse the insert, and the loser's already-moved file must be deleted.
    const { send } = await withSubject();
    const first = (await send(PDF, 'a.pdf')).body.document;
    const findUnique = vi.spyOn(prisma.document, 'findUnique').mockResolvedValueOnce(null);
    try {
      const loser = await send(PDF, 'b.pdf');
      expect(loser.status).toBe(409);
      expect(loser.body.error.details).toEqual({ existingDocumentId: first.id });
    } finally {
      findUnique.mockRestore();
    }
    expect(await prisma.document.count()).toBe(1);
    expect(await stored()).toMatchObject({ files: [expect.any(String)], incoming: [] });
  });

  it('validates the fields: file, docType (SYLLABUS only), subjectId, no extras', async () => {
    const { accessToken, subject, send } = await withSubject();
    const noFile = await request(app)
      .post('/api/v1/documents')
      .auth(accessToken, { type: 'bearer' })
      .field('docType', 'SYLLABUS')
      .field('subjectId', subject.id);
    expect(noFile.status).toBe(400);
    expect(noFile.body.error.details).toEqual([{ path: 'file', message: expect.any(String) }]);

    const paths = async (res: request.Response) => {
      expect(res.status).toBe(400);
      return (res.body.error.details as { path: string }[]).map((d) => d.path);
    };
    expect(await paths(await upload(accessToken, PDF, 'a.pdf', {}))).toEqual(['subjectId']);
    expect(await paths(await send(PDF, 'a.pdf', { docType: 'LECTURE_NOTES' }))).toEqual([
      'docType',
    ]);
    expect(await paths(await send(PDF, 'a.pdf', { subjectId: 'not-a-uuid' }))).toEqual([
      'subjectId',
    ]);
    const extra = send(PDF, 'a.pdf');
    void extra.field('isAdmin', 'true');
    expect(await paths(await extra)).toEqual(['']);

    const twoFiles = send(PDF, 'a.pdf');
    void twoFiles.attach('file', Buffer.from('second'), 'b.txt');
    expect((await twoFiles).status).toBe(400);
    expect(await stored()).toEqual({ files: [], incoming: [] });
  });

  it("refuses another student's subject with 404", async () => {
    const asha = await withSubject();
    const ravi = await studentWithSubject(app, 'Ravi');
    const res = await asha.send(PDF, 'a.pdf', { subjectId: ravi.subject.id });
    expect(res.status).toBe(404);
    expect(await stored()).toEqual({ files: [], incoming: [] });
  });

  it('limits uploads per student per hour (429 before the file is read)', async () => {
    const limited = buildApp(config, prisma, {
      rateLimits: { ...DEFAULT_RATE_LIMITS, uploads: 2 },
    });
    const s = await studentWithSubject(limited);
    const send = (n: number) =>
      upload(s.accessToken, `Unit ${n}`, `${n}.txt`, { subjectId: s.subject.id }, limited);
    expect((await send(1)).status).toBe(201);
    expect((await send(2)).status).toBe(201);
    const third = await send(3);
    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();
    expect(await stored()).toMatchObject({ incoming: [] });
  });
});

describe('GET, file download and DELETE', () => {
  it('returns the document and streams the original bytes with safe headers', async () => {
    const { api, send } = await withSubject();
    const doc = (await send(PDF, 'डेटाबेस "final" (v2).pdf')).body.document;

    const got = await api.get(`/api/v1/documents/${doc.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toEqual(doc);

    const file = await api.get(`/api/v1/documents/${doc.id}/file`).buffer(true);
    expect(file.status).toBe(200);
    expect(file.body).toEqual(PDF);
    expect(file.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-length': String(PDF.length),
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
    // The quote was removed when the upload was stored; the header has an ASCII fallback
    // and the exact UTF-8 name, with ( ) escaped as RFC 5987 requires.
    expect(file.headers['content-disposition']).toBe(
      `inline; filename="_______ final (v2).pdf"; filename*=UTF-8''` +
        `${encodeURIComponent('डेटाबेस final')}%20%28v2%29.pdf`,
    );
  });

  it('a stored file that disappeared → 500, not a broken stream', async () => {
    const { api, send } = await withSubject();
    const doc = (await send(PDF, 'a.pdf')).body.document;
    const row = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
    await rm(join(storageDir, row.storageKey));
    const res = await api.get(`/api/v1/documents/${doc.id}/file`);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
  });

  it('DELETE removes the row, its jobs and the file', async () => {
    const { api, send, userId } = await withSubject();
    const doc = (await send(PDF, 'a.pdf')).body.document;
    const row = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
    await prisma.processingJob.create({
      data: { userId, jobType: 'DOCUMENT_INGEST', documentId: doc.id, payload: {} },
    });

    expect((await api.delete(`/api/v1/documents/${doc.id}`)).status).toBe(204);
    expect(existsSync(join(storageDir, row.storageKey))).toBe(false);
    expect(await prisma.processingJob.count()).toBe(0);
    expect((await api.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
    expect((await api.delete(`/api/v1/documents/${doc.id}`)).status).toBe(404);
  });

  it("another student's document is 404 everywhere, and stays", async () => {
    const asha = await withSubject();
    const doc = (await asha.send(PDF, 'a.pdf')).body.document;
    const ravi = await studentWithSubject(app, 'Ravi');
    for (const res of [
      await ravi.api.get(`/api/v1/documents/${doc.id}`),
      await ravi.api.get(`/api/v1/documents/${doc.id}/file`),
      await ravi.api.delete(`/api/v1/documents/${doc.id}`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await asha.api.get(`/api/v1/documents/${doc.id}`)).status).toBe(200);
    expect((await ravi.api.get('/api/v1/documents/not-a-uuid')).status).toBe(400);
  });
});
