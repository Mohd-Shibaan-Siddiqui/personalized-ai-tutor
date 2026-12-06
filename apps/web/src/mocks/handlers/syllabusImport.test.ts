// @vitest-environment node
// The mock syllabus import, as dev:web:mock runs it: upload → extract → polls → draft →
// confirm, plus the scanned-file failure. Node environment for the multipart upload
// (see documents.test.ts).
import { describe, expect, it } from 'vitest';
import { DEMO_STUDENT } from '../db';

const ORIGIN = 'http://localhost:3000';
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

async function call(path: string, init: { method?: string; json?: unknown; body?: FormData } = {}) {
  const res = await fetch(`${ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.json !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: init.body ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

async function uploadAndExtract(name: string) {
  const form = new FormData();
  form.set('file', new File(['%PDF-1.7 syllabus ' + name], name));
  form.set('docType', 'SYLLABUS');
  form.set('subjectId', DBMS_ID);
  const upload = await call('/api/v1/documents', { method: 'POST', body: form });
  expect(upload.status).toBe(201);
  return call(`/api/v1/subjects/${DBMS_ID}/syllabus/extract`, {
    method: 'POST',
    json: { documentId: upload.body.document.id },
  });
}

describe('mock syllabus import', () => {
  it('runs the whole flow and saves a draft once', async () => {
    await loginAsDemo();
    const job = await uploadAndExtract('dbms.pdf');
    expect(job.status).toBe(202);
    expect(job.body).toMatchObject({ status: 'PENDING', type: 'SYLLABUS_EXTRACTION' });
    expect(job.body).not.toHaveProperty('subjectId');
    expect(job.body).not.toHaveProperty('failMessage');

    const draftUrl = job.body.links.resource as string;
    expect((await call(draftUrl)).status).toBe(409); // not finished yet

    const seen: string[] = [];
    for (let poll = 0; poll < 3; poll++) {
      const state = await call(`/api/v1/jobs/${job.body.id}`);
      seen.push(`${state.body.status} ${state.body.progress}`);
    }
    expect(seen).toEqual(['RUNNING 30', 'RUNNING 60', 'SUCCEEDED 100']);

    const draft = await call(draftUrl);
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({ jobId: job.body.id, subjectId: DBMS_ID });
    expect(draft.body.units).toHaveLength(5);

    const tree = {
      units: [
        {
          id: 'tmp-1',
          unitNumber: 1,
          title: 'Introduction',
          topics: [{ id: 'tmp-2', title: 'Database-System Applications', children: [] }],
        },
      ],
      topicsWithoutUnit: [{ id: 'new-1', title: 'Extra', children: [] }],
      suggestedPrerequisites: [],
    };
    const body = { jobId: job.body.id, mode: 'REPLACE', tree };
    const saved = await call(`/api/v1/subjects/${DBMS_ID}/syllabus/confirm`, {
      method: 'POST',
      json: body,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.summary).toEqual({
      unitsAdded: 1,
      topicsAdded: 2,
      topicsMatched: 0,
      prerequisitesAdded: 0,
    });
    expect(saved.body.syllabus.topicsWithoutUnit[0]).toMatchObject({
      title: 'Extra',
      source: 'MANUAL',
    });

    const again = await call(`/api/v1/subjects/${DBMS_ID}/syllabus/confirm`, {
      method: 'POST',
      json: body,
    });
    expect([again.status, again.body.error.code]).toEqual([409, 'INVALID_STATE']);

    // A second syllabus can't REPLACE any more; MERGE matches by title.
    const second = await uploadAndExtract('dbms-v2.pdf');
    for (let poll = 0; poll < 3; poll++) await call(`/api/v1/jobs/${second.body.id}`);
    const replace = await call(`/api/v1/subjects/${DBMS_ID}/syllabus/confirm`, {
      method: 'POST',
      json: { ...body, jobId: second.body.id },
    });
    expect(replace.body.error.details.rule).toBe('SYLLABUS_NOT_EMPTY');
    const merge = await call(`/api/v1/subjects/${DBMS_ID}/syllabus/confirm`, {
      method: 'POST',
      json: { ...body, jobId: second.body.id, mode: 'MERGE' },
    });
    expect(merge.body.summary).toMatchObject({ topicsAdded: 0, topicsMatched: 2, unitsAdded: 0 });
  });

  it('a file named like a scan fails the way a scanned PDF does', async () => {
    await loginAsDemo();
    const job = await uploadAndExtract('scanned-syllabus.pdf');
    let state = job;
    for (let poll = 0; poll < 3; poll++) state = await call(`/api/v1/jobs/${job.body.id}`);
    expect(state.body).toMatchObject({ status: 'FAILED' });
    expect(state.body.errorMessage).toMatch(/looks scanned/);
  });
});
