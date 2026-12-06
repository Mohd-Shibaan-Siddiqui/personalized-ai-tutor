// What the API sends about users and profiles. Built field by field (never by spreading
// a database row), so secrets like passwordHash can't leak by accident. The return
// types come from the response schemas, so code and contract can't drift apart.
import type { StudentProfile, User } from '../../generated/prisma/client.js';
import type { ProfileResponse } from '../profile/profile.schemas.js';
import type { UserResponse } from './auth.schemas.js';

export function toUserDto(user: User): UserResponse {
  return { id: user.id, email: user.email, role: user.role };
}

export function toProfileDto(profile: StudentProfile): ProfileResponse {
  return {
    fullName: profile.fullName,
    institution: profile.institution,
    degreeProgram: profile.degreeProgram,
    timezone: profile.timezone,
    explanationLanguage: profile.explanationLanguage,
    defaultExplanationLevel: profile.defaultExplanationLevel,
    preferredSessionMinutes: profile.preferredSessionMinutes,
    breakMinutes: profile.breakMinutes,
    maxDailyStudyMinutes: profile.maxDailyStudyMinutes,
    onboardingCompletedAt: profile.onboardingCompletedAt?.toISOString() ?? null,
  };
}
