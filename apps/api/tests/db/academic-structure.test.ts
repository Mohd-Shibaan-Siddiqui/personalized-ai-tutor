// Integration tests for migration 20261206085006_academic_structure, against the test
// database. Two parts:
//  1. The rules the database enforces itself (hand-written uniques, CHECKs, cascades), run
//     as tutor_app, so they hold even if application code has a bug.
//  2. The tutor_ai boundary (database-schema.md § 7): the AI service's role can run the job
//     worker's queries and NOTHING else. This is a security boundary, so it gets a test.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrisma } from '../../src/lib/prisma.js';
import { resetDatabase, testConfig } from '../helpers.js';

const prisma = createPrisma(testConfig().databaseUrl);

const aiUrl = process.env.TEST_AI_DATABASE_URL;
if (!aiUrl) {
  throw new Error('TEST_AI_DATABASE_URL is not set (run `npm run setup:env` in the repo root).');
}
/** Connects as tutor_ai, the way the Python AI service will (plain SQL, no Prisma). */
const ai = new pg.Pool({ connectionString: aiUrl, max: 3 });

beforeEach(() => resetDatabase(prisma));
afterAll(async () => {
  await ai.end();
  await prisma.$disconnect();
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

let counter = 0;
function createUser() {
  return prisma.user.create({
    data: { email: `student${++counter}@example.com`, passwordHash: 'not-a-real-hash' },
  });
}

function createCourse(userId: string, data: Record<string, unknown> = {}) {
  return prisma.course.create({
    data: {
      userId,
      name: 'B.Tech CSE, Semester 5',
      semesterNumber: 5,
      academicYear: '2026-27',
      ...data,
    },
  });
}

async function createSubject(data: Record<string, unknown> = {}) {
  const user = await createUser();
  const course = await createCourse(user.id);
  const subject = await prisma.subject.create({
    data: { userId: user.id, courseId: course.id, name: 'Database Management Systems', ...data },
  });
  return { user, course, subject };
}

function createTopic(
  subject: { id: string; userId: string },
  title: string,
  data: Record<string, unknown> = {},
) {
  return prisma.topic.create({
    data: {
      userId: subject.userId,
      subjectId: subject.id,
      title,
      normalizedTitle: title.toLowerCase(),
      position: 0,
      depth: 0,
      source: 'MANUAL',
      ...data,
    },
  });
}

let fileCounter = 0;
function createDocument(userId: string, data: Record<string, unknown> = {}) {
  const n = ++fileCounter;
  return prisma.document.create({
    data: {
      userId,
      docType: 'SYLLABUS',
      title: 'DBMS syllabus',
      originalFilename: 'syllabus.pdf',
      storageKey: `${userId}/${n}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 1024n,
      sha256: n.toString(16).padStart(64, '0'),
      ...data,
    },
  });
}

function createJob(userId: string, data: Record<string, unknown> = {}) {
  return prisma.processingJob.create({
    data: { userId, jobType: 'SYLLABUS_EXTRACTION', payload: { subjectId: 'x' }, ...data },
  });
}

// ─── 1. Rules enforced by the database ───────────────────────────────────────

describe('courses', () => {
  it('allows only one active course per student (partial unique index)', async () => {
    const user = await createUser();
    await createCourse(user.id);
    await expect(createCourse(user.id)).rejects.toMatchObject({ code: 'P2002' });
    // Inactive courses don't count, and another student is unaffected.
    await createCourse(user.id, { isActive: false });
    await createCourse((await createUser()).id);
  });

  it('rejects out-of-range or malformed values (CHECK constraints)', async () => {
    const user = await createUser();
    await expect(createCourse(user.id, { semesterNumber: 13 })).rejects.toThrow(
      /courses_semester_number_ck/,
    );
    await expect(createCourse(user.id, { academicYear: '2026' })).rejects.toThrow(
      /courses_academic_year_format_ck/,
    );
    await expect(
      createCourse(user.id, {
        startsOn: new Date('2026-12-01'),
        endsOn: new Date('2026-07-01'),
      }),
    ).rejects.toThrow(/courses_dates_ck/);
    await expect(createCourse(user.id, { name: '   ' })).rejects.toThrow(
      /courses_name_not_blank_ck/,
    );
  });
});

describe('subjects', () => {
  it('keeps names unique within a course, ignoring case (expression index)', async () => {
    const { subject, course } = await createSubject();
    await expect(
      prisma.subject.create({
        data: { userId: subject.userId, courseId: course.id, name: 'DATABASE management systems' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('checks familiarity and colour', async () => {
    await expect(createSubject({ selfRatedFamiliarity: 5 })).rejects.toThrow(
      /subjects_familiarity_ck/,
    );
    await expect(createSubject({ color: 'blue' })).rejects.toThrow(/subjects_color_format_ck/);
    const { subject } = await createSubject({ selfRatedFamiliarity: 0, color: '#4F46E5' });
    expect(subject.color).toBe('#4F46E5');
  });
});

describe('topics', () => {
  it('rejects duplicate top-level titles (UNIQUE NULLS NOT DISTINCT)', async () => {
    const { subject } = await createSubject();
    await createTopic(subject, 'normalization');
    // Without NULLS NOT DISTINCT, two NULL parents count as different and this would pass.
    await expect(createTopic(subject, 'normalization')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects duplicate siblings but allows the same title under different parents', async () => {
    const { subject } = await createSubject();
    const a = await createTopic(subject, 'normalization');
    const b = await createTopic(subject, 'transactions');
    await createTopic(subject, 'examples', { parentTopicId: a.id, depth: 1 });
    await createTopic(subject, 'examples', { parentTopicId: b.id, depth: 1 });
    await expect(
      createTopic(subject, 'examples', { parentTopicId: a.id, depth: 1 }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('defaults learning objectives to an empty list and refuses NULL', async () => {
    const { subject } = await createSubject();
    const topic = await createTopic(subject, 'er model');
    expect(topic.learningObjectives).toEqual([]);
    expect(topic.syllabusWeight.toString()).toBe('1');
    await expect(
      prisma.$executeRaw`UPDATE topics SET learning_objectives = NULL WHERE id = ${topic.id}::uuid`,
    ).rejects.toThrow(/topics_learning_objectives_not_null_ck/);
  });

  it('ties depth 0 to having no parent, and caps depth at 3', async () => {
    const { subject } = await createSubject();
    const parent = await createTopic(subject, 'sql');
    await expect(createTopic(subject, 'joins', { depth: 1 })).rejects.toThrow(
      /topics_depth_matches_parent_ck/,
    );
    await expect(
      createTopic(subject, 'joins', { parentTopicId: parent.id, depth: 0 }),
    ).rejects.toThrow(/topics_depth_matches_parent_ck/);
    await expect(
      createTopic(subject, 'joins', { parentTopicId: parent.id, depth: 4 }),
    ).rejects.toThrow(/topics_depth_ck/);
  });

  it('checks difficulty, minutes and weight ranges', async () => {
    const { subject } = await createSubject();
    await expect(createTopic(subject, 'a', { difficulty: 6 })).rejects.toThrow(
      /topics_difficulty_ck/,
    );
    await expect(createTopic(subject, 'b', { estimatedMinutes: 0 })).rejects.toThrow(
      /topics_estimated_minutes_ck/,
    );
    await expect(createTopic(subject, 'c', { syllabusWeight: 0 })).rejects.toThrow(
      /topics_syllabus_weight_ck/,
    );
  });

  it('keeps topics when their unit is deleted (unit_id set null)', async () => {
    const { subject } = await createSubject();
    const unit = await prisma.syllabusUnit.create({
      data: { userId: subject.userId, subjectId: subject.id, unitNumber: 1, title: 'Unit I' },
    });
    const topic = await createTopic(subject, 'er model', { unitId: unit.id });
    await prisma.syllabusUnit.delete({ where: { id: unit.id } });
    expect(await prisma.topic.findUnique({ where: { id: topic.id } })).toMatchObject({
      unitId: null,
    });
  });

  it('deletes subtopics and prerequisite edges with their topic (cascade)', async () => {
    const { subject } = await createSubject();
    const parent = await createTopic(subject, 'normalization');
    const child = await createTopic(subject, '3nf', { parentTopicId: parent.id, depth: 1 });
    const other = await createTopic(subject, 'functional dependencies');
    await prisma.topicPrerequisite.create({
      data: {
        topicId: child.id,
        prerequisiteTopicId: other.id,
        userId: subject.userId,
        source: 'USER',
      },
    });
    await prisma.topic.delete({ where: { id: parent.id } });
    expect(await prisma.topic.count({ where: { id: child.id } })).toBe(0);
    expect(await prisma.topicPrerequisite.count()).toBe(0);
  });
});

describe('topic_prerequisites', () => {
  it('rejects a topic that is its own prerequisite', async () => {
    const { subject } = await createSubject();
    const topic = await createTopic(subject, 'sql');
    await expect(
      prisma.topicPrerequisite.create({
        data: {
          topicId: topic.id,
          prerequisiteTopicId: topic.id,
          userId: subject.userId,
          source: 'USER',
        },
      }),
    ).rejects.toThrow(/topic_prerequisites_not_self_ck/);
  });
});

describe('documents and jobs', () => {
  it('finds a re-upload of the same file by (user_id, sha256)', async () => {
    const user = await createUser();
    const doc = await createDocument(user.id);
    await expect(
      createDocument(user.id, { sha256: doc.sha256, storageKey: `${user.id}/other.pdf` }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a malformed sha256', async () => {
    const user = await createUser();
    await expect(createDocument(user.id, { sha256: 'ABC' })).rejects.toThrow(
      /documents_sha256_format_ck/,
    );
  });

  it('applies the job defaults and checks progress', async () => {
    const user = await createUser();
    const job = await createJob(user.id);
    expect(job).toMatchObject({ status: 'PENDING', attempts: 0, maxAttempts: 3, result: null });
    await expect(createJob(user.id, { progress: 101 })).rejects.toThrow(
      /processing_jobs_progress_ck/,
    );
  });

  it('deleting a document removes its jobs and unlinks units extracted from it', async () => {
    const { subject } = await createSubject();
    const doc = await createDocument(subject.userId, { subjectId: subject.id });
    const unit = await prisma.syllabusUnit.create({
      data: {
        userId: subject.userId,
        subjectId: subject.id,
        unitNumber: 1,
        title: 'Unit I',
        sourceDocumentId: doc.id,
      },
    });
    await createJob(subject.userId, { documentId: doc.id });
    await prisma.document.delete({ where: { id: doc.id } });
    expect(await prisma.processingJob.count()).toBe(0);
    expect(await prisma.syllabusUnit.findUnique({ where: { id: unit.id } })).toMatchObject({
      sourceDocumentId: null,
    });
  });
});

// ─── 2. The tutor_ai boundary ────────────────────────────────────────────────

/** The claim query the Python worker will use (ai-architecture § 3.2). */
const CLAIM_SQL = `
  UPDATE processing_jobs
     SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(), locked_by = $1,
         started_at = coalesce(started_at, now()), updated_at = now()
   WHERE id = (SELECT id FROM processing_jobs
                WHERE status = 'PENDING' AND run_after <= now()
                ORDER BY run_after
                LIMIT 1
                FOR UPDATE SKIP LOCKED)
  RETURNING id, job_type, payload`;

describe('tutor_ai permissions', () => {
  it('can claim a job, report progress and store a result', async () => {
    const user = await createUser();
    const job = await createJob(user.id);

    const claimed = await ai.query(CLAIM_SQL, ['worker-1']);
    expect(claimed.rows).toEqual([
      { id: job.id, job_type: 'SYLLABUS_EXTRACTION', payload: { subjectId: 'x' } },
    ]);
    await ai.query(`UPDATE processing_jobs SET progress = 50, updated_at = now() WHERE id = $1`, [
      job.id,
    ]);
    await ai.query(
      `UPDATE processing_jobs SET status = 'SUCCEEDED', result = $2, progress = 100,
              finished_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now()
        WHERE id = $1`,
      [job.id, JSON.stringify({ units: [] })],
    );
    expect(await prisma.processingJob.findUnique({ where: { id: job.id } })).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
      progress: 100,
      result: { units: [] },
    });
  });

  it('never gives the same job to two workers (FOR UPDATE SKIP LOCKED)', async () => {
    const user = await createUser();
    await createJob(user.id);
    await createJob(user.id);
    const first = await ai.connect();
    const second = await ai.connect();
    try {
      await first.query('BEGIN');
      await second.query('BEGIN');
      const a = await first.query(CLAIM_SQL, ['worker-a']);
      // Without SKIP LOCKED this would wait for the first transaction, then find nothing.
      const b = await second.query(CLAIM_SQL, ['worker-b']);
      await first.query('COMMIT');
      await second.query('COMMIT');
      expect(a.rows).toHaveLength(1);
      expect(b.rows).toHaveLength(1);
      expect(a.rows[0].id).not.toBe(b.rows[0].id);
    } finally {
      first.release();
      second.release();
    }
  });

  it("can't change a job's owner, type or input, create jobs or delete them", async () => {
    const user = await createUser();
    const job = await createJob(user.id);
    for (const sql of [
      `UPDATE processing_jobs SET payload = '{}' WHERE id = $1`,
      `UPDATE processing_jobs SET user_id = gen_random_uuid() WHERE id = $1`,
      `UPDATE processing_jobs SET job_type = 'DOCUMENT_INGEST' WHERE id = $1`,
      `UPDATE processing_jobs SET finalized_at = now() WHERE id = $1`,
      `DELETE FROM processing_jobs WHERE id = $1`,
    ]) {
      await expect(ai.query(sql, [job.id]), sql).rejects.toThrow(/permission denied/);
    }
    await expect(
      ai.query(
        `INSERT INTO processing_jobs (user_id, job_type, payload, updated_at)
         VALUES ($1, 'SYLLABUS_EXTRACTION', '{}', now())`,
        [user.id],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('can read documents and update only their processing columns', async () => {
    const user = await createUser();
    const doc = await createDocument(user.id);
    const read = await ai.query('SELECT storage_key FROM documents WHERE id = $1', [doc.id]);
    expect(read.rows).toEqual([{ storage_key: doc.storageKey }]);
    await ai.query(
      `UPDATE documents SET status = 'PROCESSING', page_count = 3, extraction_method = 'TEXT_LAYER',
              updated_at = now() WHERE id = $1`,
      [doc.id],
    );
    for (const sql of [
      `UPDATE documents SET storage_key = 'elsewhere.pdf' WHERE id = $1`,
      `UPDATE documents SET user_id = gen_random_uuid() WHERE id = $1`,
      `DELETE FROM documents WHERE id = $1`,
    ]) {
      await expect(ai.query(sql, [doc.id]), sql).rejects.toThrow(/permission denied/);
    }
  });

  it('cannot read any other table', async () => {
    for (const table of [
      'users',
      'refresh_tokens',
      'student_profiles',
      'courses',
      'subjects',
      'syllabus_units',
      'topics',
      'topic_prerequisites',
      'scheduled_exams',
      'scheduled_exam_units',
      '_prisma_migrations',
    ]) {
      await expect(ai.query(`SELECT 1 FROM ${table} LIMIT 1`), table).rejects.toThrow(
        /permission denied/,
      );
    }
  });
});
