// /auth request and response shapes (docs/api-documentation.md § 7.1).
// Request schemas are strict: unknown fields are rejected (§ 10 security checklist).
// Response schemas are strict too: tests check every real response against them, so
// an extra field (for example a leaked passwordHash) fails the build.
import { z } from 'zod';
import { UserRole } from '../../generated/prisma/enums.js';
import { profileResponse } from '../profile/profile.schemas.js';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Invalid email address'))
  .meta({ format: 'email', example: 'student@example.com' });

// bcrypt only uses the first 72 BYTES; 64 characters keeps multi-byte input under that.
const newPassword = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(64, 'Password must be at most 64 characters');

export const registerBody = z
  .strictObject({
    email,
    password: newPassword,
    fullName: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
  })
  .meta({ id: 'RegisterRequest' });
export type RegisterBody = z.infer<typeof registerBody>;

// Login doesn't repeat the password policy (that would hint at it); it only bounds size.
export const loginBody = z
  .strictObject({
    email,
    password: z.string().min(1, 'Password is required').max(64, 'Password is too long'),
  })
  .meta({ id: 'LoginRequest' });
export type LoginBody = z.infer<typeof loginBody>;

// ─── Responses ────────────────────────────────────────────────────────────────

export const userResponse = z
  .strictObject({
    id: z.uuid(),
    email: z.string(),
    role: z.enum(UserRole).meta({ id: 'UserRole' }),
  })
  .meta({ id: 'User' });
export type UserResponse = z.infer<typeof userResponse>;

export const authSessionResponse = z
  .strictObject({
    user: userResponse,
    accessToken: z.string().meta({ description: 'JWT, valid 15 minutes. Keep it in memory only.' }),
    onboardingCompleted: z.boolean(),
  })
  .meta({ id: 'AuthSession' });

export const accessTokenResponse = z
  .strictObject({ accessToken: z.string() })
  .meta({ id: 'AccessToken' });

export const currentUserResponse = z
  .strictObject({
    user: userResponse,
    // A union, not profileResponse.nullable(): .nullable() would make the shared
    // "Profile" component itself nullable in the generated contract.
    profile: z.union([profileResponse, z.null()]),
    onboardingCompleted: z.boolean(),
  })
  .meta({ id: 'CurrentUser' });
