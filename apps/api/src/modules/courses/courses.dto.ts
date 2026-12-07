// Course → API shape, field by field (never by spreading a database row).
import type { Course } from '../../generated/prisma/client.js';
import { fromDbDate } from '../../lib/schemaHelpers.js';
import type { CourseResponse } from './courses.schemas.js';

export function toCourseDto(course: Course): CourseResponse {
  return {
    id: course.id,
    name: course.name,
    semesterNumber: course.semesterNumber,
    academicYear: course.academicYear,
    startsOn: fromDbDate(course.startsOn),
    endsOn: fromDbDate(course.endsOn),
    isActive: course.isActive,
    createdAt: course.createdAt.toISOString(),
  };
}
