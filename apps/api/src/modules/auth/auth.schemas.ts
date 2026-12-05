// Request and response shapes for /auth (docs/api-documentation.md § 7.1).
// Schemas are strict: unknown fields are rejected (§ 10 security checklist).
import { z } from 'zod';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Invalid email address'));

// bcrypt only uses the first 72 BYTES; 64 characters keeps multi-byte input under that.
const newPassword = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(64, 'Password must be at most 64 characters');

export const registerBody = z.strictObject({
  email,
  password: newPassword,
  fullName: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
});
export type RegisterBody = z.infer<typeof registerBody>;

// Login doesn't repeat the password policy (that would hint at it); it only bounds size.
export const loginBody = z.strictObject({
  email,
  password: z.string().min(1, 'Password is required').max(64, 'Password is too long'),
});
export type LoginBody = z.infer<typeof loginBody>;
