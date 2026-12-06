// HTTP-level tests of the shared foundation: health, request IDs, security headers,
// the standard error format and body validation.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { silentLogger, stubAiClient, testConfig } from '../tests/helpers.js';
import { createApp } from './app.js';
import { AppError } from './lib/errors.js';
import { createPrisma } from './lib/prisma.js';
import { validateBody } from './middleware/validate.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);

const app = createApp(
  { config, logger: silentLogger, prisma, ai: stubAiClient() },
  {
    registerTestRoutes({ publicApi: router }) {
      router.post(
        '/echo',
        validateBody(z.strictObject({ email: z.email(), age: z.number().int().min(16) })),
        (req, res) => {
          res.json(req.body);
        },
      );
      router.get('/conflict', () => {
        throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.');
      });
      router.get('/rate-limited', () => {
        throw new AppError('RATE_LIMITED', 'Too many attempts.', {
          headers: { 'Retry-After': '30' },
        });
      });
      router.get('/boom', () => {
        throw new Error('database password is hunter2');
      });
      router.get('/async-boom', async () => {
        await Promise.resolve();
        throw new Error('async failure with internal detail');
      });
    },
  },
);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /health', () => {
  it('reports ok when the database and the AI service are reachable', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok', ai: 'ok' });
  });

  it('AI service down: degraded but still 200 (non-AI features keep working)', async () => {
    const noAi = createApp({
      config,
      logger: silentLogger,
      prisma,
      ai: stubAiClient('unavailable'),
    });
    const res = await request(noAi).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'ok', ai: 'unavailable' });
  });

  it('reports degraded with 503 when the database is unreachable', async () => {
    const deadPrisma = createPrisma('postgresql://nobody:nothing@127.0.0.1:1/none');
    const deadApp = createApp({
      config,
      logger: silentLogger,
      prisma: deadPrisma,
      ai: stubAiClient(),
    });
    const res = await request(deadApp).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'unavailable' });
    await deadPrisma.$disconnect();
  });
});

describe('request IDs and security headers', () => {
  it('generates a UUID request ID when none is sent', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('reuses a safe incoming request ID', async () => {
    const res = await request(app).get('/health').set('X-Request-Id', 'web-1234abcd');
    expect(res.headers['x-request-id']).toBe('web-1234abcd');
  });

  it('replaces an unsafe incoming request ID', async () => {
    const res = await request(app).get('/health').set('X-Request-Id', 'bad id\twith <html>');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('sends security headers and hides the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('error format', () => {
  it('answers unknown routes with 404 NOT_FOUND in the standard body', async () => {
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('maps AppError to its status and code', async () => {
    const res = await request(app).get('/api/v1/conflict');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('sends extra headers such as Retry-After', async () => {
    const res = await request(app).get('/api/v1/rate-limited');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
  });

  it.each(['/api/v1/boom', '/api/v1/async-boom'])(
    'hides internal details of unexpected errors (%s)',
    async (path) => {
      const res = await request(app).get(path);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL');
      expect(res.body.error.message).toBe('Something went wrong. Please try again.');
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|internal detail|stack/);
    },
  );

  it('rejects malformed JSON with 400 VALIDATION_FAILED', async () => {
    const res = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects bodies over the size limit with 413', async () => {
    const res = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.co', age: 20, padding: 'x'.repeat(150_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('validateBody', () => {
  it('lists every invalid field', async () => {
    const res = await request(app).post('/api/v1/echo').send({ email: 'not-an-email', age: 12 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['age', 'email']);
  });

  it('passes the parsed body on', async () => {
    const res = await request(app).post('/api/v1/echo').send({ email: 'a@b.co', age: 20 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'a@b.co', age: 20 });
  });

  it('rejects unknown fields with strict schemas (security checklist)', async () => {
    const res = await request(app)
      .post('/api/v1/echo')
      .send({ email: 'a@b.co', age: 20, isAdmin: true });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toMatch(/isAdmin/);
  });
});
