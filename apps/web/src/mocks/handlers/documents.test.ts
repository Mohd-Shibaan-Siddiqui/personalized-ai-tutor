// @vitest-environment node
// The mock documents/jobs API follows the real API's rules that the UI relies on.
//
// Why the node environment: under jsdom, the global File/Blob/FormData are jsdom's, but
// fetch is Node's (undici). Undici then sends jsdom FormData with a wrong Content-Length
// and can't parse multipart bodies (request.formData() fails). This file renders
// nothing, so it runs with Node's own classes. (The browser, dev:web:mock, has one set.)
import { describe, expect, it } from 'vitest';
import { db, DEMO_STUDENT } from '../db';

const ORIGIN = 'http://localhost:3000';
// MSW resolves its relative handler paths ("/api/v1/...") against `location`, which
// Node doesn't have. Give it the same origin the requests below use.
Object.defineProperty(globalThis, 'location', { value: new URL(ORIGIN), configurable: true });
const DBMS_ID = '00000000-0000-4000-8000-000000000201';

let token = '';
async function loginAsDemo() {
  const res = await fetch(`${ORIGIN}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(DEMO_STUDENT),
  });
  token = ((await res.json()) as { accessToken: string }).accessToken;
}

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${ORIGIN}${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } });

function upload(content: string | Uint8Array<ArrayBuffer>, name: string, fields = {}) {
  const form = new FormData();
  form.set('file', new File([content], name));
  for (const [key, value] of Object.entries({
    docType: 'SYLLABUS',
    subjectId: DBMS_ID,
    ...fields,
  })) {
    form.set(key, String(value));
  }
  return call('/api/v1/documents', { method: 'POST', body: form });
}

describe('mock documents API', () => {
  it('stores a syllabus, serves it back, refuses the same bytes again, deletes it', async () => {
    await loginAsDemo();
    const created = await upload('%PDF-1.7 demo', 'DBMS Syllabus.pdf');
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body).toMatchObject({
      document: { title: 'DBMS Syllabus', mimeType: 'application/pdf', status: 'QUEUED' },
      jobId: null,
    });
    expect(body.document).not.toHaveProperty('userId');
    expect(body.document).not.toHaveProperty('fingerprint');

    const file = await call(`/api/v1/documents/${body.document.id}/file`);
    expect(await file.text()).toBe('%PDF-1.7 demo');

    const again = await upload('%PDF-1.7 demo', 'copy.pdf');
    expect(again.status).toBe(409);
    expect((await again.json()).error.details).toEqual({ existingDocumentId: body.document.id });

    const removed = await call(`/api/v1/documents/${body.document.id}`, { method: 'DELETE' });
    expect(removed.status).toBe(204);
    expect(db.state.documents).toHaveLength(0);
  });

  it('decides the type from the content and checks the fields', async () => {
    await loginAsDemo();
    expect((await upload('not a pdf', 'fake.pdf')).status).toBe(415);
    expect((await upload(new Uint8Array([0x68, 0, 0x69]), 'a.txt')).status).toBe(415);
    expect((await upload('# Unit 1', 'slides.pptx')).status).toBe(415);
    expect((await upload('# Unit 1', 'a.md', { docType: 'LECTURE_NOTES' })).status).toBe(400);
    const otherSubject = await upload('# Unit 1', 'a.md', {
      subjectId: '00000000-0000-4000-8000-000000000999',
    });
    expect(otherSubject.status).toBe(404);
    expect((await upload('# Unit 1', 'a.md')).status).toBe(201);
  });
});

describe('mock jobs API', () => {
  it('cancels unfinished jobs once; finished ones answer 409', async () => {
    await loginAsDemo();
    const userId = db.findByEmail(DEMO_STUDENT.email)!.id;
    const base = {
      userId,
      documentId: null,
      type: 'SYLLABUS_EXTRACTION' as const,
      progress: null,
      errorMessage: null,
      createdAt: '2026-12-06T10:00:00.000Z',
      finishedAt: null,
      links: { resource: null },
    };
    const running = { ...base, id: crypto.randomUUID(), status: 'RUNNING' as const };
    const done = { ...base, id: crypto.randomUUID(), status: 'SUCCEEDED' as const };
    db.update((s) => {
      s.jobs.push(running, done);
    });
    const cancel = (id: string) => call(`/api/v1/jobs/${id}/cancel`, { method: 'POST' });

    const first = await cancel(running.id);
    expect(first.status).toBe(202);
    const job = await first.json();
    expect(job).toMatchObject({ status: 'CANCELLED', finishedAt: expect.any(String) });
    expect(job).not.toHaveProperty('userId');
    expect((await (await cancel(running.id)).json()).finishedAt).toBe(job.finishedAt);
    expect((await cancel(done.id)).status).toBe(409);
  });
});
