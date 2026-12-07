// Subjects inside a course. Every query filters by the current user (another student's
// subject or course → 404).
import { AppError } from '../../lib/errors.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { isUniqueViolation } from '../../lib/prismaErrors.js';
import type { CourseService } from '../courses/courses.service.js';
import type { CreateSubjectBody, UpdateSubjectBody } from './subjects.schemas.js';

export type SubjectService = ReturnType<typeof createSubjectService>;

/** Distinct, readable on white and dark backgrounds. New subjects take them in turn. */
export const SUBJECT_PALETTE = [
  '#4F46E5',
  '#0891B2',
  '#059669',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#DB2777',
  '#2563EB',
] as const;

const notFound = () => new AppError('NOT_FOUND', 'Subject not found.');

/** Names are unique per course, ignoring case (index subjects_course_id_lower_name_key). */
const duplicateName = () =>
  new AppError('CONFLICT', 'This course already has a subject with that name.', {
    details: [{ path: 'name', message: 'A subject with this name already exists' }],
  });

export function createSubjectService(deps: { prisma: PrismaClient; courses: CourseService }) {
  const { prisma, courses } = deps;

  async function list(userId: string, courseId: string) {
    await courses.getOwned(userId, courseId);
    return prisma.subject.findMany({ where: { userId, courseId }, orderBy: { createdAt: 'asc' } });
  }

  async function get(userId: string, id: string) {
    const subject = await prisma.subject.findFirst({ where: { id, userId } });
    if (!subject) throw notFound();
    return subject;
  }

  async function create(userId: string, courseId: string, input: CreateSubjectBody) {
    await courses.getOwned(userId, courseId);
    const existing = await prisma.subject.count({ where: { courseId } });
    try {
      return await prisma.subject.create({
        data: {
          userId,
          courseId,
          name: input.name,
          code: input.code ?? null,
          selfRatedFamiliarity: input.selfRatedFamiliarity ?? null,
          color: input.color ?? SUBJECT_PALETTE[existing % SUBJECT_PALETTE.length]!,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateName();
      throw error;
    }
  }

  async function update(userId: string, id: string, input: UpdateSubjectBody) {
    await get(userId, id);
    try {
      return await prisma.subject.update({
        where: { id },
        data: {
          name: input.name,
          code: input.code,
          selfRatedFamiliarity: input.selfRatedFamiliarity,
          color: input.color,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateName();
      throw error;
    }
  }

  /** Deletes the subject and, by cascade, its units, topics and exams. */
  async function remove(userId: string, id: string) {
    const { count } = await prisma.subject.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound();
  }

  return { list, get, create, update, remove };
}
