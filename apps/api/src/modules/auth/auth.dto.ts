// What the API sends about users and profiles. Built field by field (never by spreading
// a database row), so secrets like passwordHash can't leak by accident.
import type { StudentProfile, User } from '../../generated/prisma/client.js';

export type UserDto = { id: string; email: string; role: User['role'] };

export function toUserDto(user: User): UserDto {
  return { id: user.id, email: user.email, role: user.role };
}

export type ProfileDto = {
  fullName: string;
  institution: string | null;
  degreeProgram: string | null;
  timezone: string;
  explanationLanguage: string;
  defaultExplanationLevel: StudentProfile['defaultExplanationLevel'];
  preferredSessionMinutes: number;
  breakMinutes: number;
  maxDailyStudyMinutes: number;
  onboardingCompletedAt: string | null;
};

export function toProfileDto(profile: StudentProfile): ProfileDto {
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
