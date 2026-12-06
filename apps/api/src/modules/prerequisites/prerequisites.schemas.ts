// The prerequisite graph (docs/api-documentation.md § 7.3).
import { z } from 'zod';
import { PrereqSource, PrereqStrength } from '../../generated/prisma/enums.js';
import { HAS_ANY_FIELD, hasAnyField } from '../../lib/schemaHelpers.js';

export const prereqStrength = z.enum(PrereqStrength).meta({ id: 'PrereqStrength' });
export const prereqSource = z.enum(PrereqSource).meta({
  id: 'PrereqSource',
  description: 'AI_SUGGESTED edges only influence teaching once confirmed (AI_CONFIRMED).',
});

export const addPrerequisiteBody = z
  .strictObject({
    prerequisiteTopicId: z
      .uuid()
      .meta({ description: 'The topic needed first. May be in another subject of the student.' }),
    strength: prereqStrength.optional().meta({ description: 'Default REQUIRED' }),
  })
  .meta({ id: 'AddPrerequisiteRequest' });
export type AddPrerequisiteBody = z.infer<typeof addPrerequisiteBody>;

export const updatePrerequisiteBody = z
  .strictObject({
    strength: prereqStrength.optional(),
    confirmed: z
      .literal(true)
      .optional()
      .meta({ description: 'Confirms an AI suggestion: source AI_SUGGESTED → AI_CONFIRMED' }),
  })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .meta({ id: 'UpdatePrerequisiteRequest' });
export type UpdatePrerequisiteBody = z.infer<typeof updatePrerequisiteBody>;

export const prerequisiteResponse = z
  .strictObject({
    topicId: z.uuid().meta({ description: 'The topic that needs the other one' }),
    prerequisiteTopicId: z.uuid(),
    strength: prereqStrength,
    source: prereqSource,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Prerequisite' });
export type PrerequisiteResponse = z.infer<typeof prerequisiteResponse>;

export const prerequisiteGraphResponse = z
  .strictObject({
    subjectId: z.uuid(),
    nodes: z.array(
      z
        .strictObject({
          id: z.uuid(),
          title: z.string(),
          subjectId: z.uuid(),
          subjectName: z.string(),
          unitId: z.uuid().nullable(),
          parentTopicId: z.uuid().nullable(),
          depth: z.number().int(),
          external: z
            .boolean()
            .meta({ description: 'A topic of another subject linked to this one' }),
        })
        .meta({ id: 'PrerequisiteGraphNode' }),
    ),
    edges: z.array(prerequisiteResponse),
  })
  .meta({ id: 'PrerequisiteGraph' });
export type PrerequisiteGraphResponse = z.infer<typeof prerequisiteGraphResponse>;
