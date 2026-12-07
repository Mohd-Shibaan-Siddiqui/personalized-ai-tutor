// Units, topics and the syllabus tree (docs/api-documentation.md § 7.3).
// Ranges match the database CHECK constraints (migration academic_structure).
import { z } from 'zod';
import { TopicSource } from '../../generated/prisma/enums.js';
import { HAS_ANY_FIELD, hasAnyField, optionalText, requiredText } from '../../lib/schemaHelpers.js';
import { normalizeTitle } from './titles.js';

/** Deepest allowed level: 0 = topic, 1 = subtopic, 2, 3 (CHECK topics_depth_ck). */
export const MAX_TOPIC_DEPTH = 3;

// ── Units ────────────────────────────────────────────────────────────────────

const unitFields = {
  unitNumber: z
    .number()
    .int()
    .min(1)
    .max(50)
    .meta({ description: 'Unique within the subject. Omitted on create → the next number.' }),
  title: requiredText(200, 'Title').meta({ example: 'Relational Database Design' }),
  description: optionalText(2000),
};

export const createUnitBody = z
  .strictObject({ ...unitFields, unitNumber: unitFields.unitNumber.optional() })
  .meta({ id: 'CreateUnitRequest' });
export type CreateUnitBody = z.infer<typeof createUnitBody>;

export const updateUnitBody = z
  .strictObject({
    unitNumber: unitFields.unitNumber.optional(),
    title: unitFields.title.optional(),
    description: unitFields.description,
  })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .meta({ id: 'UpdateUnitRequest' });
export type UpdateUnitBody = z.infer<typeof updateUnitBody>;

export const unitResponse = z
  .strictObject({
    id: z.uuid(),
    subjectId: z.uuid(),
    unitNumber: z.number().int(),
    title: z.string(),
    description: z.string().nullable(),
  })
  .meta({ id: 'Unit' });
export type UnitResponse = z.infer<typeof unitResponse>;

// ── Topics ───────────────────────────────────────────────────────────────────

const topicTitle = requiredText(200, 'Title')
  .refine((title) => normalizeTitle(title) !== '', 'The title needs letters or numbers')
  .meta({ example: 'Normalization' });

const topicContent = {
  description: optionalText(2000),
  learningObjectives: z
    .array(z.string().trim().min(1).max(300))
    .max(20)
    .optional()
    .meta({ example: ['Decompose a relation into 3NF'] }),
  estimatedMinutes: z.number().int().min(1).max(1000).nullable().optional(),
  difficulty: z.number().int().min(1).max(5).nullable().optional(),
  syllabusWeight: z
    .number()
    .positive()
    .max(9.999)
    .multipleOf(0.001)
    .optional()
    .meta({ description: 'Relative importance in the syllabus. Default 1.' }),
};

const subtopicUnitRule = {
  path: ['unitId'],
  message: "A subtopic is always in its parent's unit: send unitId only for top-level topics",
};

export const createTopicBody = z
  .strictObject({
    title: topicTitle,
    parentTopicId: z.uuid().nullable().optional().meta({ description: 'Null = top-level topic' }),
    unitId: z.uuid().nullable().optional().meta({ description: 'Top-level topics only' }),
    ...topicContent,
  })
  .refine((body) => !(body.parentTopicId && body.unitId), subtopicUnitRule)
  .meta({ id: 'CreateTopicRequest' });
export type CreateTopicBody = z.infer<typeof createTopicBody>;

export const updateTopicBody = z
  .strictObject({
    title: topicTitle.optional(),
    parentTopicId: z
      .uuid()
      .nullable()
      .optional()
      .meta({ description: 'Move the topic (with its subtopics). Null = make it top-level.' }),
    unitId: z.uuid().nullable().optional().meta({
      description: 'Move a top-level topic (with its subtopics) to a unit. Null = no unit.',
    }),
    ...topicContent,
  })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .refine((body) => !(body.parentTopicId && body.unitId), subtopicUnitRule)
  .meta({ id: 'UpdateTopicRequest' });
export type UpdateTopicBody = z.infer<typeof updateTopicBody>;

export const reorderTopicsBody = z
  .strictObject({
    orderedIds: z
      .array(z.uuid())
      .min(1)
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length, 'An ID appears twice')
      .meta({
        description:
          'Every topic of ONE sibling group (same parent; or top-level in the same unit), ' +
          'in the new order.',
      }),
  })
  .meta({ id: 'ReorderTopicsRequest' });
export type ReorderTopicsBody = z.infer<typeof reorderTopicsBody>;

export const topicSource = z.enum(TopicSource).meta({ id: 'TopicSource' });

export const topicResponse = z
  .strictObject({
    id: z.uuid(),
    subjectId: z.uuid(),
    unitId: z.uuid().nullable(),
    parentTopicId: z.uuid().nullable(),
    title: z.string(),
    description: z.string().nullable(),
    learningObjectives: z.array(z.string()),
    position: z.number().int(),
    depth: z.number().int(),
    estimatedMinutes: z.number().int().nullable(),
    difficulty: z.number().int().nullable(),
    syllabusWeight: z.number(),
    source: topicSource,
  })
  .meta({ id: 'Topic' });
export type TopicResponse = z.infer<typeof topicResponse>;

export const topicListResponse = z
  .strictObject({ items: z.array(topicResponse) })
  .meta({ id: 'TopicList' });

// ── The tree ─────────────────────────────────────────────────────────────────

export type TopicNode = Omit<TopicResponse, 'subjectId' | 'unitId' | 'parentTopicId'> & {
  children: TopicNode[];
};

/** A topic with its subtopics, recursively (at most 3 levels below it). */
export const topicNode: z.ZodType<TopicNode> = z
  .strictObject({
    ...topicResponse.omit({ subjectId: true, unitId: true, parentTopicId: true }).shape,
    get children() {
      return z.array(topicNode);
    },
  })
  .meta({ id: 'TopicNode' });

export const syllabusResponse = z
  .strictObject({
    subjectId: z.uuid(),
    units: z.array(
      z
        .strictObject({
          ...unitResponse.omit({ subjectId: true }).shape,
          topics: z.array(topicNode),
        })
        .meta({ id: 'SyllabusUnit' }),
    ),
    topicsWithoutUnit: z.array(topicNode),
  })
  .meta({ id: 'Syllabus' });
export type SyllabusResponse = z.infer<typeof syllabusResponse>;
