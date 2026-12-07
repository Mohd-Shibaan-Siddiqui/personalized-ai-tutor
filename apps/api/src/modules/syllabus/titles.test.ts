import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeTitle } from './titles.js';

// Shared with the Python service's tests: both implementations must give these results.
const shared = JSON.parse(
  readFileSync(
    new URL('../../../../../packages/contracts/fixtures/normalized-titles.json', import.meta.url),
    'utf8',
  ),
) as { cases: { title: string; normalized: string }[] };

describe('normalizeTitle', () => {
  it.each(shared.cases.map((c) => [c.title, c.normalized]))('%j → %j', (title, expected) => {
    expect(normalizeTitle(title)).toBe(expected);
  });

  it('makes titles that differ only in case and punctuation equal', () => {
    expect(normalizeTitle('B+ Trees')).toBe(normalizeTitle('b-trees'));
  });
});
