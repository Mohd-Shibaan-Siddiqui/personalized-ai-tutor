import { describe, expect, it } from 'vitest';
import { COLUMN_WIDTH, layerOf, layout, ROW_HEIGHT } from './graphLayout';

const e = (from: string, to: string) => ({ from, to });

describe('layered graph layout', () => {
  it('puts a topic one column right of its DEEPEST prerequisite (longest path)', () => {
    // sets → relations → normalization, and keys → normalization directly.
    const layers = layerOf(
      ['normalization', 'keys', 'relations', 'sets'],
      [e('sets', 'relations'), e('relations', 'normalization'), e('keys', 'normalization')],
    );
    expect(Object.fromEntries(layers)).toEqual({
      sets: 0,
      keys: 0,
      relations: 1,
      normalization: 2, // not 1, although "keys" is only one step back
    });
  });

  it('stacks a column in the given order and spaces columns evenly', () => {
    const positions = layout(['a', 'b', 'c'], [e('a', 'c')]);
    expect(positions.get('a')).toEqual({ x: 0, y: 0 });
    expect(positions.get('b')).toEqual({ x: 0, y: ROW_HEIGHT });
    expect(positions.get('c')).toEqual({ x: COLUMN_WIDTH, y: 0 });
  });

  it('ignores edges to unknown nodes and still finishes on a cycle', () => {
    expect(layerOf(['a'], [e('ghost', 'a')]).get('a')).toBe(0);
    const cyclic = layerOf(['a', 'b'], [e('a', 'b'), e('b', 'a')]);
    expect([...cyclic.keys()].sort()).toEqual(['a', 'b']);
  });
});
