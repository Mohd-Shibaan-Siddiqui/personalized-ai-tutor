// Contract tests: real responses must match the documented (generated) contract.
// If an endpoint returns a field the schema doesn't list, or a different type, this
// fails, so packages/contracts can't silently drift from what the server sends.
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { errorBodySchema } from '../../src/lib/errors.js';
import { createPrisma } from '../../src/lib/prisma.js';
import {
  accessTokenResponse,
  authSessionResponse,
  currentUserResponse,
} from '../../src/modules/auth/auth.schemas.js';
import { healthResponse } from '../../src/modules/health/health.routes.js';
import { profileResponse } from '../../src/modules/profile/profile.schemas.js';
import { buildOpenApiDocument } from '../../src/openapi/document.js';
import { buildApp, refreshTokenFrom, refreshWith, registerUser } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';
import { PROTECTED } from './protected-endpoints.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);
const bearer = { type: 'bearer' as const };

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

function expectMatches(schema: ZodType, body: unknown): void {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new Error(
      `Response does not match the contract:\n${JSON.stringify(result.error.issues, null, 2)}\n` +
        `Body: ${JSON.stringify(body)}`,
    );
  }
}

describe('success responses match their documented schemas', () => {
  it('health, register, login, refresh, me, profile get/put, onboarding', async () => {
    expectMatches(healthResponse, (await request(app).get('/health')).body);

    const reg = await registerUser(app);
    expectMatches(authSessionResponse, reg.res.body);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: reg.email, password: reg.password });
    expectMatches(authSessionResponse, login.body);

    const refreshed = await refreshWith(app, refreshTokenFrom(login), config.webOrigin);
    expectMatches(accessTokenResponse, refreshed.body);

    expectMatches(
      currentUserResponse,
      (await request(app).get('/api/v1/auth/me').auth(reg.accessToken, bearer)).body,
    );
    expectMatches(
      profileResponse,
      (await request(app).get('/api/v1/profile').auth(reg.accessToken, bearer)).body,
    );

    const put = await request(app).put('/api/v1/profile').auth(reg.accessToken, bearer).send({
      fullName: 'Asha Rao',
      institution: null,
      degreeProgram: 'B.Tech CSE',
      timezone: 'Asia/Kolkata',
      explanationLanguage: 'en',
      defaultExplanationLevel: 'BEGINNER',
      preferredSessionMinutes: 45,
      breakMinutes: 10,
      maxDailyStudyMinutes: 240,
    });
    expectMatches(profileResponse, put.body);

    const done = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(reg.accessToken, bearer);
    expectMatches(profileResponse, done.body);
  });
});

describe('error responses match the ErrorBody schema', () => {
  it.each([
    ['400 validation', () => request(app).post('/api/v1/auth/register').send({ email: 'x' })],
    ['401 unauthenticated', () => request(app).get('/api/v1/profile')],
    ['403 origin', () => request(app).post('/api/v1/auth/refresh')],
    ['404 not found', () => request(app).get('/nowhere')],
  ])('%s', async (_label, send) => {
    expectMatches(errorBodySchema, (await send()).body);
  });

  it('422 business rule', async () => {
    const { accessToken } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(accessToken, bearer);
    expect(res.status).toBe(422);
    expectMatches(errorBodySchema, res.body);
  });
});

describe('the OpenAPI document', () => {
  const document = buildOpenApiDocument();
  const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    Object.keys(item as object).map((method) => `${method.toUpperCase()} ${path}`),
  );

  it('documents exactly the endpoints the app serves', () => {
    expect(operations.sort()).toEqual(
      [
        'GET /health',
        'POST /api/v1/auth/register',
        'POST /api/v1/auth/login',
        'POST /api/v1/auth/refresh',
        'POST /api/v1/auth/logout',
        ...PROTECTED.map(({ method, path }) => `${method.toUpperCase()} ${path}`),
      ].sort(),
    );
  });

  it('no named schema is nullable as a whole (nullability belongs where it is used)', () => {
    const schemas = document.components?.schemas ?? {};
    const nullable = Object.entries(schemas)
      .filter(([, schema]) => {
        const type = (schema as { type?: unknown }).type;
        return Array.isArray(type) && type.includes('null');
      })
      .map(([name]) => name);
    expect(nullable).toEqual([]);
  });

  it('marks every protected endpoint as requiring the bearer token', () => {
    for (const { method, path } of PROTECTED) {
      const operation = (document.paths?.[path] as Record<string, { security?: unknown }>)[method];
      expect(operation?.security, `${method} ${path}`).toEqual([{ bearerAuth: [] }]);
    }
  });
});
