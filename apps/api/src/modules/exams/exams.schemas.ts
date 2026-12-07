// Upcoming exams (docs/api-documentation.md § 7.3). Past papers are a different thing
// (exam_papers, Phase 7). Ranges match the database CHECK constraints.
import { z } from 'zod';
import { ExamType } from '../../generated/prisma/enums.js';
import { HAS_ANY_FIELD, hasAnyField, requiredText } from '../../lib/schemaHelpers.js';

export const examType = z.enum(ExamType).meta({ id: 'ExamType' });

const fields = {
  title: requiredText(120, 'Title').meta({ example: 'DBMS End-Semester' }),
  examType,
  startsAt: z.iso
    .datetime()
    .meta({ description: "Instant in UTC (the UI converts from the student's time zone)" }),
  durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  totalMarks: z
    .number()
    .positive()
    .max(999.99)
    .multipleOf(0.01)
    .nullable()
    .optional()
    .meta({ description: 'Half marks allowed (up to 2 decimals)' }),
  unitIds: z.array(z.uuid()).max(50).optional().meta({
    description: 'Units of the same subject the exam covers. Empty or omitted = the whole subject.',
  }),
};

export const createExamBody = z.strictObject(fields).meta({ id: 'CreateExamRequest' });
export type CreateExamBody = z.infer<typeof createExamBody>;

export const updateExamBody = z
  .strictObject({
    ...fields,
    title: fields.title.optional(),
    examType: examType.optional(),
    startsAt: fields.startsAt.optional(),
  })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .meta({ id: 'UpdateExamRequest' });
export type UpdateExamBody = z.infer<typeof updateExamBody>;

export const examResponse = z
  .strictObject({
    id: z.uuid(),
    subjectId: z.uuid(),
    title: z.string(),
    examType,
    startsAt: z.iso.datetime(),
    durationMinutes: z.number().int().nullable(),
    totalMarks: z.number().nullable(),
    unitIds: z.array(z.uuid()).meta({ description: 'Empty = the whole subject' }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Exam' });
export type ExamResponse = z.infer<typeof examResponse>;

export const examListResponse = z
  .strictObject({ items: z.array(examResponse) })
  .meta({ id: 'ExamList' });
