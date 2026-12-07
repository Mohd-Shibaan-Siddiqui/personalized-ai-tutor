// The subject page against the mock API: tree editor, details, prerequisites, graph, exams.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { db, DEMO_STUDENT } from '../../mocks/db';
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

/** Topic titles of one sibling group, in stored order (what the server would return). */
function storedOrder(parentTitle: string | null, unitTitle?: string): string[] {
  const parent = parentTitle ? db.state.topics.find((t) => t.title === parentTitle) : null;
  const unit = unitTitle ? db.state.units.find((u) => u.title === unitTitle) : null;
  return db.state.topics
    .filter(
      (t) =>
        t.subjectId === DBMS_ID &&
        t.parentTopicId === (parent?.id ?? null) &&
        (parent ? true : t.unitId === (unit?.id ?? null)),
    )
    .sort((a, b) => a.position - b.position)
    .map((t) => t.title);
}

async function openDbms(user: ReturnType<typeof userEvent.setup>) {
  loggedInDemo();
  const app = renderApp('/');
  await user.click(await screen.findByRole('link', { name: /Database Management Systems/ }));
  await screen.findByRole('heading', { name: /Database Management Systems/, level: 1 });
  return app;
}

async function addUnitWithTopics(user: ReturnType<typeof userEvent.setup>, topics: string[]) {
  await user.type(await screen.findByLabelText('New unit title'), 'Relational Model');
  await user.click(screen.getByRole('button', { name: 'Add unit' }));
  const unit = await screen.findByRole('region', { name: 'Unit 1: Relational Model' });
  for (const title of topics) {
    await user.type(within(unit).getByLabelText('New topic in unit 1'), title);
    await user.click(within(unit).getByRole('button', { name: 'Add topic' }));
    await within(unit).findByText(title);
  }
  return unit;
}

describe('subject page', () => {
  it('the dashboard lists the subjects and links to their pages', async () => {
    const user = userEvent.setup();
    const app = await openDbms(user);
    expect(app.location()).toBe(`/subjects/${DBMS_ID}`);
    expect(screen.getByRole('tab', { name: 'Topics' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/No topics yet/)).toBeInTheDocument();
  });

  it(
    'builds a tree: units, topics, move, indent, outdent, rename, delete',
    { timeout: 20_000 },
    async () => {
      const user = userEvent.setup();
      await openDbms(user);
      const unit = await addUnitWithTopics(user, ['Relations', 'Keys', 'Normalization']);
      expect(storedOrder(null, 'Relational Model')).toEqual(['Relations', 'Keys', 'Normalization']);

      // Move up: Keys swaps with Relations.
      await user.click(within(unit).getByRole('button', { name: 'Move Keys up' }));
      await waitFor(() =>
        expect(storedOrder(null, 'Relational Model')).toEqual([
          'Keys',
          'Relations',
          'Normalization',
        ]),
      );
      expect(within(unit).getByRole('button', { name: 'Move Keys up' })).toBeDisabled();

      // Indent: Normalization becomes a subtopic of the topic above it (Relations).
      await user.click(
        within(unit).getByRole('button', {
          name: 'Make Normalization a subtopic of the topic above',
        }),
      );
      expect(
        await within(unit).findByRole('list', { name: 'Subtopics of Relations' }),
      ).toHaveTextContent('Normalization');
      expect(storedOrder('Relations')).toEqual(['Normalization']);

      // Subtopic of a subtopic, then outdent: Normalization returns right after Relations,
      // taking 3NF with it.
      await user.click(
        within(unit).getByRole('button', { name: 'Add a subtopic to Normalization' }),
      );
      await user.type(within(unit).getByLabelText('Subtopic of Normalization'), '3NF');
      await user.click(within(unit).getByRole('button', { name: 'Add' }));
      await within(unit).findByText('3NF');
      // A topic after Relations, so "right after its old parent" differs from "at the end".
      await user.type(within(unit).getByLabelText('New topic in unit 1'), 'SQL');
      await user.click(within(unit).getByRole('button', { name: 'Add topic' }));
      await within(unit).findByText('SQL');
      await user.click(
        within(unit).getByRole('button', { name: 'Move Normalization out one level' }),
      );
      await waitFor(() =>
        expect(storedOrder(null, 'Relational Model')).toEqual([
          'Keys',
          'Relations',
          'Normalization',
          'SQL',
        ]),
      );
      expect(storedOrder('Normalization')).toEqual(['3NF']);
      expect(db.state.topics.find((t) => t.title === '3NF')).toMatchObject({ depth: 1 });

      // Rename to a sibling's name: the server refuses, and the reason is shown.
      await user.click(within(unit).getByRole('button', { name: 'Rename Relations' }));
      const input = within(unit).getByLabelText('New name for Relations');
      await user.clear(input);
      await user.type(input, 'keys{Enter}');
      expect(await screen.findByRole('alert')).toHaveTextContent(/already/i);
      await user.clear(input);
      await user.type(input, 'Relational algebra{Enter}');
      await within(unit).findByText('Relational algebra');

      // Delete asks first, and says how many subtopics go with it.
      await user.click(within(unit).getByRole('button', { name: 'Delete Normalization' }));
      expect(
        within(unit).getByRole('group', { name: 'Delete Normalization and its 1 subtopics?' }),
      ).toBeInTheDocument();
      await user.click(within(unit).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(within(unit).queryByText('3NF')).not.toBeInTheDocument());
      expect(storedOrder(null, 'Relational Model')).toEqual(['Keys', 'Relational algebra', 'SQL']);
    },
  );

  it(
    'edits details and prerequisites; a loop is refused with the path; the graph finds topics in the tree',
    { timeout: 20_000 },
    async () => {
      const user = userEvent.setup();
      await openDbms(user);
      const unit = await addUnitWithTopics(user, ['Keys', 'Normalization']);

      await user.click(within(unit).getByRole('button', { name: 'Details of Normalization' }));
      const details = within(unit).getByRole('form', { name: 'Details of Normalization' });
      await user.type(
        within(details).getByLabelText('Learning objectives'),
        'Explain 3NF{Enter}Decompose to BCNF',
      );
      await user.type(within(details).getByLabelText('Study time (minutes)'), '45');
      await user.selectOptions(within(details).getByLabelText('Difficulty'), '3');
      await user.click(within(details).getByRole('button', { name: 'Save details' }));
      await waitFor(() =>
        expect(db.state.topics.find((t) => t.title === 'Normalization')).toMatchObject({
          learningObjectives: ['Explain 3NF', 'Decompose to BCNF'],
          estimatedMinutes: 45,
          difficulty: 3,
        }),
      );

      // Normalization needs Keys.
      await user.click(within(unit).getByRole('button', { name: 'Details of Normalization' }));
      const adder = await within(unit).findByRole('form', {
        name: 'Add a prerequisite to Normalization',
      });
      await user.selectOptions(within(adder).getByLabelText('Topic to learn first'), 'Keys');
      await user.click(within(adder).getByRole('button', { name: 'Add prerequisite' }));
      expect(
        await within(unit).findByRole('list', { name: 'Prerequisites of Normalization' }),
      ).toHaveTextContent('Keys');
      await user.click(within(unit).getByRole('button', { name: 'Close' }));

      // Keys needs Normalization would be a loop: refused, with the loop spelled out.
      await user.click(within(unit).getByRole('button', { name: 'Details of Keys' }));
      const keysAdder = await within(unit).findByRole('form', {
        name: 'Add a prerequisite to Keys',
      });
      await user.selectOptions(
        within(keysAdder).getByLabelText('Topic to learn first'),
        'Normalization',
      );
      await user.click(within(keysAdder).getByRole('button', { name: 'Add prerequisite' }));
      expect(await within(unit).findByRole('alert')).toHaveTextContent(
        /Keys → Normalization → Keys|Normalization → Keys → Normalization/,
      );
      expect(db.state.prerequisites).toHaveLength(1);

      // Graph tab: the text list shows the link; "Show in tree" highlights the topic.
      await user.click(screen.getByRole('tab', { name: 'Prerequisite graph' }));
      expect(await screen.findByText(/needs:/)).toHaveTextContent(
        'Normalization needs: Keys (required)',
      );
      expect(screen.getByRole('group', { name: /Prerequisite graph/ })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show Normalization in the tree' }));
      expect(screen.getByRole('tab', { name: 'Topics' })).toHaveAttribute('aria-selected', 'true');
      const row = (await screen.findByText('Normalization')).closest('[data-highlighted]');
      expect(row).not.toBeNull();
      expect(row).toHaveFocus();
    },
  );

  it('exams can be limited to units of the syllabus', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    await openDbms(user);
    await addUnitWithTopics(user, ['Keys']);
    await user.click(screen.getByRole('tab', { name: 'Exams' }));
    const form = await screen.findByRole('form', { name: 'Add an exam' });
    await user.type(within(form).getByLabelText('Exam title'), 'Mid-sem');
    await user.selectOptions(within(form).getByLabelText('Type'), 'Mid-semester exam');
    await user.type(within(form).getByLabelText('Date'), '2026-10-05');
    await user.click(within(form).getByLabelText('Unit 1: Relational Model'));
    await user.click(within(form).getByRole('button', { name: 'Add exam' }));
    expect(await screen.findByText(/Mid-semester exam · .* · Units 1/)).toBeInTheDocument();
  });
});
