// Editing a draft locally: the same rules the API applies to a saved tree.
import type { Syllabus, SyllabusDraft } from '@ai-tutor/contracts';
import { describe, expect, it } from 'vitest';
import fixture from '../../../../../packages/contracts/fixtures/syllabus-draft.json';
import { ApiError } from '../../lib/errors';
import { draftEdits, fromDraft, toConfirmTree, validSuggestions } from './draftTree';
import { indexTree } from './treeIndex';

const topic = (id: string, title: string, children: SyllabusDraft['topicsWithoutUnit'] = []) => ({
  id,
  title,
  position: 0,
  learningObjectives: [],
  estimatedMinutes: null,
  difficulty: null,
  syllabusWeight: 1,
  source: 'EXTRACTED' as const,
  children,
});

const DRAFT: SyllabusDraft = {
  jobId: '00000000-0000-4000-8000-000000000001',
  subjectId: '00000000-0000-4000-8000-000000000002',
  documentId: null,
  units: [
    {
      id: 'tmp-1',
      unitNumber: 1,
      title: 'Basics',
      topics: [topic('tmp-2', 'Arrays', [topic('tmp-3', 'Indexing')]), topic('tmp-4', 'Lists')],
    },
  ],
  topicsWithoutUnit: [],
  suggestedPrerequisites: [{ fromTempId: 'tmp-2', toTempId: 'tmp-4', strength: 'REQUIRED' }],
  warnings: [],
  extraction: { method: 'RULES', model: null, promptVersion: null, pageCount: 1 },
};

const titles = (tree: Syllabus) =>
  [...indexTree(tree).values()].map((p) => `${'  '.repeat(p.node.depth)}${p.node.title}`);

function refused(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  throw new Error('expected the edit to be refused');
}

describe('draft editing', () => {
  it('reads the Python fixture into the editor shape, with depths and positions', () => {
    const tree = fromDraft({
      ...(fixture as Omit<SyllabusDraft, 'jobId' | 'subjectId' | 'documentId'>),
      jobId: DRAFT.jobId,
      subjectId: DRAFT.subjectId,
      documentId: null,
    });
    expect(tree.units).toHaveLength(5);
    const keys = indexTree(tree).get('tmp-17')!;
    expect(keys.node).toMatchObject({
      title: 'Super key',
      depth: 1,
      position: 0,
      source: 'EXTRACTED',
    });
  });

  it('adds topics with "new-" IDs and refuses duplicate siblings and a 5th level', () => {
    let tree = fromDraft(DRAFT);
    tree = draftEdits.createTopic(tree, { title: 'Stacks', unitId: 'tmp-1' });
    tree = draftEdits.createTopic(tree, { title: 'Queues', parentTopicId: 'tmp-3' });
    expect(indexTree(tree).get('new-1')!.node).toMatchObject({
      title: 'Stacks',
      source: 'MANUAL',
      depth: 0,
    });
    expect(indexTree(tree).get('new-2')!.node.depth).toBe(2);
    // Top-level titles are unique across the whole subject, whatever the unit.
    expect(refused(() => draftEdits.createTopic(tree, { title: 'ARRAYS', unitId: null }))).toMatch(
      /already has a top-level topic "Arrays"/,
    );
    expect(
      refused(() => draftEdits.createTopic(tree, { title: 'indexing!', parentTopicId: 'tmp-2' })),
    ).toMatch(/already has a subtopic/);
    tree = draftEdits.createTopic(tree, { title: 'Deeper', parentTopicId: 'new-2' });
    expect(
      refused(() => draftEdits.createTopic(tree, { title: 'Too deep', parentTopicId: 'new-3' })),
    ).toMatch(/at most 3 levels/);
  });

  it('indents and outdents with the subtree, never under its own subtopic', () => {
    let tree = fromDraft(DRAFT);
    // Indent "Lists" under "Arrays" (the topic above it).
    tree = draftEdits.updateTopic(tree, { id: 'tmp-4', body: { parentTopicId: 'tmp-2' } });
    expect(titles(tree)).toEqual(['Arrays', '  Indexing', '  Lists']);
    expect(
      refused(() =>
        draftEdits.updateTopic(tree, { id: 'tmp-2', body: { parentTopicId: 'tmp-3' } }),
      ),
    ).toMatch(/under itself or its own subtopic/);
    // Outdent "Indexing" to the top level: it stays in the unit.
    tree = draftEdits.updateTopic(tree, { id: 'tmp-3', body: { parentTopicId: null } });
    tree = draftEdits.reorder(tree, ['tmp-2', 'tmp-3']);
    expect(titles(tree)).toEqual(['Arrays', '  Lists', 'Indexing']);
    expect(tree.units[0]!.topics.map((t) => t.id)).toEqual(['tmp-2', 'tmp-3']);
    // Moves are not edits; renames are.
    expect(indexTree(tree).get('tmp-3')!.node.source).toBe('EXTRACTED');
    tree = draftEdits.updateTopic(tree, { id: 'tmp-3', body: { title: 'Array indexing' } });
    expect(indexTree(tree).get('tmp-3')!.node.source).toBe('EXTRACTED_EDITED');
  });

  it('refuses a move that would push the subtree below 3 levels', () => {
    let tree = fromDraft(DRAFT);
    tree = draftEdits.createTopic(tree, { title: 'Deep', parentTopicId: 'tmp-3' }); // depth 2
    tree = draftEdits.createTopic(tree, { title: 'Deepest', parentTopicId: 'new-1' }); // depth 3
    // "Arrays" has 3 levels below it; under "Lists" they would reach depth 4.
    expect(
      refused(() =>
        draftEdits.updateTopic(tree, { id: 'tmp-2', body: { parentTopicId: 'tmp-4' } }),
      ),
    ).toMatch(/at most 3 levels/);
  });

  it('reorder takes exactly one sibling group', () => {
    const tree = fromDraft(DRAFT);
    expect(
      draftEdits.reorder(tree, ['tmp-4', 'tmp-2']).units[0]!.topics.map((t) => t.title),
    ).toEqual(['Lists', 'Arrays']);
    expect(refused(() => draftEdits.reorder(tree, ['tmp-4']))).toMatch(
      /every topic of one sibling group/,
    );
  });

  it('deleting a unit keeps its topics, without a unit; units keep number order', () => {
    let tree = fromDraft(DRAFT);
    tree = draftEdits.createUnit(tree, { title: 'Later', unitNumber: 3 });
    tree = draftEdits.createUnit(tree, { title: 'Middle' });
    expect(tree.units.map((u) => [u.unitNumber, u.title])).toEqual([
      [1, 'Basics'],
      [3, 'Later'],
      [4, 'Middle'],
    ]);
    expect(
      refused(() => draftEdits.updateUnit(tree, { id: 'new-2', body: { unitNumber: 1 } })),
    ).toMatch(/already has a unit/);
    tree = draftEdits.deleteUnit(tree, 'tmp-1');
    expect(tree.topicsWithoutUnit.map((t) => t.title)).toEqual(['Arrays', 'Lists']);
  });

  it('drops suggestions whose topics were deleted or are now inside each other', () => {
    const tree = fromDraft(DRAFT);
    expect(validSuggestions(tree, DRAFT.suggestedPrerequisites)).toHaveLength(1);
    const deleted = draftEdits.deleteTopic(tree, 'tmp-4');
    expect(validSuggestions(deleted, DRAFT.suggestedPrerequisites)).toEqual([]);
    const nested = draftEdits.updateTopic(tree, { id: 'tmp-4', body: { parentTopicId: 'tmp-2' } });
    expect(validSuggestions(nested, DRAFT.suggestedPrerequisites)).toEqual([]);
  });

  it('builds the confirm body: the whole tree, no positions or sources', () => {
    let tree = fromDraft(DRAFT);
    tree = draftEdits.updateTopic(tree, {
      id: 'tmp-2',
      body: { estimatedMinutes: 30, learningObjectives: ['Index an array'] },
    });
    const body = toConfirmTree(tree, DRAFT.suggestedPrerequisites);
    expect(body.units[0]!.topics[0]).toEqual({
      id: 'tmp-2',
      title: 'Arrays',
      description: null,
      learningObjectives: ['Index an array'],
      estimatedMinutes: 30,
      difficulty: null,
      syllabusWeight: 1,
      children: [
        {
          id: 'tmp-3',
          title: 'Indexing',
          description: null,
          learningObjectives: [],
          estimatedMinutes: null,
          difficulty: null,
          syllabusWeight: 1,
          children: [],
        },
      ],
    });
    expect(body.suggestedPrerequisites).toEqual(DRAFT.suggestedPrerequisites);
  });
});
