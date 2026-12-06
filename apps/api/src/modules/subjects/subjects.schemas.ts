// /subjects request and response shapes (docs/api-documentation.md § 7.3).
// Ranges match the database CHECK constraints (migration academic_structure).
import { z } from 'zod';
import { HAS_ANY_FIELD, hasAnyField, optionalText, requiredText } from '../../lib/schemaHelpers.js';

const familiarity = z
  .number()
  .int()
  .min(0)
  .max(4)
  .nullable()
  .optional()
  .meta({
    description:
      "The student's own rating, 0 = never studied … 4 = confident. Only a weak starting " +
      'point for mastery (student-knowledge-model.md).',
  });

const color = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Use a colour like "#4F46E5"')
  .nullable()
  .optional()
  .meta({ description: 'UI colour. Omitted on create → the next colour from a fixed palette.' });

const fields = {
  name: requiredText(120, 'Name').meta({ example: 'Database Management Systems' }),
  code: optionalText(20).meta({ example: 'CS501' }),
  selfRatedFamiliarity: familiarity,
  color,
};

export const createSubjectBody = z.strictObject(fields).meta({ id: 'CreateSubjectRequest' });
export type CreateSubjectBody = z.infer<typeof createSubjectBody>;

export const updateSubjectBody = z
  .strictObject({ ...fields, name: fields.name.optional() })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .meta({ id: 'UpdateSubjectRequest' });
export type UpdateSubjectBody = z.infer<typeof updateSubjectBody>;

export const subjectResponse = z
  .strictObject({
    id: z.uuid(),
    courseId: z.uuid(),
    name: z.string(),
    code: z.string().nullable(),
    selfRatedFamiliarity: z.number().int().nullable(),
    color: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Subject' });
export type SubjectResponse = z.infer<typeof subjectResponse>;

export const subjectListResponse = z
  .strictObject({ items: z.array(subjectResponse) })
  .meta({ id: 'SubjectList' });
