// /profile request and response shapes (docs/api-documentation.md § 7.2).
// PUT is a full replacement of the editable fields: every field must be sent
// (institution and degreeProgram may be null). Ranges match the database CHECK
// constraints (database-schema § 5A). `.meta({ id })` names the schema in the
// generated OpenAPI document (packages/contracts).
import { z } from 'zod';
import { ExplanationLevel } from '../../generated/prisma/enums.js';

/** True if the runtime knows this IANA time zone (e.g. "Asia/Kolkata"). */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === '' ? null : value));

const minutes = (min: number, max: number) =>
  z
    .number()
    .int('Must be a whole number of minutes')
    .min(min, `Must be at least ${min} minutes`)
    .max(max, `Must be at most ${max} minutes`);

const explanationLevel = z.enum(ExplanationLevel).meta({ id: 'ExplanationLevel' });

export const updateProfileBody = z
  .strictObject({
    fullName: z.string().trim().min(1, 'Name is required').max(120),
    institution: optionalText(200),
    degreeProgram: optionalText(120),
    timezone: z
      .string()
      .max(50)
      .refine(isValidTimeZone, 'Unknown time zone (use an IANA name like "Asia/Kolkata")')
      .meta({ description: 'IANA time zone name', example: 'Asia/Kolkata' }),
    explanationLanguage: z
      .string()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Use a language code such as "en" or "hi"'),
    defaultExplanationLevel: explanationLevel,
    preferredSessionMinutes: minutes(15, 180),
    breakMinutes: minutes(0, 60),
    maxDailyStudyMinutes: minutes(30, 720),
  })
  .refine((p) => p.maxDailyStudyMinutes >= p.preferredSessionMinutes, {
    path: ['maxDailyStudyMinutes'],
    message: 'The daily limit must be at least one study session long',
  })
  .meta({ id: 'UpdateProfileRequest' });

export type UpdateProfileBody = z.infer<typeof updateProfileBody>;

export const profileResponse = z
  .strictObject({
    fullName: z.string(),
    institution: z.string().nullable(),
    degreeProgram: z.string().nullable(),
    timezone: z.string(),
    explanationLanguage: z.string(),
    defaultExplanationLevel: explanationLevel,
    preferredSessionMinutes: z.number().int(),
    breakMinutes: z.number().int(),
    maxDailyStudyMinutes: z.number().int(),
    onboardingCompletedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Profile' });

export type ProfileResponse = z.infer<typeof profileResponse>;
