// Syllabus import through the whole stack (phase-2-plan § 9 "E2E", golden-path step 2):
// the browser uploads a file → Node stores it and queues a job → the Python worker (mock
// mode: rule-based extraction, no model) claims the job from PostgreSQL as tutor_ai, reads
// the file from STORAGE_DIR and writes the draft → the review screen → Save (REPLACE) →
// tree and prerequisite graph → a revised syllabus → Save (MERGE) keeps the topic IDs.
// A text-free PDF shows the "scanned" message. Because the job only finishes if the AI
// service can reach the database, this also proves that connection on every run.
//
// The student and their subject are created through the API (onboarding itself is
// covered by smoke.spec.ts). Registering through the page's request context gives the
// browser the refresh cookie, so the app opens already logged in.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Syllabus, TopicNode } from '@ai-tutor/contracts';
import { expect, test, type Page } from '@playwright/test';

// The same plain-text syllabus the Python tests use (services/ai/tests/test_syllabus_samples.py):
// 5 units, 63 topics, one suggested prerequisite ("SQL" before "Advanced SQL").
const DBMS_TXT = readFileSync(
  join(import.meta.dirname, '../../../services/ai/tests/fixtures/syllabi/dbms.txt'),
  'utf8',
);

// A new version of it: "Deadlock handling" removed, a Unit VI with three topics added,
// which brings a second suggestion ("Query processing" before "Distributed query processing").
const DBMS_REVISED_TXT = DBMS_TXT.replace(' Deadlock handling.', '').replace(
  'Text Books:',
  'UNIT VI Distributed Databases\n' +
    'Distributed data storage, Distributed transactions, Distributed query processing.\n\n' +
    'Text Books:',
);

/** A valid one-page PDF with no text on it: what a scanned syllabus looks like to the
 * text extractor (an image-only page has no selectable text either). */
function textFreePdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function collectPageErrors(page: Page): Error[] {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  return errors;
}

/** Registers a student and sets up a course with one subject, through the API. */
async function studentWithSubject(page: Page, subjectName: string): Promise<string> {
  // Node accepts state-changing requests only from the web app's origin (CSRF check).
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const request = page.request;
  const send = async (method: 'post' | 'put', url: string, token: string | null, data: object) => {
    const response = await request[method](url, {
      data,
      headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    expect(response.ok(), `${method.toUpperCase()} ${url}: ${await response.text()}`).toBe(true);
    return response.json() as Promise<Record<string, unknown>>;
  };

  const email = `e2e-syllabus-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
  const registered = await send('post', '/api/v1/auth/register', null, {
    email,
    password: 'e2e-correct-horse-42',
    fullName: 'Ravi Kumar',
  });
  const token = registered.accessToken as string;
  await send('put', '/api/v1/profile', token, {
    fullName: 'Ravi Kumar',
    institution: 'XYZ Institute of Technology',
    degreeProgram: 'B.Tech CSE',
    timezone: 'Asia/Kolkata',
    explanationLanguage: 'en',
    defaultExplanationLevel: 'INTERMEDIATE',
    preferredSessionMinutes: 50,
    breakMinutes: 10,
    maxDailyStudyMinutes: 180,
  });
  const course = await send('post', '/api/v1/courses', token, {
    name: 'B.Tech CSE, Semester 5',
    semesterNumber: 5,
    academicYear: '2026-27',
  });
  const subject = await send('post', `/api/v1/courses/${course.id as string}/subjects`, token, {
    name: subjectName,
  });
  await send('post', '/api/v1/profile/onboarding/complete', token, {});
  return subject.id as string;
}

async function uploadSyllabus(
  page: Page,
  name: string,
  mimeType: string,
  content: Buffer | string,
) {
  await page
    .getByLabel('Syllabus file')
    .setInputFiles({ name, mimeType, buffer: Buffer.from(content) });
  await page.getByRole('button', { name: 'Read syllabus' }).click();
  await expect(page).toHaveURL(/\/syllabus\/review\/[0-9a-f-]{36}$/);
}

/** Reloads the subject page and returns the tree the app loaded from the API. */
async function reloadSubject(page: Page, subjectId: string): Promise<Syllabus> {
  const loaded = page.waitForResponse(
    (r) =>
      r.request().method() === 'GET' &&
      new URL(r.url()).pathname === `/api/v1/subjects/${subjectId}/syllabus` &&
      r.ok(),
  );
  await page.goto(`/subjects/${subjectId}`);
  return (await (await loaded).json()) as Syllabus;
}

/** Topic ID by "unit number / title path", e.g. "1/Database Languages/DDL". */
function topicIds(syllabus: Syllabus): Map<string, string> {
  const ids = new Map<string, string>();
  const walk = (prefix: string, topics: TopicNode[]) => {
    for (const topic of topics) {
      const key = `${prefix}/${topic.title}`;
      expect(ids.has(key), `duplicate topic path ${key}`).toBe(false);
      ids.set(key, topic.id);
      walk(key, topic.children);
    }
  };
  for (const unit of syllabus.units) walk(String(unit.unitNumber), unit.topics);
  walk('-', syllabus.topicsWithoutUnit);
  return ids;
}

test('syllabus import: upload → review → save → graph → revised syllabus → merge keeps topic IDs', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pageErrors = collectPageErrors(page);
  const subjectId = await studentWithSubject(page, 'Database Management Systems');
  let firstIds = new Map<string, string>();

  await test.step('upload: the worker reads the file and the draft is shown', async () => {
    await page.goto(`/subjects/${subjectId}`);
    await expect(
      page.getByRole('heading', { name: /Database Management Systems/, level: 1 }),
    ).toBeVisible();
    await uploadSyllabus(page, 'dbms-syllabus.txt', 'text/plain', DBMS_TXT);
    // The job is polled every 2 s; the mock worker finishes in a few seconds.
    await expect(page.getByText(/Read 1 page with pattern rules/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('region', { name: /^Unit \d/ })).toHaveCount(5);
    await expect(page.getByText(/Saving creates these units and topics/)).toBeVisible();
  });

  await test.step('review: rename a topic, delete one, keep the suggestion, save (REPLACE)', async () => {
    const unit1 = page.getByRole('region', { name: 'Unit 1: Introduction' });
    await unit1.getByRole('button', { name: 'Rename DDL' }).click();
    await unit1.getByLabel('New name for DDL').fill('Data Definition Language');
    await unit1.getByRole('button', { name: 'Save' }).click();
    // A topic's title shares its text with the "(From your syllabus…)" badge, so its own
    // buttons (named after the title) show which topics are there.
    const topicButton = (action: string, title: string) =>
      unit1.getByRole('button', { name: `${action} ${title}`, exact: true });
    await expect(topicButton('Rename', 'Data Definition Language')).toBeVisible();
    await expect(topicButton('Rename', 'DDL')).toHaveCount(0);
    await expect(unit1.getByText('(From your syllabus, edited)')).toHaveCount(1);

    await expect(topicButton('Delete', 'Database Architecture')).toBeVisible();
    await topicButton('Delete', 'Database Architecture').click();
    await unit1.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(topicButton('Delete', 'Database Architecture')).toHaveCount(0);

    const suggestions = page.getByRole('list', { name: 'Suggested prerequisites' });
    await expect(suggestions.getByRole('checkbox')).toHaveCount(1);
    await expect(
      suggestions.getByRole('checkbox', { name: /Learn SQL before Advanced SQL/ }),
    ).toBeChecked();

    await page.getByRole('button', { name: 'Save syllabus' }).click();
    await expect(
      page.getByText(
        'Syllabus saved: 62 topics added, 5 units added, 1 suggested prerequisites to confirm.',
      ),
    ).toBeVisible();
  });

  await test.step('reload: the tree comes from the database', async () => {
    const saved = await reloadSubject(page, subjectId);
    firstIds = topicIds(saved);
    expect(firstIds.size).toBe(62);
    expect(firstIds.has('1/Database Languages/Data Definition Language')).toBe(true);
    expect(firstIds.has('1/Database Architecture')).toBe(false);
    await expect(page.getByRole('region', { name: 'Unit 5: Storage and Indexing' })).toContainText(
      'Query processing',
    );
  });

  await test.step('graph: the suggested prerequisite is a dashed arrow', async () => {
    await page.getByRole('tab', { name: 'Prerequisite graph' }).click();
    const graph = page.getByRole('group', { name: /Prerequisite graph/ });
    await expect(graph.locator('.react-flow__node')).toHaveCount(62);
    await expect(graph.locator('.react-flow__edge')).toHaveCount(1);
    await expect(graph.locator('.react-flow__edge path').first()).toHaveAttribute(
      'style',
      /stroke-dasharray: 6(px)?,? 4/,
    );
    await expect(page.getByText('Advanced SQL needs: SQL (helpful, suggested)')).toBeVisible();
  });

  await test.step('revised syllabus: drop the new suggestion, save (MERGE)', async () => {
    await page.getByRole('tab', { name: 'Topics' }).click();
    await uploadSyllabus(page, 'dbms-syllabus-2027.txt', 'text/plain', DBMS_REVISED_TXT);
    await expect(page.getByText(/Read 1 page with pattern rules/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/Saving merges/)).toBeVisible();
    await page
      .getByRole('checkbox', { name: /Learn Query processing before Distributed query processing/ })
      .uncheck();
    await page.getByRole('button', { name: 'Save syllabus' }).click();
    // 65 topics in the revised draft: 60 match saved topics. New: "DDL" (the student
    // renamed it), "Database Architecture" (deleted in the first review, back in the
    // syllabus) and Unit VI's three topics. Nothing is deleted: the two saved topics that
    // aren't in the new syllabus are listed instead (in no particular order).
    await expect(
      page.getByText('Syllabus saved: 5 topics added, 60 matched existing topics, 1 units added.'),
    ).toBeVisible();
    const missing = page.getByRole('list', { name: 'Topics not in the new syllabus' });
    await expect(missing.getByRole('listitem')).toHaveCount(2);
    await expect(missing).toContainText('Data Definition Language');
    await expect(missing).toContainText('Deadlock handling');
  });

  await test.step('after MERGE: every saved topic kept its ID; new topics were added', async () => {
    const merged = topicIds(await reloadSubject(page, subjectId));
    for (const [path, id] of firstIds) {
      expect(merged.get(path), `topic ${path}`).toBe(id);
    }
    expect(merged.size).toBe(62 + 5);
    for (const path of [
      '1/Database Languages/DDL',
      '1/Database Architecture',
      '6/Distributed data storage',
      '6/Distributed transactions',
      '6/Distributed query processing',
    ]) {
      expect(merged.has(path), path).toBe(true);
    }
    await expect(page.getByRole('region', { name: 'Unit 6: Distributed Databases' })).toBeVisible();

    // The dropped suggestion was not saved; the first one is still there (once).
    await page.getByRole('tab', { name: 'Prerequisite graph' }).click();
    const graph = page.getByRole('group', { name: /Prerequisite graph/ });
    await expect(graph.locator('.react-flow__node')).toHaveCount(67);
    await expect(graph.locator('.react-flow__edge')).toHaveCount(1);
  });

  expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('a PDF without a text layer (scanned) fails with a clear message and a way forward', async ({
  page,
}) => {
  const pageErrors = collectPageErrors(page);
  const subjectId = await studentWithSubject(page, 'Computer Networks');
  await page.goto(`/subjects/${subjectId}`);
  await uploadSyllabus(page, 'cn-scanned.pdf', 'application/pdf', textFreePdf());
  await expect(page.getByRole('alert')).toContainText('This PDF looks scanned', {
    timeout: 30_000,
  });
  await page.getByRole('link', { name: 'subject page' }).click();
  await expect(page).toHaveURL(`/subjects/${subjectId}`);
  // Nothing was saved: the subject still has no units.
  await expect(page.getByRole('region', { name: /^Unit \d/ })).toHaveCount(0);
  expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});
