// The student's own profile. Every query is keyed by the CURRENT user's ID, so one
// student can never read or change another's profile.
import { AppError } from '../../lib/errors.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { UpdateProfileBody } from './profile.schemas.js';

export type ProfileService = ReturnType<typeof createProfileService>;

export function createProfileService(deps: { prisma: PrismaClient; now?: () => Date }) {
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());

  async function get(userId: string) {
    const profile = await prisma.studentProfile.findUnique({ where: { userId } });
    if (!profile) throw new AppError('NOT_FOUND', 'Profile not found.');
    return profile;
  }

  async function update(userId: string, input: UpdateProfileBody) {
    const result = await prisma.studentProfile.updateMany({ where: { userId }, data: input });
    if (result.count === 0) throw new AppError('NOT_FOUND', 'Profile not found.');
    return get(userId);
  }

  /**
   * Marks onboarding finished once the minimum setup exists (docs/api-documentation.md
   * § 7.2): the profile basics and an active course with at least one subject. Every
   * module needs a subject to work on. Calling it again is harmless.
   */
  async function completeOnboarding(userId: string) {
    const profile = await get(userId);
    if (profile.onboardingCompletedAt) return profile;

    const activeCourse = await prisma.course.findFirst({
      where: { userId, isActive: true },
      select: { _count: { select: { subjects: true } } },
    });
    const missing: string[] = [];
    if (!profile.degreeProgram) missing.push('degreeProgram');
    if (!activeCourse) missing.push('activeCourse');
    if (!activeCourse || activeCourse._count.subjects === 0) missing.push('subjects');
    if (missing.length > 0) {
      throw new AppError('BUSINESS_RULE', 'Please finish the setup first.', {
        details: { rule: 'ONBOARDING_INCOMPLETE', missing },
      });
    }
    return prisma.studentProfile.update({
      where: { userId },
      data: { onboardingCompletedAt: now() },
    });
  }

  return { get, update, completeOnboarding };
}
