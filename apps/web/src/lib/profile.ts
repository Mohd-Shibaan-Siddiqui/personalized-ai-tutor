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

/**
 * Old IANA names that Chromium-based browsers (Chrome, Edge) still report, because they
 * follow the Unicode CLDR database, which kept them for compatibility. An Indian
 * student's browser says "Asia/Calcutta" (found by the E2E test). Both names are valid,
 * and the API accepts either; we show and save the current one so profiles are consistent.
 */
const LEGACY_TIME_ZONES: Readonly<Record<string, string>> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'America/Godthab': 'America/Nuuk',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

/** The current IANA name for a zone ("Asia/Calcutta" → "Asia/Kolkata"). */
export function currentTimeZoneName(zone: string): string {
  return LEGACY_TIME_ZONES[zone] ?? zone;
}

/** The browser's IANA time zone, e.g. "Asia/Kolkata" (undefined if unknown). */
export function detectTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone ? currentTimeZoneName(zone) : undefined;
  } catch {
    return undefined;
  }
}

/** All IANA zones the browser knows (current names only), always including the given ones. */
export function timeZoneOptions(...include: (string | undefined)[]): string[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone').map(currentTimeZoneName));
  // Added as given: a profile saved with an old name must still show its own value.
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
