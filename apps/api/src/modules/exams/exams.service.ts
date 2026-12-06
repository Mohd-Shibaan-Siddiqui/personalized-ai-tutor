// Upcoming exams of a subject. Every query filters by the current user.
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { SubjectService } from '../subjects/subjects.service.js';
import type { CreateExamBody, UpdateExamBody } from './exams.schemas.js';

export type ExamService = ReturnType<typeof createExamService>;

const notFound = () => new AppError('NOT_FOUND', 'Exam not found.');

/** Covered units in syllabus order, for the response. */
const withUnits = {
  units: { select: { unitId: true }, orderBy: { unit: { unitNumber: 'asc' } } },
} satisfies Prisma.ScheduledExamInclude;

export function createExamService(deps: { prisma: PrismaClient; subjects: SubjectService }) {
  const { prisma, subjects } = deps;

  /**
   * The covered units must be units of the exam's own subject (and so of this student).
   * Returns them without duplicates. Units of another subject or another student get the
   * same answer, so the error reveals nothing about other students' data.
   */
  async function checkUnits(
    tx: Prisma.TransactionClient,
    userId: string,
    subjectId: string,
    unitIds: string[],
  ): Promise<string[]> {
    const unique = [...new Set(unitIds)];
    if (unique.length === 0) return unique;
    const found = await tx.syllabusUnit.findMany({
      where: { id: { in: unique }, subjectId, userId },
      select: { id: true },
    });
    const known = new Set(found.map((unit) => unit.id));
    const missing = unique.filter((id) => !known.has(id));
    if (missing.length > 0) {
      throw new AppError('BUSINESS_RULE', 'Some of the chosen units are not in this subject.', {
        details: { rule: 'UNIT_NOT_IN_SUBJECT', unitIds: missing },
      });
    }
    return unique;
  }

  /** Soonest first. */
  async function list(userId: string, subjectId: string) {
    await subjects.get(userId, subjectId);
    return prisma.scheduledExam.findMany({
      where: { userId, subjectId },
      include: withUnits,
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async function create(userId: string, subjectId: string, input: CreateExamBody) {
    await subjects.get(userId, subjectId);
    return prisma.$transaction(async (tx) => {
      const unitIds = await checkUnits(tx, userId, subjectId, input.unitIds ?? []);
      return tx.scheduledExam.create({
        data: {
          userId,
          subjectId,
          title: input.title,
          examType: input.examType,
          startsAt: new Date(input.startsAt),
          durationMinutes: input.durationMinutes ?? null,
          totalMarks: input.totalMarks ?? null,
          units: { create: unitIds.map((unitId) => ({ unitId })) },
        },
        include: withUnits,
      });
    });
  }

  /** `unitIds`, when sent, replaces the whole set of covered units. */
  async function update(userId: string, id: string, input: UpdateExamBody) {
    return prisma.$transaction(async (tx) => {
      const exam = await tx.scheduledExam.findFirst({ where: { id, userId } });
      if (!exam) throw notFound();
      if (input.unitIds !== undefined) {
        const unitIds = await checkUnits(tx, userId, exam.subjectId, input.unitIds);
        await tx.scheduledExamUnit.deleteMany({ where: { scheduledExamId: id } });
        await tx.scheduledExamUnit.createMany({
          data: unitIds.map((unitId) => ({ scheduledExamId: id, unitId })),
        });
      }
      return tx.scheduledExam.update({
        where: { id },
        data: {
          title: input.title,
          examType: input.examType,
          startsAt: input.startsAt === undefined ? undefined : new Date(input.startsAt),
          durationMinutes: input.durationMinutes,
          totalMarks: input.totalMarks,
        },
        include: withUnits,
      });
    });
  }

  async function remove(userId: string, id: string) {
    const { count } = await prisma.scheduledExam.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound();
  }

  return { list, create, update, remove };
}
