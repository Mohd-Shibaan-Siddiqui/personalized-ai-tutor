// Topic title normalization, the same as the API's (apps/api/src/modules/syllabus/titles.ts)
// and the AI service's: "Normal Forms (1NF)" and "normal forms 1nf" are the same topic.
// The draft editor uses it to refuse duplicate siblings before the API would.

/** NFKC, lowercase, every run of non-letters/non-digits becomes one space, trimmed. */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
