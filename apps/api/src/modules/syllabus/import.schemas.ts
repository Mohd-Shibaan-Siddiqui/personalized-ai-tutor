// Syllabus import: extract → draft → confirm (api-documentation § 7.3, phase-2-plan § 6).
//
// The draft is written by the Python worker into processing_jobs.result. Node treats it
// as input from another service, not as truth: GET …/draft parses it with `syllabusDraft`
// (Pydantic's SyllabusDraft is the source of truth; the shared fixture
// packages/contracts/fixtures/syllabus-draft.json keeps the two in step).
//
// Topic trees are at most 4 levels (depth 0–3). Both trees here are built level by level
// with that limit in the schema itself, so a too-deep tree fails validation with a field
// path, and a deeply nested body can't make the validator recurse without bound.
import { z } from 'zod';
import { optionalText } from '../../lib/schemaHelpers.js';
import { MAX_TOPIC_DEPTH, syllabusResponse } from './syllabus.schemas.js';
import { normalizeTitle } from './titles.js';

/** Largest tree a draft or a confirm may hold (the Python worker's limit too). */
export const MAX_IMPORT_TOPICS = 500;
const MAX_UNITS = 50;

const TOO_DEEP = `Topics can be nested at most ${MAX_TOPIC_DEPTH} levels deep`;
/** The children of a topic on the deepest level: must be empty. */
const noChildren = z.array(z.unknown()).max(0, TOO_DEEP);

/**
 * Builds the topic schema level by level, deepest first: the deepest level may have no
 * children. Each level is a named OpenAPI component (`name`, `nameDepth1`, …), so the
 * contract describes each once instead of repeating the nesting inline.
 */
function levels<T>(name: string, build: (children: z.ZodType<T[]>) => z.ZodObject): z.ZodType<T> {
  let children = noChildren as unknown as z.ZodType<T[]>;
  let schema!: z.ZodType<T>;
  for (let depth = MAX_TOPIC_DEPTH; depth >= 0; depth--) {
    const id = depth === 0 ? name : `${name}Depth${depth}`;
    schema = build(children).meta({ id }) as unknown as z.ZodType<T>;
    children = z.array(schema);
  }
  return schema;
}

// ── The draft (the job's result) ─────────────────────────────────────────────

const draftId = z
  .string()
  .regex(/^tmp-\d{1,6}$/)
  .meta({ description: 'Temporary ID, unique across the units and topics of one draft' });

export type DraftTopic = {
  id: string;
  title: string;
  position: number;
  learningObjectives: string[];
  estimatedMinutes: number | null;
  difficulty: number | null;
  syllabusWeight: number;
  source: 'EXTRACTED';
  children: DraftTopic[];
};

const draftTopic = levels<DraftTopic>('DraftTopic', (children) =>
  z.strictObject({
    id: draftId,
    title: z.string().min(1).max(200),
    position: z.number().int().min(0),
    learningObjectives: z.array(z.string().max(300)).max(20),
    estimatedMinutes: z.number().int().min(1).max(1000).nullable(),
    difficulty: z.number().int().min(1).max(5).nullable(),
    syllabusWeight: z.number().positive().max(9.999),
    source: z.literal('EXTRACTED'),
    children,
  }),
);

export const draftWarningCode = z
  .enum([
    'NO_UNITS_FOUND',
    'EMPTY_UNIT',
    'DUPLICATE_MERGED',
    'DEPTH_FLATTENED',
    'LONG_TITLE',
    'SINGLE_WORD_TOPIC',
    'NOT_IN_SOURCE',
    'UNIT_TEXT_TRUNCATED',
    'UNIT_EXTRACTED_BY_RULES',
    'UNIT_RENUMBERED',
    'TOO_MANY_TOPICS',
    'PREREQUISITES_DROPPED',
    'PREREQUISITES_UNAVAILABLE',
  ])
  .meta({ id: 'DraftWarningCode' });

const prereqStrength = z.enum(['REQUIRED', 'HELPFUL']);

/** "fromTempId must be learned before toTempId", with the given kind of IDs. */
const suggestedPrerequisite = (id: z.ZodString) =>
  z.strictObject({
    fromTempId: id.meta({ description: 'Learned first (the prerequisite)' }),
    toTempId: id.meta({ description: 'The topic that needs it' }),
    strength: prereqStrength,
  });

/** The stored draft, exactly as the worker writes it. */
export const syllabusDraft = z.strictObject({
  units: z
    .array(
      z.strictObject({
        id: draftId,
        unitNumber: z.number().int().min(1).max(MAX_UNITS),
        title: z.string().min(1).max(200),
        topics: z.array(draftTopic),
      }),
    )
    .max(MAX_UNITS),
  topicsWithoutUnit: z.array(draftTopic),
  suggestedPrerequisites: z.array(suggestedPrerequisite(draftId)),
  warnings: z.array(
    z
      .strictObject({
        code: draftWarningCode,
        message: z.string().meta({ description: 'Safe to show to the student' }),
        tempId: draftId.nullable(),
      })
      .meta({ id: 'DraftWarning' }),
  ),
  extraction: z.strictObject({
    method: z.enum(['RULES', 'LLM']),
    model: z.string().nullable(),
    promptVersion: z.string().nullable(),
    pageCount: z.number().int().min(0),
  }),
});
export type SyllabusDraft = z.infer<typeof syllabusDraft>;

export const syllabusDraftResponse = syllabusDraft
  .extend({ jobId: z.uuid(), subjectId: z.uuid(), documentId: z.uuid().nullable() })
  .meta({ id: 'SyllabusDraft' });
export type SyllabusDraftResponse = z.infer<typeof syllabusDraftResponse>;

export const draftQuery = z
  .strictObject({ jobId: z.uuid().meta({ description: 'The SYLLABUS_EXTRACTION job' }) })
  .meta({ id: 'SyllabusDraftQuery' });

// ── Extract ──────────────────────────────────────────────────────────────────

export const extractSyllabusBody = z
  .strictObject({
    documentId: z.uuid().meta({ description: 'An uploaded SYLLABUS document of this subject' }),
  })
  .meta({ id: 'ExtractSyllabusRequest' });
export type ExtractSyllabusBody = z.infer<typeof extractSyllabusBody>;

// ── Confirm (the reviewed tree from the browser) ─────────────────────────────

const treeId = z
  .string()
  .regex(/^(tmp|new)-\d{1,6}$/, 'Use the draft\'s "tmp-…" IDs, or "new-…" for added items')
  .meta({
    description:
      'The draft\'s temporary ID ("tmp-N"), or "new-N" for a unit or topic added during review',
  });

export type ConfirmTopic = {
  id: string;
  title: string;
  description?: string | null;
  learningObjectives?: string[];
  estimatedMinutes?: number | null;
  difficulty?: number | null;
  syllabusWeight?: number;
  children: ConfirmTopic[];
};

const confirmTopic = levels<ConfirmTopic>('ConfirmTopic', (children) =>
  z.strictObject({
    id: treeId,
    title: z
      .string()
      .trim()
      .min(1, 'Title is required')
      .max(200)
      .refine((title) => normalizeTitle(title) !== '', 'The title needs letters or numbers'),
    description: optionalText(2000),
    learningObjectives: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
    estimatedMinutes: z.number().int().min(1).max(1000).nullable().optional(),
    difficulty: z.number().int().min(1).max(5).nullable().optional(),
    syllabusWeight: z.number().positive().max(9.999).multipleOf(0.001).optional(),
    children,
  }),
);

export const confirmSyllabusBody = z
  .strictObject({
    jobId: z.uuid(),
    mode: z.enum(['REPLACE', 'MERGE']).meta({
      description:
        'REPLACE: only for a subject without units and topics. MERGE: units match by number, ' +
        'topics by normalized title under the same parent; existing topics are never deleted.',
    }),
    tree: z.strictObject({
      units: z
        .array(
          z.strictObject({
            id: treeId,
            unitNumber: z.number().int().min(1).max(MAX_UNITS),
            title: z.string().trim().min(1, 'Title is required').max(200),
            topics: z.array(confirmTopic),
          }),
        )
        .max(MAX_UNITS),
      topicsWithoutUnit: z.array(confirmTopic),
      suggestedPrerequisites: z
        .array(suggestedPrerequisite(treeId))
        .max(2000)
        .meta({ description: 'The suggestions the student kept; stored as AI_SUGGESTED' }),
    }),
  })
  .meta({ id: 'ConfirmSyllabusRequest' });
export type ConfirmSyllabusBody = z.infer<typeof confirmSyllabusBody>;
export type ConfirmTree = ConfirmSyllabusBody['tree'];

export const confirmSyllabusResponse = z
  .strictObject({
    syllabus: syllabusResponse,
    notInNewSyllabus: z.array(z.strictObject({ id: z.uuid(), title: z.string() })).meta({
      description:
        "MERGE: existing topics the new syllabus doesn't contain. Kept; the student decides.",
    }),
    summary: z.strictObject({
      unitsAdded: z.number().int(),
      topicsAdded: z.number().int(),
      topicsMatched: z.number().int(),
      prerequisitesAdded: z.number().int(),
    }),
  })
  .meta({ id: 'ConfirmSyllabusResponse' });
export type ConfirmSyllabusResponse = z.infer<typeof confirmSyllabusResponse>;
