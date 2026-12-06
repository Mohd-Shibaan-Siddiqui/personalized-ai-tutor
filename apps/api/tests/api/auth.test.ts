// Integration tests for /api/v1/auth against the test database (Phase 1 plan § 12).
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';
import { DEFAULT_RATE_LIMITS } from '../../src/middleware/rateLimits.js';
import { createPrisma } from '../../src/lib/prisma.js';
import { hashRefreshToken } from '../../src/modules/auth/token.service.js';
import {
  buildApp,
  refreshCookieLine,
  refreshTokenFrom,
  refreshWith,
  registerUser,
  STRONG_PASSWORD,
  uniqueEmail,
} from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);
const ORIGIN = config.webOrigin;
const DAY = 86_400_000;

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

/** Body without the per-request ID, for comparing two error responses. */
const withoutRequestId = (body: { error: Record<string, unknown> }) => {
  const { requestId: _ignored, ...rest } = body.error;
  return rest;
};

describe('POST /auth/register', () => {
  it('creates the account and profile, returns an access token and sets the refresh cookie', async () => {
    const email = uniqueEmail();
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: STRONG_PASSWORD, fullName: '  Asha Rao  ' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      user: { id: expect.any(String), email, role: 'STUDENT' },
      accessToken: expect.any(String),
      onboardingCompleted: false,
    });
    const profile = await prisma.studentProfile.findUnique({ where: { userId: res.body.user.id } });
    expect(profile?.fullName).toBe('Asha Rao');
  });

  it('sets the refresh cookie with the protective attributes', async () => {
    const { res } = await registerUser(app);
    const line = refreshCookieLine(res)!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/Secure/i);
    expect(line).toMatch(/SameSite=Strict/i);
    expect(line).toMatch(/Path=\/api\/v1\/auth(;|$)/);
    const expires = new Date(/Expires=([^;]+)/i.exec(line)![1]!).getTime();
    expect(Math.abs(expires - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
  });

  it('stores only a bcrypt hash of the password and a SHA-256 hash of the refresh token', async () => {
    const { email, refreshToken } = await registerUser(app);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await verifyPassword(STRONG_PASSWORD, user.passwordHash)).toBe(true);
    const stored = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(hashRefreshToken(refreshToken));
  });

  it('normalizes the email (trim + lowercase)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: '  Asha.Rao@Example.COM ', password: STRONG_PASSWORD, fullName: 'Asha' });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('asha.rao@example.com');
  });

  it('rejects an email that is already registered, ignoring case (409 EMAIL_TAKEN)', async () => {
    const { email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: email.toUpperCase(), password: STRONG_PASSWORD, fullName: 'Someone' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('lists every invalid field', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', password: 'short', fullName: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['email', 'fullName', 'password']);
  });

  it('accepts a 64-character password and rejects 65', async () => {
    const ok = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail(), password: 'p'.repeat(64), fullName: 'A' });
    expect(ok.status).toBe(201);
    const tooLong = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail(), password: 'p'.repeat(65), fullName: 'A' });
    expect(tooLong.status).toBe(400);
  });

  it('rejects extra fields such as role (no self-promotion to ADMIN)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail(), password: STRONG_PASSWORD, fullName: 'A', role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });
});

describe('POST /auth/login', () => {
  it('logs in, updates lastLoginAt and starts a new session', async () => {
    const { email, userId } = await registerUser(app);
    await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: null } });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: STRONG_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: userId, email, role: 'STUDENT' });
    expect(refreshTokenFrom(res)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.lastLoginAt).not.toBeNull();
  });

  it('accepts the email in any case', async () => {
    const { email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: email.toUpperCase(), password: STRONG_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { email } = await registerUser(app);
    const wrongPassword = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong-password-123' });
    const unknownEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('nobody'), password: 'wrong-password-123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(withoutRequestId(wrongPassword.body)).toEqual(withoutRequestId(unknownEmail.body));
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(refreshCookieLine(wrongPassword)).toBeUndefined();
  });

  it('runs one bcrypt comparison even for an unknown email (no timing leak)', async () => {
    const verify = vi.fn(verifyPassword);
    const spiedApp = buildApp(config, prisma, {
      passwords: { hash: hashPassword, verify },
    });
    await request(spiedApp)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('nobody'), password: 'whatever-123' });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![1]).toMatch(/^\$2[aby]\$/);
  });

  it('refuses a deactivated account with the same answer', async () => {
    const { email, userId } = await registerUser(app);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: STRONG_PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rate-limits repeated attempts per IP + email, with Retry-After', async () => {
    const limited = buildApp(config, prisma, {
      rateLimits: { ...DEFAULT_RATE_LIMITS, credentialAttempts: 3 },
    });
    const target = uniqueEmail('target');
    for (let i = 0; i < 3; i++) {
      const res = await request(limited)
        .post('/api/v1/auth/login')
        .send({ email: target, password: 'guess-number-' + i });
      expect(res.status).toBe(401);
    }
    const blocked = await request(limited)
      .post('/api/v1/auth/login')
      .send({ email: target, password: 'guess-number-4' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    // Another account from the same IP is not blocked.
    const other = await request(limited)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('other'), password: 'guess' });
    expect(other.status).toBe(401);
  });
});

describe('POST /auth/refresh', () => {
  it('rotates: returns a new access token and a NEW refresh cookie; the old token is revoked', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await refreshWith(app, refreshToken, ORIGIN);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ accessToken: expect.any(String) });
    const next = refreshTokenFrom(res)!;
    expect(next).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(next).not.toBe(refreshToken);

    const old = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(refreshToken) },
    });
    expect(old.revokedAt).not.toBeNull();

    const me = await request(app)
      .get('/api/v1/auth/me')
      .auth(res.body.accessToken, { type: 'bearer' });
    expect(me.status).toBe(200);
  });

  it('detects reuse of an old token and ends the whole login (theft detection)', async () => {
    const { refreshToken: first } = await registerUser(app);
    const rotated = await refreshWith(app, first, ORIGIN);
    const second = refreshTokenFrom(rotated)!;

    // Someone presents the already-used first token again…
    const reuse = await refreshWith(app, first, ORIGIN);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('UNAUTHENTICATED');
    expect(refreshCookieLine(reuse)).toMatch(/^tutor_rt=;/); // cookie cleared

    // …so even the newest token of that login stops working.
    const afterReuse = await refreshWith(app, second, ORIGIN);
    expect(afterReuse.status).toBe(401);
  });

  it('lets only ONE of two simultaneous refreshes with the same token succeed', async () => {
    const { refreshToken } = await registerUser(app);
    const results = await Promise.all([
      refreshWith(app, refreshToken, ORIGIN),
      refreshWith(app, refreshToken, ORIGIN),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('rejects an expired refresh token', async () => {
    const { refreshToken } = await registerUser(app);
    const eightDaysLater = buildApp(config, prisma, { now: () => new Date(Date.now() + 8 * DAY) });
    const res = await refreshWith(eightDaysLater, refreshToken, ORIGIN);
    expect(res.status).toBe(401);
  });

  it('rejects a missing or unknown cookie', async () => {
    expect((await refreshWith(app, undefined, ORIGIN)).status).toBe(401);
    expect((await refreshWith(app, 'made-up-token', ORIGIN)).status).toBe(401);
  });

  it('refuses requests from another origin, or without an Origin header (CSRF)', async () => {
    const { refreshToken } = await registerUser(app);
    const evil = await refreshWith(app, refreshToken, 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('FORBIDDEN');
    expect((await refreshWith(app, refreshToken, null)).status).toBe(403);

    // The token was not consumed by the refused requests.
    expect((await refreshWith(app, refreshToken, ORIGIN)).status).toBe(200);
  });

  it('ends the session of a deactivated account', async () => {
    const { refreshToken, userId } = await registerUser(app);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    expect((await refreshWith(app, refreshToken, ORIGIN)).status).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the login, clears the cookie, and the token no longer refreshes', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', `tutor_rt=${refreshToken}`);
    expect(res.status).toBe(204);
    expect(refreshCookieLine(res)).toMatch(/^tutor_rt=;/);
    expect((await refreshWith(app, refreshToken, ORIGIN)).status).toBe(401);
  });

  it('ends only that login: the same user on another device stays logged in', async () => {
    const { email, refreshToken: laptop } = await registerUser(app);
    const phoneLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: STRONG_PASSWORD });
    const phone = refreshTokenFrom(phoneLogin)!;

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', `tutor_rt=${laptop}`);
    expect((await refreshWith(app, phone, ORIGIN)).status).toBe(200);
  });

  it('succeeds without a cookie (nothing to end)', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set('Origin', ORIGIN);
    expect(res.status).toBe(204);
  });

  it('refuses another origin (CSRF)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });
});

describe('GET /auth/me', () => {
  it('returns the user, profile and onboarding state', async () => {
    const { accessToken, email, userId } = await registerUser(app);
    const res = await request(app).get('/api/v1/auth/me').auth(accessToken, { type: 'bearer' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: { id: userId, email, role: 'STUDENT' },
      profile: expect.objectContaining({ fullName: 'Asha Rao', timezone: 'Asia/Kolkata' }),
      onboardingCompleted: false,
    });
  });

  it('distinguishes an expired token (TOKEN_EXPIRED) from a missing one (UNAUTHENTICATED)', async () => {
    const { email } = await registerUser(app);
    const past = buildApp(config, prisma, { now: () => new Date(Date.now() - 20 * 60 * 1000) });
    const login = await request(past)
      .post('/api/v1/auth/login')
      .send({ email, password: STRONG_PASSWORD });

    const expired = await request(app)
      .get('/api/v1/auth/me')
      .auth(login.body.accessToken, { type: 'bearer' });
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('TOKEN_EXPIRED');

    const missing = await request(app).get('/api/v1/auth/me');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('treats a still-valid token of a deactivated account as logged out', async () => {
    const { accessToken, userId } = await registerUser(app);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    const res = await request(app).get('/api/v1/auth/me').auth(accessToken, { type: 'bearer' });
    expect(res.status).toBe(401);
  });
});
