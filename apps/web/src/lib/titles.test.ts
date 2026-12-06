import { describe, expect, it } from 'vitest';
import shared from '../../../../packages/contracts/fixtures/normalized-titles.json';
import { normalizeTitle } from './titles';

// The same cases the API and the AI service check.
describe('normalizeTitle', () => {
  it.each(shared.cases.map((c) => [c.title, c.normalized]))('%j → %j', (title, expected) => {
    expect(normalizeTitle(title)).toBe(expected);
  });
});
