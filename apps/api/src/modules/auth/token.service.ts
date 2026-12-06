// Access tokens (short-lived JWTs) and refresh tokens (random, opaque, stored hashed).
// docs/api-documentation.md § 3.1.
//
// Access token: proves "this request comes from user X" for 15 minutes without a DB
// lookup. It is signed (HS256) with JWT_SECRET, so it can't be forged or edited, and
// it carries no personal data, only the user ID and role.
//
// Refresh token: 256 random bits in an httpOnly cookie. Only its SHA-256 hash is
// stored, so a database leak does not reveal usable tokens.
import { createHash, randomBytes } from 'node:crypto';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { AppError } from '../../lib/errors.js';
import { UserRole } from '../../generated/prisma/enums.js';

const ALGORITHM = 'HS256';
const ISSUER = 'ai-tutor-api';
const AUDIENCE = 'ai-tutor-web';

export type AccessClaims = { userId: string; role: UserRole };

export type TokenService = ReturnType<typeof createTokenService>;

export function createTokenService(options: { secret: string; accessTtlMinutes: number }) {
  const key = new TextEncoder().encode(options.secret);

  async function signAccessToken(claims: AccessClaims, now = new Date()): Promise<string> {
    const issuedAt = Math.floor(now.getTime() / 1000);
    return new SignJWT({ role: claims.role })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(claims.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + options.accessTtlMinutes * 60)
      .sign(key);
  }

  /** Returns the claims, or throws TOKEN_EXPIRED / UNAUTHENTICATED. */
  async function verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, key, {
        // Pinning the algorithm blocks "alg: none" and algorithm-confusion attacks.
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ['sub', 'exp', 'iat'],
      });
      const role = payload.role;
      if (
        typeof payload.sub !== 'string' ||
        (role !== UserRole.STUDENT && role !== UserRole.ADMIN)
      ) {
        throw new AppError('UNAUTHENTICATED', 'Invalid access token.');
      }
      return { userId: payload.sub, role };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof joseErrors.JWTExpired) {
        throw new AppError('TOKEN_EXPIRED', 'Access token expired.');
      }
      throw new AppError('UNAUTHENTICATED', 'Invalid access token.', { cause: error });
    }
  }

  return { signAccessToken, verifyAccessToken };
}

/** A new refresh token: 32 random bytes, URL-safe text (43 characters). */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What is stored in refresh_tokens.token_hash (64 hex characters). */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
