import { describe, expect, it } from 'vitest';
import { normalizeTitle } from './titles.js';

describe('normalizeTitle', () => {
  it.each([
    ['Normalization', 'normalization'],
    ['  Normal Forms (1NF, 2NF) ', 'normal forms 1nf 2nf'],
    ['ER-Model / E-R Diagrams', 'er model e r diagrams'],
    ['TCP/IP', 'tcp ip'],
    ['Ｂ＋ Trees', 'b trees'],
    ['Thème Été', 'thème été'],
    ['!!!', ''],
  ])('%j → %j', (title, expected) => {
    expect(normalizeTitle(title)).toBe(expected);
  });

  it('makes titles that differ only in case and punctuation equal', () => {
    expect(normalizeTitle('B+ Trees')).toBe(normalizeTitle('b-trees'));
  });
});
