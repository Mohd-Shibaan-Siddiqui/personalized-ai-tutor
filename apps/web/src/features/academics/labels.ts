// Display names for API enum values and ratings.
import type { ExamType, PrereqSource, PrereqStrength, TopicSource } from '@ai-tutor/contracts';

/** subjects.self_rated_familiarity 0–4: only a weak starting point for mastery. */
export const FAMILIARITY = [
  { value: 0, label: 'New to me' },
  { value: 1, label: 'Heard of it' },
  { value: 2, label: 'Studied a little' },
  { value: 3, label: 'Fairly comfortable' },
  { value: 4, label: 'Confident' },
] as const;

export const EXAM_TYPES: { value: ExamType; label: string }[] = [
  { value: 'END_SEMESTER', label: 'End-semester exam' },
  { value: 'MID_SEMESTER', label: 'Mid-semester exam' },
  { value: 'CLASS_TEST', label: 'Class test' },
  { value: 'QUIZ', label: 'Quiz' },
  { value: 'PRACTICAL', label: 'Practical' },
  { value: 'OTHER', label: 'Other' },
];

export const examTypeLabel = (type: ExamType) =>
  EXAM_TYPES.find((t) => t.value === type)?.label ?? type;

export const STRENGTH_LABEL: Record<PrereqStrength, string> = {
  REQUIRED: 'Required',
  HELPFUL: 'Helpful',
};

export const PREREQ_SOURCE_LABEL: Record<PrereqSource, string> = {
  USER: 'Added by you',
  AI_CONFIRMED: 'Suggested, confirmed',
  AI_SUGGESTED: 'Suggested by the AI, not confirmed',
};

export const TOPIC_SOURCE_LABEL: Record<TopicSource, string> = {
  MANUAL: 'Added by you',
  EXTRACTED: 'From your syllabus',
  EXTRACTED_EDITED: 'From your syllabus, edited',
};
