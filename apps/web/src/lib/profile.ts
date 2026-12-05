// Helpers for the student profile shared by onboarding and settings.
import type { Profile, UpdateProfileRequest } from '@ai-tutor/contracts';

/** PUT /profile replaces every editable field, so each save sends all of them. */
export function editableFields(profile: Profile): UpdateProfileRequest {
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
  };
}

/** The browser's IANA time zone, e.g. "Asia/Kolkata" (undefined if unknown). */
export function detectTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** All IANA zones the browser knows, always including the given ones. */
export function timeZoneOptions(...include: (string | undefined)[]): string[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone'));
  for (const zone of include) if (zone) zones.add(zone);
  return [...zones].sort();
}

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
] as const;

export const LEVELS = [
  { value: 'BEGINNER', label: 'Beginner: start from the basics' },
  { value: 'INTERMEDIATE', label: 'Intermediate: I know the fundamentals' },
  { value: 'ADVANCED', label: 'Advanced: concise, technical explanations' },
] as const;
