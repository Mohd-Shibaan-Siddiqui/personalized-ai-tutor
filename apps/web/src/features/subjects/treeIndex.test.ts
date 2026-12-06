import type { Syllabus, TopicNode } from '@ai-tutor/contracts';
import { describe, expect, it } from 'vitest';
import { countDescendants, indexTree, placedAfter, subtreeHeight, swapped } from './treeIndex';

const node = (id: string, depth = 0, children: TopicNode[] = []): TopicNode => ({
  id,
  title: id,
  description: null,
  learningObjectives: [],
  position: 0,
  depth,
  estimatedMinutes: null,
  difficulty: null,
  syllabusWeight: 1,
  source: 'MANUAL',
  children,
});

const tree: Syllabus = {
  subjectId: 's',
  units: [
    {
      id: 'u1',
      unitNumber: 1,
      title: 'Unit I',
      description: null,
      topics: [node('a', 0, [node('a1', 1, [node('a1x', 2)]), node('a2', 1)]), node('b')],
    },
  ],
  topicsWithoutUnit: [node('c')],
};

describe('tree index', () => {
  it('records parent, sibling group and unit for every topic', () => {
    const index = indexTree(tree);
    expect(index.get('a1x')).toMatchObject({ parentId: 'a1', unitId: 'u1' });
    expect(index.get('a2')!.siblings.map((s) => s.id)).toEqual(['a1', 'a2']);
    expect(index.get('c')).toMatchObject({ parentId: null, unitId: null });
    expect([...index.keys()]).toEqual(['a', 'a1', 'a1x', 'a2', 'b', 'c']); // syllabus order
  });

  it('measures subtrees', () => {
    const a = indexTree(tree).get('a')!.node;
    expect(subtreeHeight(a)).toBe(2);
    expect(countDescendants(a)).toBe(3);
  });

  it('reorders sibling IDs', () => {
    const group = tree.units[0]!.topics;
    expect(swapped(group, 1, -1)).toEqual(['b', 'a']);
    expect(placedAfter(['x', 'p', 'y'], 't', 'p')).toEqual(['x', 'p', 't', 'y']);
  });
});
