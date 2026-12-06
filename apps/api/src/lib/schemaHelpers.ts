// Small Zod building blocks shared by request schemas (docs/api-documentation.md § 2).
import { z } from 'zod';

/** Required text: trimmed, not empty, at most `max` characters. */
export const requiredText = (max: number, label = 'This field') =>
  z.string().trim().min(1, `${label} is required`).max(max);

/** Optional text: trimmed; null, omitted or "" all mean "no value" (stored as null). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value));

/** A calendar date "YYYY-MM-DD" (no time, no time zone). */
export const isoDate = z.iso.date().meta({ description: 'Calendar date', example: '2026-07-15' });

/** "2026-07-15" → the Date Prisma expects for a `date` column (midnight UTC). */
export function toDbDate(value: string): Date;
export function toDbDate(value: string | null): Date | null;
export function toDbDate(value: string | null | undefined): Date | null | undefined;
export function toDbDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined || value === null) return value;
  return new Date(`${value}T00:00:00Z`);
}

/** A `date` column back to "YYYY-MM-DD". */
export function fromDbDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** For PATCH bodies: refuse `{}`, which would change nothing and usually hides a client bug. */
export function hasAnyField(body: object): boolean {
  return Object.values(body).some((value) => value !== undefined);
}
export const HAS_ANY_FIELD = { message: 'Send at least one field to change' };
