// /courses request and response shapes (docs/api-documentation.md § 7.3).
// Ranges match the database CHECK constraints (migration academic_structure).
import { z } from 'zod';
import { HAS_ANY_FIELD, hasAnyField, isoDate, requiredText } from '../../lib/schemaHelpers.js';

const academicYear = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'Use the form "2026-27"')
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
    'The second year must follow the first, as in "2026-27"',
  )
  .meta({ example: '2026-27' });

const fields = {
  name: requiredText(120, 'Name').meta({ example: 'B.Tech CSE, Semester 5' }),
  semesterNumber: z.number().int().min(1).max(12),
  academicYear,
  startsOn: isoDate.nullable().optional(),
  endsOn: isoDate.nullable().optional(),
  isActive: z
    .boolean()
    .optional()
    .meta({ description: 'Default true. Making a course active deactivates the previous one.' }),
};

/** Both dates given → the end can't be before the start (CHECK courses_dates_ck). */
function datesInOrder(body: { startsOn?: string | null; endsOn?: string | null }): boolean {
  return !body.startsOn || !body.endsOn || body.endsOn >= body.startsOn;
}
const DATES_IN_ORDER = {
  path: ['endsOn'],
  message: 'The end date must not be before the start date',
};

export const createCourseBody = z
  .strictObject(fields)
  .refine(datesInOrder, DATES_IN_ORDER)
  .meta({ id: 'CreateCourseRequest' });
export type CreateCourseBody = z.infer<typeof createCourseBody>;

export const updateCourseBody = z
  .strictObject({
    name: fields.name.optional(),
    semesterNumber: fields.semesterNumber.optional(),
    academicYear: academicYear.optional(),
    startsOn: fields.startsOn,
    endsOn: fields.endsOn,
    isActive: fields.isActive,
  })
  .refine(hasAnyField, HAS_ANY_FIELD)
  .refine(datesInOrder, DATES_IN_ORDER)
  .meta({ id: 'UpdateCourseRequest' });
export type UpdateCourseBody = z.infer<typeof updateCourseBody>;

export const courseResponse = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    semesterNumber: z.number().int(),
    academicYear: z.string(),
    startsOn: z.iso.date().nullable(),
    endsOn: z.iso.date().nullable(),
    isActive: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Course' });
export type CourseResponse = z.infer<typeof courseResponse>;

export const courseListResponse = z
  .strictObject({ items: z.array(courseResponse) })
  .meta({ id: 'CourseList' });
