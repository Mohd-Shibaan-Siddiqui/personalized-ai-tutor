// Courses (academic terms). Every query filters by the current user: another student's
// course is "not found" (404), indistinguishable from one that doesn't exist.
import { AppError } from '../../lib/errors.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { toDbDate } from '../../lib/schemaHelpers.js';
import type { CreateCourseBody, UpdateCourseBody } from './courses.schemas.js';

export type CourseService = ReturnType<typeof createCourseService>;

const notFound = () => new AppError('NOT_FOUND', 'Course not found.');

export function createCourseService(deps: { prisma: PrismaClient }) {
  const { prisma } = deps;

  /** Active course first, then newest first. */
  function list(userId: string) {
    return prisma.course.findMany({
      where: { userId },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /**
   * At most one course is active (a partial unique index enforces it). Activating one
   * deactivates the others in the SAME transaction, so the student never ends up with
   * zero or two active courses halfway through.
   */
  async function create(userId: string, input: CreateCourseBody) {
    const isActive = input.isActive ?? true;
    return prisma.$transaction(async (tx) => {
      if (isActive) {
        await tx.course.updateMany({
          where: { userId, isActive: true },
          data: { isActive: false },
        });
      }
      return tx.course.create({
        data: {
          userId,
          name: input.name,
          semesterNumber: input.semesterNumber,
          academicYear: input.academicYear,
          startsOn: toDbDate(input.startsOn) ?? null,
          endsOn: toDbDate(input.endsOn) ?? null,
          isActive,
        },
      });
    });
  }

  async function update(userId: string, id: string, input: UpdateCourseBody) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.course.findFirst({ where: { id, userId } });
      if (!existing) throw notFound();

      // A PATCH may change one date only: check the order against the stored other one.
      const startsOn = input.startsOn !== undefined ? toDbDate(input.startsOn) : existing.startsOn;
      const endsOn = input.endsOn !== undefined ? toDbDate(input.endsOn) : existing.endsOn;
      if (startsOn && endsOn && endsOn < startsOn) {
        throw new AppError('VALIDATION_FAILED', 'Request body is invalid.', {
          details: [{ path: 'endsOn', message: 'The end date must not be before the start date' }],
        });
      }
      if (input.isActive === true) {
        await tx.course.updateMany({
          where: { userId, isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }
      return tx.course.update({
        where: { id },
        data: {
          name: input.name,
          semesterNumber: input.semesterNumber,
          academicYear: input.academicYear,
          startsOn: toDbDate(input.startsOn),
          endsOn: toDbDate(input.endsOn),
          isActive: input.isActive,
        },
      });
    });
  }

  /** Deletes the course and, by cascade, its subjects and everything under them. */
  async function remove(userId: string, id: string) {
    const { count } = await prisma.course.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound();
  }

  /** For other modules: the user's course, or 404. */
  async function getOwned(userId: string, id: string) {
    const course = await prisma.course.findFirst({ where: { id, userId } });
    if (!course) throw notFound();
    return course;
  }

  return { list, create, update, remove, getOwned };
}
