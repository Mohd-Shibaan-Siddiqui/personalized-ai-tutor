// Subject → API shape, field by field.
import type { Subject } from '../../generated/prisma/client.js';
import type { SubjectResponse } from './subjects.schemas.js';

export function toSubjectDto(subject: Subject): SubjectResponse {
  return {
    id: subject.id,
    courseId: subject.courseId,
    name: subject.name,
    code: subject.code,
    selfRatedFamiliarity: subject.selfRatedFamiliarity,
    color: subject.color,
    createdAt: subject.createdAt.toISOString(),
  };
}
