// Syllabus import (phase-2-plan § 6, § 9 "MERGE"): extract → draft → confirm.
// The worker's part is simulated: the test writes the job's result as Python would.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, studentWithSubject } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

type Student = Awaited<ReturnType<typeof studentWithSubject>>;

function syllabusDocument(userId: string, subjectId: string | null, docType = 'SYLLABUS') {
  const id = randomUUID();
  return prisma.document.create({
    data: {
      id,
      userId,
      subjectId,
      docType: docType as 'SYLLABUS',
      title: 'Syllabus',
      originalFilename: 'syllabus.pdf',
      storageKey: `${userId}/${id}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 100,
      sha256: id.replaceAll('-', '').padEnd(64, '0'),
    },
  });
}

type StoredDraftTopic = {
  id: string;
  title: string;
  position: number;
  learningObjectives: string[];
  estimatedMinutes: number | null;
  difficulty: number | null;
  syllabusWeight: number;
  source: 'EXTRACTED';
  children: StoredDraftTopic[];
};

const draftTopic = (
  id: string,
  title: string,
  children: StoredDraftTopic[] = [],
  extra: Partial<StoredDraftTopic> = {},
): StoredDraftTopic => ({
  id,
  title,
  position: 0,
  learningObjectives: [],
  estimatedMinutes: null,
  difficulty: null,
  syllabusWeight: 1,
  source: 'EXTRACTED',
  children,
  ...extra,
});

/** A draft as the worker writes it: two units, a subtopic, one suggestion. */
function draft() {
  return {
    units: [
      {
        id: 'tmp-1',
        unitNumber: 1,
        title: 'Introduction',
        topics: [
          draftTopic('tmp-2', 'Data Models', [draftTopic('tmp-3', 'ER Model')], {
            learningObjectives: ['Compare data models'],
            estimatedMinutes: 60,
            difficulty: 2,
          }),
          draftTopic('tmp-4', 'Database Users'),
        ],
      },
      {
        id: 'tmp-5',
        unitNumber: 2,
        title: 'Relational Model',
        topics: [draftTopic('tmp-6', 'Relational Algebra'), draftTopic('tmp-7', 'SQL')],
      },
    ],
    topicsWithoutUnit: [],
    suggestedPrerequisites: [{ fromTempId: 'tmp-6', toTempId: 'tmp-7', strength: 'REQUIRED' }],
    warnings: [{ code: 'SINGLE_WORD_TOPIC', message: '“SQL” is a single word.', tempId: 'tmp-7' }],
    extraction: { method: 'RULES', model: null, promptVersion: null, pageCount: 1 },
  };
}

/** The tree part of a draft, as the browser sends it back after review. */
function treeOf(d: ReturnType<typeof draft>) {
  const strip = (t: Record<string, unknown>): Record<string, unknown> => {
    const { position: _p, source: _s, ...rest } = t;
    return { ...rest, children: (t.children as Record<string, unknown>[]).map(strip) };
  };
  return {
    units: d.units.map((u) => ({ ...u, topics: u.topics.map(strip) })),
    topicsWithoutUnit: d.topicsWithoutUnit.map(strip),
    suggestedPrerequisites: d.suggestedPrerequisites,
  };
}

/** A finished extraction job of `s`'s subject, as the worker leaves it. */
async function finishedJob(
  s: Student,
  result: object = draft(),
  data: Partial<Prisma.ProcessingJobUncheckedCreateInput> = {},
) {
  const doc = await syllabusDocument(s.userId, s.subject.id);
  return prisma.processingJob.create({
    data: {
      userId: s.userId,
      jobType: 'SYLLABUS_EXTRACTION',
      documentId: doc.id,
      status: 'SUCCEEDED',
      progress: 100,
      payload: { documentId: doc.id, subjectId: s.subject.id, existingTopics: [] },
      result,
      finishedAt: new Date(),
      ...data,
    },
  });
}

const confirm = (s: Student, body: object) =>
  s.api.post(`/api/v1/subjects/${s.subject.id}/syllabus/confirm`, body);

async function storedTopics(subjectId: string) {
  const topics = await prisma.topic.findMany({ where: { subjectId } });
  return new Map(topics.map((t) => [t.title, t]));
}

describe('POST /subjects/:id/syllabus/extract', () => {
  it('queues a job with everything the worker needs, and links to the draft', async () => {
    const s = await studentWithSubject(app);
    await s.topic('Existing Topic');
    const doc = await syllabusDocument(s.userId, s.subject.id);

    const res = await s.api.post(`/api/v1/subjects/${s.subject.id}/syllabus/extract`, {
      documentId: doc.id,
    });
    expect(res.status).toBe(202);
    expect(res.headers.location).toBe(`/api/v1/jobs/${res.body.id}`);
    expect(res.body).toMatchObject({
      type: 'SYLLABUS_EXTRACTION',
      status: 'PENDING',
      links: { resource: `/api/v1/subjects/${s.subject.id}/syllabus/draft?jobId=${res.body.id}` },
    });
    const job = await prisma.processingJob.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(job.documentId).toBe(doc.id);
    expect(job.payload).toEqual({
      documentId: doc.id,
      subjectId: s.subject.id,
      existingTopics: [{ title: 'Existing Topic' }],
    });

    // Asking again while it waits returns the same job (a double click reads the file once).
    const again = await s.api.post(`/api/v1/subjects/${s.subject.id}/syllabus/extract`, {
      documentId: doc.id,
    });
    expect(again.status).toBe(202);
    expect(again.body.id).toBe(res.body.id);
    // Once it has finished, a new extraction is a new job.
    await prisma.processingJob.update({ where: { id: res.body.id }, data: { status: 'FAILED' } });
    const third = await s.api.post(`/api/v1/subjects/${s.subject.id}/syllabus/extract`, {
      documentId: doc.id,
    });
    expect(third.body.id).not.toBe(res.body.id);
  });

  it('refuses documents that are not this subject’s syllabus', async () => {
    const s = await studentWithSubject(app);
    const other = await s.addSubject('Networks');
    const url = `/api/v1/subjects/${s.subject.id}/syllabus/extract`;
    const notes = await syllabusDocument(s.userId, s.subject.id, 'LECTURE_NOTES');
    const elsewhere = await syllabusDocument(s.userId, other.id);

    const wrongType = await s.api.post(url, { documentId: notes.id });
    expect([wrongType.status, wrongType.body.error.details.rule]).toEqual([422, 'NOT_A_SYLLABUS']);
    const wrongSubject = await s.api.post(url, { documentId: elsewhere.id });
    expect(wrongSubject.body.error.details.rule).toBe('DOCUMENT_IN_OTHER_SUBJECT');
    const missing = await s.api.post(url, { documentId: randomUUID() });
    expect(missing.status).toBe(404);
    expect((await s.api.post(url, { documentId: 'nope' })).status).toBe(400);
  });

  it("can't use another student's document or subject (404)", async () => {
    const owner = await studentWithSubject(app);
    const stranger = await studentWithSubject(app, 'Bo');
    const doc = await syllabusDocument(owner.userId, owner.subject.id);
    const mine = await stranger.api.post(
      `/api/v1/subjects/${stranger.subject.id}/syllabus/extract`,
      { documentId: doc.id },
    );
    expect(mine.status).toBe(404);
    const theirs = await stranger.api.post(
      `/api/v1/subjects/${owner.subject.id}/syllabus/extract`,
      { documentId: doc.id },
    );
    expect(theirs.status).toBe(404);
    expect(await prisma.processingJob.count()).toBe(0);
  });
});

describe('GET /subjects/:id/syllabus/draft', () => {
  const get = (s: Student, jobId: string, subjectId = s.subject.id) =>
    s.api.get(`/api/v1/subjects/${subjectId}/syllabus/draft?jobId=${jobId}`);

  it('returns the validated draft of a finished job', async () => {
    const s = await studentWithSubject(app);
    const job = await finishedJob(s);
    const res = await get(s, job.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      jobId: job.id,
      subjectId: s.subject.id,
      documentId: job.documentId,
      ...draft(),
    });
  });

  it('answers 409 with the status while there is no draft to review', async () => {
    const s = await studentWithSubject(app);
    for (const status of ['PENDING', 'RUNNING', 'FAILED', 'CANCELLED'] as const) {
      const job = await finishedJob(s, draft(), { status, result: Prisma.DbNull });
      const res = await get(s, job.id);
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([
        409,
        'INVALID_STATE',
        { status },
      ]);
    }
  });

  it('answers 502 JOB_RESULT_INVALID for a stored draft that fails validation', async () => {
    const s = await studentWithSubject(app);
    const broken = draft();
    broken.units[0]!.topics.push(draftTopic('tmp-8', 'data models')); // duplicate sibling
    for (const result of [{ units: 'nonsense' }, broken]) {
      const res = await get(s, (await finishedJob(s, result)).id);
      expect([res.status, res.body.error.code]).toEqual([502, 'JOB_RESULT_INVALID']);
      expect(JSON.stringify(res.body)).not.toContain('nonsense');
    }
  });

  it('hides jobs of other students, other subjects and other types (404)', async () => {
    const owner = await studentWithSubject(app);
    const stranger = await studentWithSubject(app, 'Bo');
    const job = await finishedJob(owner);
    expect((await get(stranger, job.id, stranger.subject.id)).status).toBe(404);
    expect((await get(stranger, job.id, owner.subject.id)).status).toBe(404);
    const other = await owner.addSubject('Networks');
    expect((await get(owner, job.id, other.id)).status).toBe(404);
    await prisma.processingJob.update({
      where: { id: job.id },
      data: { jobType: 'DOCUMENT_INGEST' },
    });
    expect((await get(owner, job.id)).status).toBe(404);
    expect(
      (await owner.api.get(`/api/v1/subjects/${owner.subject.id}/syllabus/draft`)).status,
    ).toBe(400);
  });
});

describe('POST /subjects/:id/syllabus/confirm', () => {
  it('REPLACE fills an empty subject, with provenance and suggested prerequisites', async () => {
    const s = await studentWithSubject(app);
    const job = await finishedJob(s);
    const tree = treeOf(draft());
    // Review: rename one topic, add one, drop nothing.
    tree.units[1]!.topics[1]!.title = 'Structured Query Language';
    tree.units[1]!.topics.push({ id: 'new-1', title: 'Views', children: [] });

    const res = await confirm(s, { jobId: job.id, mode: 'REPLACE', tree });
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({
      unitsAdded: 2,
      topicsAdded: 6,
      topicsMatched: 0,
      prerequisitesAdded: 1,
    });
    expect(res.body.notInNewSyllabus).toEqual([]);
    expect(res.body.syllabus.units.map((u: { title: string }) => u.title)).toEqual([
      'Introduction',
      'Relational Model',
    ]);

    const topics = await storedTopics(s.subject.id);
    expect(topics.get('Data Models')).toMatchObject({
      source: 'EXTRACTED',
      learningObjectives: ['Compare data models'],
      estimatedMinutes: 60,
      depth: 0,
      position: 0,
    });
    expect(topics.get('ER Model')).toMatchObject({
      depth: 1,
      parentTopicId: topics.get('Data Models')!.id,
    });
    expect(topics.get('Structured Query Language')!.source).toBe('EXTRACTED_EDITED');
    expect(topics.get('Views')).toMatchObject({ source: 'MANUAL', position: 2 });
    const units = await prisma.syllabusUnit.findMany({ where: { subjectId: s.subject.id } });
    expect(units.every((u) => u.sourceDocumentId === job.documentId)).toBe(true);

    // fromTempId (Relational Algebra) is learned before toTempId (now "Structured Query Language").
    const links = await prisma.topicPrerequisite.findMany({ where: { userId: s.userId } });
    expect(links).toEqual([
      expect.objectContaining({
        topicId: topics.get('Structured Query Language')!.id,
        prerequisiteTopicId: topics.get('Relational Algebra')!.id,
        source: 'AI_SUGGESTED',
        strength: 'REQUIRED',
      }),
    ]);
    const stored = await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(stored.finalizedAt).not.toBeNull();
  });

  it('saves a draft once: a second confirm and the draft itself answer 409', async () => {
    const s = await studentWithSubject(app);
    const job = await finishedJob(s);
    const body = { jobId: job.id, mode: 'MERGE', tree: treeOf(draft()) };
    expect((await confirm(s, body)).status).toBe(200);
    const again = await confirm(s, body);
    expect([again.status, again.body.error.code]).toEqual([409, 'INVALID_STATE']);
    const view = await s.api.get(`/api/v1/subjects/${s.subject.id}/syllabus/draft?jobId=${job.id}`);
    expect(view.status).toBe(409);
    expect(await prisma.topic.count()).toBe(5);
  });

  it('two confirms of one draft at the same moment save it once', async () => {
    const s = await studentWithSubject(app);
    const job = await finishedJob(s);
    const body = { jobId: job.id, mode: 'MERGE', tree: treeOf(draft()) };
    const statuses = (await Promise.all([confirm(s, body), confirm(s, body)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await prisma.topic.count()).toBe(5);
  });

  it('REPLACE is refused once the subject has units or topics', async () => {
    const s = await studentWithSubject(app);
    await s.unit('Hand-made');
    const job = await finishedJob(s);
    const res = await confirm(s, { jobId: job.id, mode: 'REPLACE', tree: treeOf(draft()) });
    expect([res.status, res.body.error.details]).toEqual([
      422,
      { rule: 'SYLLABUS_NOT_EMPTY', units: 1, topics: 0 },
    ]);
    expect(await prisma.topic.count()).toBe(0);
    expect(
      (await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).finalizedAt,
    ).toBeNull();
  });

  it('MERGE keeps IDs and hand edits, adds what is new, and lists what is missing', async () => {
    const s = await studentWithSubject(app);
    // First upload, confirmed as is.
    await confirm(s, { jobId: (await finishedJob(s)).id, mode: 'MERGE', tree: treeOf(draft()) });
    const before = await storedTopics(s.subject.id);
    const ids = (title: string) => before.get(title)!.id;
    // The student then edits by hand: a manual note, an edited topic, a new topic.
    await s.api.patch(`/api/v1/topics/${ids('Database Users')}`, { estimatedMinutes: 15 });
    const manual = await s.topic('My extra topic', { unitId: before.get('SQL')!.unitId });
    const unit2 = before.get('SQL')!.unitId;

    // A revised syllabus arrives: different casing, new subtopic, one topic gone, one new unit.
    const revised = draft();
    revised.units[0]!.topics[0]!.title = 'DATA MODELS';
    revised.units[0]!.topics[0]!.estimatedMinutes = 90; // still EXTRACTED: refreshed
    revised.units[0]!.topics[0]!.children.push(draftTopic('tmp-20', 'Network Model'));
    revised.units[0]!.topics[1]!.estimatedMinutes = 45; // hand-edited: kept at 15
    revised.units[1]!.topics.splice(0, 1); // Relational Algebra is gone
    revised.units[1]!.title = 'Renamed In New Syllabus'; // unit titles are kept
    revised.units.push({
      id: 'tmp-30',
      unitNumber: 3,
      title: 'Transactions',
      topics: [draftTopic('tmp-31', 'ACID')],
    });
    revised.suggestedPrerequisites = [
      { fromTempId: 'tmp-2', toTempId: 'tmp-31', strength: 'HELPFUL' },
    ];

    const res = await confirm(s, {
      jobId: (await finishedJob(s, revised)).id,
      mode: 'MERGE',
      tree: treeOf(revised),
    });
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({
      unitsAdded: 1,
      topicsAdded: 2,
      topicsMatched: 4,
      prerequisitesAdded: 1,
    });
    expect(res.body.notInNewSyllabus).toEqual([
      { id: ids('Relational Algebra'), title: 'Relational Algebra' },
      { id: manual.id, title: 'My extra topic' },
    ]);

    const after = await prisma.topic.findMany({ where: { subjectId: s.subject.id } });
    const byId = new Map(after.map((t) => [t.id, t]));
    // Matched topics keep their IDs; nothing was deleted.
    for (const title of [
      'Data Models',
      'ER Model',
      'Database Users',
      'SQL',
      'Relational Algebra',
    ]) {
      expect(byId.has(ids(title)), title).toBe(true);
    }
    expect(byId.get(ids('Data Models'))).toMatchObject({
      title: 'DATA MODELS',
      estimatedMinutes: 90,
    });
    expect(byId.get(ids('Database Users'))).toMatchObject({
      estimatedMinutes: 15,
      source: 'EXTRACTED_EDITED',
    });
    const network = after.find((t) => t.title === 'Network Model')!;
    expect(network).toMatchObject({ parentTopicId: ids('Data Models'), depth: 1, position: 1 });
    const units = await prisma.syllabusUnit.findMany({
      where: { subjectId: s.subject.id },
      orderBy: { unitNumber: 'asc' },
    });
    expect(units.map((u) => [u.unitNumber, u.title])).toEqual([
      [1, 'Introduction'],
      [2, 'Relational Model'],
      [3, 'Transactions'],
    ]);
    expect(units[1]!.id).toBe(unit2);
    // The old suggestion stays; the new one is added.
    expect(await prisma.topicPrerequisite.count()).toBe(2);
  });

  it('a suggested link the student already has is left as it is', async () => {
    const s = await studentWithSubject(app);
    await confirm(s, { jobId: (await finishedJob(s)).id, mode: 'MERGE', tree: treeOf(draft()) });
    const [link] = await prisma.topicPrerequisite.findMany();
    await s.api.patch(
      `/api/v1/topics/${link!.topicId}/prerequisites/${link!.prerequisiteTopicId}`,
      {
        confirmed: true,
      },
    );
    // The same syllabus again suggests the same link.
    const res = await confirm(s, {
      jobId: (await finishedJob(s)).id,
      mode: 'MERGE',
      tree: treeOf(draft()),
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.prerequisitesAdded).toBe(0);
    const links = await prisma.topicPrerequisite.findMany();
    expect(links.map((l) => l.source)).toEqual(['AI_CONFIRMED']); // not reset to a suggestion
  });

  it('a suggestion that would close a loop with existing links is refused, path spelled out', async () => {
    const s = await studentWithSubject(app);
    await confirm(s, { jobId: (await finishedJob(s)).id, mode: 'MERGE', tree: treeOf(draft()) });
    // Stored: SQL needs Relational Algebra. The new draft says the opposite.
    const revised = draft();
    revised.suggestedPrerequisites = [
      { fromTempId: 'tmp-7', toTempId: 'tmp-6', strength: 'REQUIRED' },
    ];
    const job = await finishedJob(s, revised);
    const res = await confirm(s, { jobId: job.id, mode: 'MERGE', tree: treeOf(revised) });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual({
      rule: 'PREREQUISITE_CYCLE',
      path: [
        { id: 'tmp-6', title: 'Relational Algebra' },
        { id: 'tmp-7', title: 'SQL' },
        { id: 'tmp-6', title: 'Relational Algebra' },
      ],
    });
    expect(res.body.error.message).toContain('Relational Algebra → SQL → Relational Algebra');
    // Nothing of the second confirm was written, and the draft can still be saved.
    expect(await prisma.topicPrerequisite.count()).toBe(1);
    expect(
      (await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).finalizedAt,
    ).toBeNull();
  });

  it('refuses a tree that breaks a rule, before writing anything', async () => {
    const s = await studentWithSubject(app);
    const job = await finishedJob(s);
    const tree = treeOf(draft());
    tree.units[0]!.topics.push({ id: 'new-1', title: 'data-models', children: [] });
    const res = await confirm(s, { jobId: job.id, mode: 'MERGE', tree });
    expect([res.status, res.body.error.details.rule]).toEqual([422, 'DUPLICATE_SIBLING_TITLE']);
    expect(await prisma.topic.count()).toBe(0);
  });

  it('accepts a large reviewed syllabus (over the general 100 kB body limit)', async () => {
    const s = await studentWithSubject(app);
    const objectives = Array.from({ length: 3 }, (_, i) => `Objective ${i} `.padEnd(250, 'x'));
    const topics = Array.from({ length: 400 }, (_, i) => ({
      id: `new-${i}`,
      title: `Topic number ${i}`,
      learningObjectives: objectives,
      children: [],
    }));
    const tree = { units: [], topicsWithoutUnit: topics, suggestedPrerequisites: [] };
    expect(JSON.stringify(tree).length).toBeGreaterThan(200_000);
    const res = await confirm(s, { jobId: (await finishedJob(s)).id, mode: 'REPLACE', tree });
    expect(res.status).toBe(200);
    expect(res.body.summary.topicsAdded).toBe(400);
    // Other endpoints keep the small limit.
    const big = await s.api.post(`/api/v1/subjects/${s.subject.id}/units`, {
      title: 'x'.repeat(200_000),
    });
    expect(big.status).toBe(413);
  });

  it("can't confirm into another student's subject or with their job (404)", async () => {
    const owner = await studentWithSubject(app);
    const stranger = await studentWithSubject(app, 'Bo');
    const job = await finishedJob(owner);
    const body = { jobId: job.id, mode: 'MERGE', tree: treeOf(draft()) };
    expect(
      (await stranger.api.post(`/api/v1/subjects/${stranger.subject.id}/syllabus/confirm`, body))
        .status,
    ).toBe(404);
    expect(
      (await stranger.api.post(`/api/v1/subjects/${owner.subject.id}/syllabus/confirm`, body))
        .status,
    ).toBe(404);
    expect(await prisma.topic.count()).toBe(0);
  });
});
