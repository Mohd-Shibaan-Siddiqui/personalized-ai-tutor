import { describe, expect, it } from 'vitest';
import { cycleIfAdded, findPath, type Edge } from './graph.js';

/** "a>b" = a needs b. */
const edges = (...pairs: string[]): Edge[] =>
  pairs.map((pair) => {
    const [topicId, prerequisiteTopicId] = pair.split('>') as [string, string];
    return { topicId, prerequisiteTopicId };
  });

describe('findPath', () => {
  it('finds a direct and an indirect path, and nothing against the direction', () => {
    const g = edges('a>b', 'b>c');
    expect(findPath(g, 'a', 'b')).toEqual(['a', 'b']);
    expect(findPath(g, 'a', 'c')).toEqual(['a', 'b', 'c']);
    expect(findPath(g, 'c', 'a')).toBeNull();
  });

  it('returns a shortest path when there are several', () => {
    const g = edges('a>b', 'b>c', 'c>d', 'a>d');
    expect(findPath(g, 'a', 'd')).toEqual(['a', 'd']);
  });

  it('terminates on graphs that already contain a cycle', () => {
    expect(findPath(edges('a>b', 'b>a'), 'a', 'z')).toBeNull();
  });
});

describe('cycleIfAdded', () => {
  it('a topic needing itself is a cycle', () => {
    expect(cycleIfAdded([], 'a', 'a')).toEqual(['a', 'a']);
  });

  it('a two-topic cycle', () => {
    expect(cycleIfAdded(edges('b>a'), 'a', 'b')).toEqual(['a', 'b', 'a']);
  });

  it('a long cycle, written in reading order', () => {
    // b needs c needs d needs a; adding "a needs b" closes it.
    expect(cycleIfAdded(edges('b>c', 'c>d', 'd>a'), 'a', 'b')).toEqual(['a', 'b', 'c', 'd', 'a']);
  });

  it('a diamond is not a cycle', () => {
    // d needs b and c, both need a: adding "d needs a" directly is fine.
    expect(cycleIfAdded(edges('d>b', 'd>c', 'b>a', 'c>a'), 'd', 'a')).toBeNull();
  });

  it('works across subjects: IDs are all that matter', () => {
    expect(cycleIfAdded(edges('dbms-sql>maths-sets'), 'maths-sets', 'dbms-sql')).toEqual([
      'maths-sets',
      'dbms-sql',
      'maths-sets',
    ]);
  });
});
