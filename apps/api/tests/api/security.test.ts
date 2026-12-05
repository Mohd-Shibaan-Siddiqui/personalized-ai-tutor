// Cross-cutting security checks (docs/api-documentation.md § 10, Phase 1 plan § 12).
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { createTokenService } from '../../src/modules/auth/token.service.js';
import {
  buildApp,
  refreshTokenFrom,
  refreshWith,
  registerUser,
  STRONG_PASSWORD,
} from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

/** Every endpoint that requires login. Add new ones here as they are built. */
const PROTECTED: { method: 'get' | 'put' | 'post'; path: string }[] = [
  { method: 'get', path: '/api/v1/auth/me' },
  { method: 'get', path: '/api/v1/profile' },
  { method: 'put', path: '/api/v1/profile' },
  { method: 'post', path: '/api/v1/profile/onboarding/complete' },
];

describe('protected endpoints', () => {
  const expiredToken = async (userId: string) => {
    const tokens = createTokenService({ secret: config.jwtSecret, accessTtlMinutes: 15 });
    return tokens.signAccessToken({ userId, role: 'STUDENT' }, new Date(Date.now() - 30 * 60_000));
  };

  it.each(PROTECTED)(
    '$method $path: 401 without a token, with a bad token, with an expired token',
    async ({ method, path }) => {
      const { userId } = await registerUser(app);
      const none = await request(app)[method](path);
      expect(none.status).toBe(401);
      expect(none.body.error.code).toBe('UNAUTHENTICATED');

      const bad = await request(app)[method](path).set('Authorization', 'Bearer not-a-real-token');
      expect(bad.status).toBe(401);

      const expired = await request(app)
        [method](path)
        .auth(await expiredToken(userId), { type: 'bearer' });
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe('TOKEN_EXPIRED');
    },
  );

  it('answers unknown API paths with 401 when logged out and 404 when logged in', async () => {
    const { accessToken } = await registerUser(app);
    expect((await request(app).get('/api/v1/nothing-here')).status).toBe(401);
    const res = await request(app)
      .get('/api/v1/nothing-here')
      .auth(accessToken, { type: 'bearer' });
    expect(res.status).toBe(404);
  });
});

describe('responses never contain secrets', () => {
  const FORBIDDEN_KEYS = ['password', 'passwordHash', 'tokenHash', 'refreshToken', 'familyId'];

  function keysOf(value: unknown, found: string[] = []): string[] {
    if (Array.isArray(value)) value.forEach((v) => keysOf(v, found));
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        found.push(key);
        keysOf(inner, found);
      }
    }
    return found;
  }

  it('across register, login, refresh, me and profile responses', async () => {
    const reg = await registerUser(app);
    const auth = { type: 'bearer' as const };
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: reg.email, password: STRONG_PASSWORD });
    const refreshed = await refreshWith(app, refreshTokenFrom(login), config.webOrigin);
    const bodies = [
      reg.res.body,
      login.body,
      refreshed.body,
      (await request(app).get('/api/v1/auth/me').auth(reg.accessToken, auth)).body,
      (await request(app).get('/api/v1/profile').auth(reg.accessToken, auth)).body,
    ];
    for (const body of bodies) {
      const keys = keysOf(body);
      for (const forbidden of FORBIDDEN_KEYS) expect(keys).not.toContain(forbidden);
      // The refresh token only ever travels in the httpOnly cookie, never in a body.
      expect(JSON.stringify(body)).not.toContain(reg.refreshToken);
      expect(JSON.stringify(body)).not.toContain(STRONG_PASSWORD);
    }
  });
});
