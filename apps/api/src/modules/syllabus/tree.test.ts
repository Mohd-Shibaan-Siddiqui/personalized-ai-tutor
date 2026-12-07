import { describe, expect, it } from 'vitest';
import { Prisma, type SyllabusUnit, type Topic } from '../../generated/prisma/client.js';
import { buildSyllabus, descendantIds, subtreeHeight } from './tree.js';

let n = 0;
function topic(id: string, fields: Partial<Topic> = {}): Topic {
  n += 1;
  return {
    id,
    userId: 'u',
    subjectId: 's',
    unitId: null,
    parentTopicId: null,
    title: id.toUpperCase(),
    normalizedTitle: id,
    description: null,
    learningObjectives: [],
    position: 0,
    depth: 0,
    estimatedMinutes: null,
    difficulty: null,
    syllabusWeight: new Prisma.Decimal(1),
    source: 'MANUAL',
    createdAt: new Date(2026, 0, 1, 0, 0, n),
    updatedAt: new Date(2026, 0, 1),
    ...fields,
  };
}

function unit(id: string, unitNumber: number): SyllabusUnit {
  return {
    id,
    userId: 'u',
    subjectId: 's',
    unitNumber,
    title: `Unit ${unitNumber}`,
    description: null,
    sourceDocumentId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// norm ── 1nf
//      └─ nf3 ── bcnf        (sql has no children)
const topics = [
  topic('norm', { unitId: 'u2', position: 0 }),
  topic('nf3', { unitId: 'u2', parentTopicId: 'norm', depth: 1, position: 1 }),
  topic('1nf', { unitId: 'u2', parentTopicId: 'norm', depth: 1, position: 0 }),
  topic('bcnf', { unitId: 'u2', parentTopicId: 'nf3', depth: 2 }),
  topic('sql', { position: 0 }),
];

describe('tree helpers', () => {
  it('descendantIds finds the whole subtree, excluding the topic itself', () => {
    expect(descendantIds(topics, 'norm')).toEqual(new Set(['nf3', '1nf', 'bcnf']));
    expect(descendantIds(topics, 'sql')).toEqual(new Set());
  });

  it('subtreeHeight counts levels below a topic', () => {
    expect(subtreeHeight(topics, 'norm')).toBe(2);
    expect(subtreeHeight(topics, 'nf3')).toBe(1);
    expect(subtreeHeight(topics, 'sql')).toBe(0);
  });

  it('buildSyllabus nests topics under units in order, with unit-less topics apart', () => {
    const tree = buildSyllabus('s', [unit('u2', 2), unit('u1', 1)], topics);
    expect(tree.units.map((u) => [u.unitNumber, u.topics.map((t) => t.id)])).toEqual([
      [1, []],
      [2, ['norm']],
    ]);
    const norm = tree.units[1]!.topics[0]!;
    expect(norm.children.map((t) => t.id)).toEqual(['1nf', 'nf3']);
    expect(norm.children[1]!.children.map((t) => t.id)).toEqual(['bcnf']);
    expect(norm.syllabusWeight).toBe(1);
    expect(norm).not.toHaveProperty('parentTopicId');
    expect(tree.topicsWithoutUnit.map((t) => t.id)).toEqual(['sql']);
  });
});
