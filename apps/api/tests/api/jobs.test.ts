// Jobs API (api-documentation § 6.1): status for polling, links.resource, cancel rules,
// ownership. Jobs are inserted directly: the endpoints that create them come later.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, student, studentWithSubject } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

function job(userId: string, data: Partial<Prisma.ProcessingJobUncheckedCreateInput> = {}) {
  return prisma.processingJob.create({
    data: {
      userId,
      jobType: 'SYLLABUS_EXTRACTION',
      payload: { subjectId: '00000000-0000-4000-8000-000000000999', secret: 'internal' },
      ...data,
    },
  });
}

describe('GET /api/v1/jobs/:id', () => {
  it('returns the polling shape, never the payload or the raw result', async () => {
    const { api, userId, subject } = await studentWithSubject(app);
    const created = await job(userId, {
      status: 'RUNNING',
      progress: 40,
      payload: { subjectId: subject.id, storageKey: 'x/y.pdf' },
      result: { draft: 'internal' },
    });

    const res = await api.get(`/api/v1/jobs/${created.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: created.id,
      type: 'SYLLABUS_EXTRACTION',
      status: 'RUNNING',
      progress: 40,
      errorMessage: null,
      createdAt: created.createdAt.toISOString(),
      finishedAt: null,
      links: { resource: `/api/v1/subjects/${subject.id}/syllabus/draft?jobId=${created.id}` },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|internal/);
  });

  it('links a document job to its document, and gives null when nothing fits', async () => {
    const { api, userId } = await student(app);
    const doc = await prisma.document.create({
      data: {
        userId,
        docType: 'SYLLABUS',
        title: 't',
        originalFilename: 't.pdf',
        storageKey: `${userId}/00000000-0000-4000-8000-000000000001.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 10n,
        sha256: 'a'.repeat(64),
      },
    });
    const ingest = await job(userId, { jobType: 'DOCUMENT_INGEST', documentId: doc.id });
    const broken = await job(userId, { payload: { unexpected: true } });
    expect((await api.get(`/api/v1/jobs/${ingest.id}`)).body.links).toEqual({
      resource: `/api/v1/documents/${doc.id}`,
    });
    expect((await api.get(`/api/v1/jobs/${broken.id}`)).body.links).toEqual({ resource: null });
  });

  it("another student's job is 404; a malformed ID is 400", async () => {
    const asha = await student(app);
    const ravi = await student(app, 'Ravi');
    const theirs = await job(asha.userId);
    expect((await ravi.api.get(`/api/v1/jobs/${theirs.id}`)).status).toBe(404);
    expect((await ravi.api.post(`/api/v1/jobs/${theirs.id}/cancel`)).status).toBe(404);
    expect((await ravi.api.get('/api/v1/jobs/123')).status).toBe(400);
    expect(
      (await prisma.processingJob.findUniqueOrThrow({ where: { id: theirs.id } })).status,
    ).toBe('PENDING');
  });
});

describe('POST /api/v1/jobs/:id/cancel', () => {
  it('cancels a pending job (202); cancelling again changes nothing', async () => {
    const { api, userId } = await student(app);
    const pending = await job(userId);
    const first = await api.post(`/api/v1/jobs/${pending.id}/cancel`);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ status: 'CANCELLED', finishedAt: expect.any(String) });

    const second = await api.post(`/api/v1/jobs/${pending.id}/cancel`);
    expect(second.status).toBe(202);
    expect(second.body.finishedAt).toBe(first.body.finishedAt);
  });

  it("cancels a running job, and the worker's late result can't overwrite it", async () => {
    const { api, userId } = await student(app);
    const running = await job(userId, { status: 'RUNNING', lockedBy: 'worker-1' });
    expect((await api.post(`/api/v1/jobs/${running.id}/cancel`)).body.status).toBe('CANCELLED');

    // The worker's final write is conditional on RUNNING (step 6), so it changes nothing.
    const { count } = await prisma.processingJob.updateMany({
      where: { id: running.id, status: 'RUNNING', lockedBy: 'worker-1' },
      data: { status: 'SUCCEEDED', result: { draft: 'late' } },
    });
    expect(count).toBe(0);
    expect((await api.get(`/api/v1/jobs/${running.id}`)).body.status).toBe('CANCELLED');
  });

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'a %s job cannot be cancelled: 409 INVALID_STATE',
    async (status) => {
      const { api, userId } = await student(app);
      const done = await job(userId, { status, finishedAt: new Date() });
      const res = await api.post(`/api/v1/jobs/${done.id}/cancel`);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: 'INVALID_STATE', details: { status } });
      expect(
        (await prisma.processingJob.findUniqueOrThrow({ where: { id: done.id } })).status,
      ).toBe(status);
    },
  );
});
