// Exam → API shape, field by field. totalMarks is a Prisma Decimal: the API sends a
// JSON number (api-documentation § 2).
import type { ScheduledExam } from '../../generated/prisma/client.js';
import type { ExamResponse } from './exams.schemas.js';

export type ExamWithUnits = ScheduledExam & { units: { unitId: string }[] };

export function toExamDto(exam: ExamWithUnits): ExamResponse {
  return {
    id: exam.id,
    subjectId: exam.subjectId,
    title: exam.title,
    examType: exam.examType,
    startsAt: exam.startsAt.toISOString(),
    durationMinutes: exam.durationMinutes,
    totalMarks: exam.totalMarks?.toNumber() ?? null,
    unitIds: exam.units.map((unit) => unit.unitId),
    createdAt: exam.createdAt.toISOString(),
  };
}
