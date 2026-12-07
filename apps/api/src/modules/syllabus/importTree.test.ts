// The draft and confirm schemas, and the tree rules checked before anything is written.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../lib/errors.js';
import {
  confirmSyllabusBody,
  syllabusDraft,
  type ConfirmTopic,
  type ConfirmTree,
} from './import.schemas.js';
import { checkTree } from './importTree.js';

// Written by the Python service's tests from a real extraction (phase-2-plan § 9:
// "draft fixture validated by Node's Zod").
const fixture: unknown = JSON.parse(
  readFileSync(
    new URL('../../../../../packages/contracts/fixtures/syllabus-draft.json', import.meta.url),
    'utf8',
  ),
);

const topic = (id: string, title: string, children: ConfirmTopic[] = []): ConfirmTopic => ({
  id,
  title,
  children,
});

function tree(overrides: Partial<ConfirmTree> = {}): ConfirmTree {
  return {
    units: [
      {
        id: 'tmp-1',
        unitNumber: 1,
        title: 'Basics',
        topics: [topic('tmp-2', 'Arrays', [topic('tmp-3', 'Indexing')]), topic('tmp-4', 'Lists')],
      },
    ],
    topicsWithoutUnit: [],
    suggestedPrerequisites: [],
    ...overrides,
  };
}

/** The BUSINESS_RULE thrown by checkTree, as { rule, ...details }. */
function ruleOf(input: ConfirmTree): Record<string, unknown> {
  try {
    checkTree(input);
  } catch (error) {
    if (error instanceof AppError && error.code === 'BUSINESS_RULE') {
      return { message: error.message, ...(error.details as Record<string, unknown>) };
    }
    throw error;
  }
  throw new Error('expected a rule violation');
}

/** A chain of `levels` nested topics. */
function nested(levels: number): ConfirmTopic {
  let node = topic(`new-${levels}`, `Level ${levels}`);
  for (let i = levels - 1; i >= 1; i--) node = topic(`new-${i}`, `Level ${i}`, [node]);
  return node;
}

describe('the stored draft', () => {
  it("accepts the Python worker's real output (shared fixture)", () => {
    const result = syllabusDraft.safeParse(fixture);
    expect(result.error?.issues).toBeUndefined();
    expect(() => checkTree(result.data!)).not.toThrow();
  });

  it('refuses unknown fields, other sources and non-temporary IDs', () => {
    const draft = structuredClone(fixture) as { units: { topics: Record<string, unknown>[] }[] };
    const first = draft.units[0]!.topics[0]!;
    for (const change of [{ extra: 1 }, { source: 'MANUAL' }, { id: 'abc' }]) {
      const copy = structuredClone(draft);
      Object.assign(copy.units[0]!.topics[0]!, change);
      expect(syllabusDraft.safeParse(copy).success, JSON.stringify(change)).toBe(false);
    }
    expect(first.source).toBe('EXTRACTED');
  });
});

describe('the confirm body', () => {
  const body = (topics: ConfirmTopic[]) => ({
    jobId: '00000000-0000-4000-8000-000000000001',
    mode: 'MERGE',
    tree: { units: [], topicsWithoutUnit: topics, suggestedPrerequisites: [] },
  });

  it('allows 4 levels (depth 0–3) and refuses a 5th with a field path', () => {
    expect(confirmSyllabusBody.safeParse(body([nested(4)])).success).toBe(true);
    const result = confirmSyllabusBody.safeParse(body([nested(5)]));
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]).toMatchObject({
      path: [
        'tree',
        'topicsWithoutUnit',
        0,
        'children',
        0,
        'children',
        0,
        'children',
        0,
        'children',
      ],
      message: 'Topics can be nested at most 3 levels deep',
    });
  });

  it('copes with absurdly deep nesting without recursing through it', () => {
    expect(confirmSyllabusBody.safeParse(body([nested(5000)])).success).toBe(false);
  });

  it('accepts "tmp-" and "new-" IDs only, and titles with letters or digits', () => {
    expect(confirmSyllabusBody.safeParse(body([topic('x-1', 'A')])).success).toBe(false);
    expect(confirmSyllabusBody.safeParse(body([topic('new-1', '!!!')])).success).toBe(false);
    expect(
      confirmSyllabusBody.safeParse(body([topic('new-1', ' Trees ')])).data?.tree
        .topicsWithoutUnit[0]?.title,
    ).toBe('Trees');
  });
});

describe('checkTree', () => {
  it('accepts a valid tree and keeps each suggested pair once, REQUIRED winning', () => {
    const checked = checkTree(
      tree({
        suggestedPrerequisites: [
          { fromTempId: 'tmp-2', toTempId: 'tmp-4', strength: 'HELPFUL' },
          { fromTempId: 'tmp-2', toTempId: 'tmp-4', strength: 'REQUIRED' },
          { fromTempId: 'tmp-2', toTempId: 'tmp-4', strength: 'HELPFUL' },
        ],
      }),
    );
    expect([...checked.topics.keys()]).toEqual(['tmp-2', 'tmp-3', 'tmp-4']);
    expect(checked.topics.get('tmp-3')).toMatchObject({ parentId: 'tmp-2', depth: 1 });
    expect(checked.suggestions).toEqual([
      { fromTempId: 'tmp-2', toTempId: 'tmp-4', strength: 'REQUIRED' },
    ]);
  });

  it('refuses an ID used twice, even across a unit and a topic', () => {
    expect(ruleOf(tree({ topicsWithoutUnit: [topic('tmp-1', 'Graphs')] }))).toMatchObject({
      rule: 'DUPLICATE_TEMP_ID',
      ids: ['tmp-1'],
    });
  });

  it('refuses a repeated unit number', () => {
    const units = [...tree().units, { id: 'new-1', unitNumber: 1, title: 'Again', topics: [] }];
    expect(ruleOf(tree({ units }))).toMatchObject({
      rule: 'DUPLICATE_UNIT_NUMBER',
      unitNumbers: [1],
    });
  });

  it('refuses duplicate siblings by normalized title; top-level across all units', () => {
    expect(ruleOf(tree({ topicsWithoutUnit: [topic('new-1', 'ARRAYS!')] }))).toMatchObject({
      rule: 'DUPLICATE_SIBLING_TITLE',
      tempIds: ['tmp-2', 'new-1'],
    });
    const twins = tree();
    twins.units[0]!.topics[0]!.children.push(topic('new-2', 'indexing'));
    expect(ruleOf(twins).rule).toBe('DUPLICATE_SIBLING_TITLE');
    // The same title under different parents is fine.
    const cousins = tree();
    cousins.units[0]!.topics[1]!.children.push(topic('new-3', 'Indexing'));
    expect(() => checkTree(cousins)).not.toThrow();
  });

  it('refuses suggestions naming unknown topics, or a unit', () => {
    for (const fromTempId of ['tmp-99', 'tmp-1']) {
      expect(
        ruleOf(
          tree({
            suggestedPrerequisites: [{ fromTempId, toTempId: 'tmp-4', strength: 'REQUIRED' }],
          }),
        ),
      ).toMatchObject({ rule: 'UNKNOWN_TEMP_ID', ids: [fromTempId] });
    }
  });

  it('refuses a suggestion between a topic and its own subtopic, either way', () => {
    for (const [fromTempId, toTempId] of [
      ['tmp-2', 'tmp-3'],
      ['tmp-3', 'tmp-2'],
    ] as const) {
      expect(
        ruleOf(tree({ suggestedPrerequisites: [{ fromTempId, toTempId, strength: 'HELPFUL' }] })),
      ).toMatchObject({ rule: 'PREREQUISITE_ANCESTOR', fromTempId, toTempId });
    }
  });

  it('refuses more than 500 topics', () => {
    const many = Array.from({ length: 501 }, (_, i) => topic(`new-${i}`, `Topic ${i}`));
    expect(ruleOf(tree({ units: [], topicsWithoutUnit: many }))).toMatchObject({
      rule: 'TOO_MANY_TOPICS',
      maxTopics: 500,
    });
  });
});
