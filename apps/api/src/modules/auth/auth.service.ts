// Registration, login, refresh-token rotation with theft detection, logout.
// docs/api-documentation.md § 3 and § 7.1; Phase 1 plan § 7.
import { randomUUID } from 'node:crypto';
import type { Config } from '../../config/env.js';
import { Prisma, type StudentProfile, type User } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { LoginBody, RegisterBody } from './auth.schemas.js';
import { generateRefreshToken, hashRefreshToken, type TokenService } from './token.service.js';

export type PasswordHasher = {
  hash: (password: string, cost: number) => Promise<string>;
  verify: (password: string, hash: string) => Promise<boolean>;
};

export type Session = {
  user: User;
  profile: StudentProfile | null;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
};

type AuthServiceDeps = {
  prisma: PrismaClient;
  config: Pick<Config, 'bcryptCost' | 'refreshTokenTtlDays'>;
  tokens: TokenService;
  passwords?: PasswordHasher;
  now?: () => Date;
};

const INVALID_CREDENTIALS = 'Email or password is incorrect.';
const INVALID_SESSION = 'Your session has ended. Please log in again.';

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(deps: AuthServiceDeps) {
  const { prisma, config, tokens } = deps;
  const passwords = deps.passwords ?? { hash: hashPassword, verify: verifyPassword };
  const now = deps.now ?? (() => new Date());

  // A real bcrypt hash of a random password, used to compare against when the email
  // doesn't exist. Without it, "unknown email" would answer in ~1 ms and "wrong
  // password" in ~250 ms, and that difference reveals which emails have accounts.
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () =>
    (dummyHash ??= passwords.hash(generateRefreshToken(), config.bcryptCost));

  /** Creates a refresh-token row (in `tx` when given) and signs an access token. */
  async function issueSession(
    db: Prisma.TransactionClient | PrismaClient,
    user: User,
    profile: StudentProfile | null,
    familyId: string = randomUUID(),
  ): Promise<Session> {
    const refreshToken = generateRefreshToken();
    const refreshExpiresAt = new Date(now().getTime() + config.refreshTokenTtlDays * 86_400_000);
    await db.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        familyId,
        expiresAt: refreshExpiresAt,
      },
    });
    const accessToken = await tokens.signAccessToken({ userId: user.id, role: user.role }, now());
    return { user, profile, accessToken, refreshToken, refreshExpiresAt };
  }

  async function register(input: RegisterBody): Promise<Session> {
    const passwordHash = await passwords.hash(input.password, config.bcryptCost);
    try {
      // User and profile are created together: either both exist or neither does.
      return await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            lastLoginAt: now(),
            profile: { create: { fullName: input.fullName } },
          },
          include: { profile: true },
        });
        return issueSession(tx, user, user.profile);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.', {
          details: [{ path: 'email', message: 'An account with this email already exists.' }],
        });
      }
      throw error;
    }
  }

  async function login(input: LoginBody): Promise<Session> {
    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: { profile: true },
    });
    // Always run exactly one bcrypt comparison, whether or not the user exists.
    const passwordOk = await passwords.verify(
      input.password,
      user?.passwordHash ?? (await getDummyHash()),
    );
    if (!user || !passwordOk || !user.isActive) {
      throw new AppError('INVALID_CREDENTIALS', INVALID_CREDENTIALS);
    }
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now() },
    });
    return issueSession(prisma, updated, user.profile);
  }

  /**
   * Exchanges a refresh token for a new one (rotation) and a new access token.
   *
   * Every refresh token may be used once. If an already-used (revoked) token comes
   * back, two parties hold a copy, and one of them could be an attacker. We can't tell
   * which, so the whole login ("family") is ended and both must log in again.
   */
  async function refresh(rawToken: string | undefined): Promise<Session> {
    if (!rawToken) throw new AppError('UNAUTHENTICATED', INVALID_SESSION);
    const tokenHash = hashRefreshToken(rawToken);

    // The transaction returns an outcome instead of throwing, because throwing would
    // roll back the family revocation we want to keep on reuse.
    const outcome = await prisma.$transaction(async (tx) => {
      // FOR UPDATE locks the row: two simultaneous refreshes with the same token are
      // handled one after the other, so the second one sees the token already revoked.
      const rows = await tx.$queryRaw<
        { id: string; family_id: string; expires_at: Date; revoked_at: Date | null }[]
      >`SELECT id, family_id, expires_at, revoked_at
        FROM refresh_tokens WHERE token_hash = ${tokenHash} FOR UPDATE`;
      const row = rows[0];
      if (!row) return { kind: 'invalid' as const };

      const revokeFamily = () =>
        tx.refreshToken.updateMany({
          where: { familyId: row.family_id, revokedAt: null },
          data: { revokedAt: now() },
        });

      if (row.revoked_at) {
        await revokeFamily();
        return { kind: 'reused' as const, familyId: row.family_id };
      }
      if (row.expires_at.getTime() <= now().getTime()) {
        await revokeFamily();
        return { kind: 'invalid' as const };
      }

      const token = await tx.refreshToken.update({
        where: { id: row.id },
        data: { revokedAt: now() },
        include: { user: { include: { profile: true } } },
      });
      if (!token.user.isActive) {
        await revokeFamily();
        return { kind: 'invalid' as const };
      }
      const session = await issueSession(tx, token.user, token.user.profile, row.family_id);
      return { kind: 'ok' as const, session };
    });

    if (outcome.kind === 'ok') return outcome.session;
    if (outcome.kind === 'reused') {
      throw new AppError('UNAUTHENTICATED', INVALID_SESSION, {
        cause: { reason: 'refresh token reuse', familyId: outcome.familyId },
      });
    }
    throw new AppError('UNAUTHENTICATED', INVALID_SESSION);
  }

  /** Ends the whole login the token belongs to. Unknown or missing tokens are ignored. */
  async function logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const token = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(rawToken) },
      select: { familyId: true },
    });
    if (!token) return;
    await prisma.refreshToken.updateMany({
      where: { familyId: token.familyId, revokedAt: null },
      data: { revokedAt: now() },
    });
  }

  async function getCurrentUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });
    // A valid token for a deleted or deactivated account is treated as logged out.
    if (!user || !user.isActive) throw new AppError('UNAUTHENTICATED', INVALID_SESSION);
    return user;
  }

  return { register, login, refresh, logout, getCurrentUser };
}
