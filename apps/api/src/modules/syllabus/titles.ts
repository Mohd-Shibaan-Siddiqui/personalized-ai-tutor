// Topic title normalization (database-schema.md § 5B: topics.normalized_title).
// Two titles that differ only in case, punctuation or spacing count as the same topic:
// "Normal Forms (1NF, 2NF)" and "normal forms 1nf 2nf" collide. Used for the
// duplicate-sibling rule now and for MERGE matching when a syllabus is re-uploaded.

/**
 * NFKC (so "ﬁ" = "fi" and full-width digits = digits), lowercase, every run of
 * non-letters/non-digits becomes one space, trimmed. Letters of any script are kept.
 */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
