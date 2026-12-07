// The syllabus review screen against the mock API: job progress and cancel, failure,
// the draft in the tree editor, suggestions, REPLACE and MERGE saves.
// (The upload itself is covered in mocks/handlers/syllabusImport.test.ts: jsdom can't
// send multipart bodies, see docs/module-status.md.)
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { db, DEMO_STUDENT, type MockJob } from '../../mocks/db';
import { renderApp } from '../../test/renderApp';

const DBMS_ID = '00000000-0000-4000-8000-000000000201';

function loggedInDemo() {
  const user = db.findByEmail(DEMO_STUDENT.email)!;
  db.update((s) => {
    s.sessionUserId = user.id;
    user.profile.onboardingCompletedAt = '2026-12-01T10:00:00.000Z';
  });
  return user;
}

/** An extraction job of the demo student's DBMS subject, in the given state. */
function extractionJob(fields: Partial<MockJob> = {}): string {
  const user = loggedInDemo();
  const id = crypto.randomUUID();
  db.update((s) => {
    s.jobs.push({
      id,
      userId: user.id,
      documentId: null,
      subjectId: DBMS_ID,
      finalizedAt: null,
      failMessage: null,
      type: 'SYLLABUS_EXTRACTION',
      status: 'SUCCEEDED',
      progress: 100,
      errorMessage: null,
      createdAt: '2026-12-06T10:00:00.000Z',
      finishedAt: '2026-12-06T10:00:05.000Z',
      links: { resource: `/api/v1/subjects/${DBMS_ID}/syllabus/draft?jobId=${id}` },
      ...fields,
    });
  });
  return id;
}

const review = (jobId: string) => renderApp(`/subjects/${DBMS_ID}/syllabus/review/${jobId}`);
const dbmsTopics = () => db.state.topics.filter((t) => t.subjectId === DBMS_ID);

describe('syllabus review', () => {
  it(
    'shows the draft in the editor; edits, a removed suggestion and Save create the tree',
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      const app = review(extractionJob());
      expect(await screen.findByText(/Read 1 page with pattern rules/)).toBeInTheDocument();
      const unit1 = screen.getByRole('region', { name: 'Unit 1: Introduction' });
      expect(screen.getAllByRole('region', { name: /^Unit \d/ })).toHaveLength(5);
      // Nothing is stored while reviewing.
      expect(dbmsTopics()).toHaveLength(0);

      await user.click(within(unit1).getByRole('button', { name: 'Rename DDL' }));
      const name = within(unit1).getByLabelText('New name for DDL');
      await user.clear(name);
      await user.type(name, 'Data Definition Language');
      await user.click(within(unit1).getByRole('button', { name: 'Save' }));
      expect(await within(unit1).findByText('Data Definition Language')).toBeInTheDocument();

      await user.click(within(unit1).getByRole('button', { name: 'Delete Database Architecture' }));
      await user.click(within(unit1).getByRole('button', { name: 'Delete' }));
      await waitFor(() =>
        expect(within(unit1).queryByText('Database Architecture')).not.toBeInTheDocument(),
      );

      // A duplicate is refused here, before the API would.
      await user.type(within(unit1).getByLabelText('New topic in unit 1'), 'view of data');
      await user.click(within(unit1).getByRole('button', { name: 'Add topic' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'already has a top-level topic "View of Data"',
      );

      const suggestion = screen.getByRole('checkbox', { name: /Learn SQL before Advanced SQL/ });
      expect(suggestion).toBeChecked();
      await user.click(suggestion);

      expect(screen.getByText(/Saving creates these units and topics/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save syllabus' }));
      expect(
        await screen.findByText(/Syllabus saved: 62 topics added, 5 units added\./),
      ).toBeInTheDocument();

      const stored = dbmsTopics();
      expect(stored).toHaveLength(62); // the draft's 63 topics, one deleted
      expect(stored.find((t) => t.title === 'Data Definition Language')?.source).toBe(
        'EXTRACTED_EDITED',
      );
      expect(stored.find((t) => t.title === 'Keys')?.source).toBe('EXTRACTED');
      expect(db.state.prerequisites).toHaveLength(0);

      await user.click(screen.getByRole('link', { name: 'Go to the subject' }));
      await waitFor(() => expect(app.location()).toBe(`/subjects/${DBMS_ID}`));
      expect(
        await screen.findByRole('region', { name: 'Unit 2: Relational Model and SQL' }),
      ).toBeInTheDocument();
    },
  );

  it('merges into a subject that has topics, keeping and listing the ones not in the syllabus', async () => {
    const user = userEvent.setup();
    const jobId = extractionJob();
    const owner = db.findByEmail(DEMO_STUDENT.email)!;
    db.update((s) => {
      s.topics.push({
        id: crypto.randomUUID(),
        userId: owner.id,
        subjectId: DBMS_ID,
        unitId: null,
        parentTopicId: null,
        title: 'My own notes',
        normalizedTitle: 'my own notes',
        description: null,
        learningObjectives: [],
        position: 0,
        depth: 0,
        estimatedMinutes: null,
        difficulty: null,
        syllabusWeight: 1,
        source: 'MANUAL',
      });
    });
    review(jobId);
    expect(await screen.findByText(/Saving merges/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save syllabus' }));
    const list = await screen.findByRole('list', { name: 'Topics not in the new syllabus' });
    expect(within(list).getByText('My own notes')).toBeInTheDocument();
    expect(dbmsTopics()).toHaveLength(64); // 63 from the draft + the student's own
    expect(db.state.prerequisites).toHaveLength(1); // the suggestion was kept
  });

  it('shows progress while reading, and can stop it', async () => {
    const user = userEvent.setup();
    review(extractionJob({ status: 'PENDING', progress: 0, finishedAt: null }));
    // The first poll moves the mock job to RUNNING 30 %.
    const bar = await screen.findByRole('progressbar', { name: 'Reading the syllabus' });
    expect(bar).toHaveAttribute('aria-valuenow', '30');
    await user.click(screen.getByRole('button', { name: 'Stop reading' }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText(/Reading was cancelled/)).toBeInTheDocument();
  });

  it('a failed extraction shows its message and the way to build the tree by hand', async () => {
    review(
      extractionJob({
        status: 'FAILED',
        errorMessage: 'This PDF looks scanned (it has no text layer).',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('This PDF looks scanned');
    expect(screen.getByRole('link', { name: 'subject page' })).toHaveAttribute(
      'href',
      `/subjects/${DBMS_ID}`,
    );
  });

  it('a draft that was already saved is not shown again', async () => {
    review(extractionJob({ finalizedAt: '2026-12-06T11:00:00.000Z' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This draft has already been saved.',
    );
  });
});
