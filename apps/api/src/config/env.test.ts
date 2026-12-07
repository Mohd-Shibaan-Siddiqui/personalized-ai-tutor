import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:pw@localhost:5433/db',
  JWT_SECRET: 'x'.repeat(32),
  AI_INTERNAL_TOKEN: 'y'.repeat(32),
};

describe('loadConfig', () => {
  it('applies defaults for optional values', () => {
    const config = loadConfig(valid);
    expect(config).toEqual({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      webOrigin: 'http://localhost:5173',
      databaseUrl: valid.DATABASE_URL,
      jwtSecret: valid.JWT_SECRET,
      accessTokenTtlMinutes: 15,
      refreshTokenTtlDays: 7,
      bcryptCost: 12,
      aiServiceUrl: 'http://127.0.0.1:8000',
      aiInternalToken: valid.AI_INTERNAL_TOKEN,
      storageDir: expect.stringMatching(/storage$/), // exact path: next test
    });
  });

  it('defaults STORAGE_DIR to the repository storage/ folder, and resolves a given one', () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
    expect(loadConfig(valid).storageDir).toBe(join(repoRoot, 'storage'));
    expect(loadConfig({ ...valid, STORAGE_DIR: 'uploads' }).storageDir).toBe(resolve('uploads'));
  });

  it('requires a long AI internal token', () => {
    expect(() => loadConfig({ ...valid, AI_INTERNAL_TOKEN: 'short' })).toThrow(/AI_INTERNAL_TOKEN/);
    expect(() => loadConfig({ ...valid, AI_INTERNAL_TOKEN: undefined })).toThrow(
      /AI_INTERNAL_TOKEN/,
    );
  });

  it('converts numbers from strings', () => {
    const config = loadConfig({ ...valid, PORT: '4100', BCRYPT_COST: '4' });
    expect(config.port).toBe(4100);
    expect(config.bcryptCost).toBe(4);
  });

  it('lists every invalid variable in one readable error', () => {
    const attempt = () => loadConfig({ PORT: 'abc', LOG_LEVEL: 'loud' });
    expect(attempt).toThrow(/Invalid environment configuration/);
    expect(attempt).toThrow(/DATABASE_URL/);
    expect(attempt).toThrow(/JWT_SECRET/);
    expect(attempt).toThrow(/AI_INTERNAL_TOKEN/);
    expect(attempt).toThrow(/PORT/);
    expect(attempt).toThrow(/LOG_LEVEL/);
  });

  it('rejects a DATABASE_URL that is not a PostgreSQL URL', () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: 'mysql://x@y/z' })).toThrow(
      /postgresql:\/\//,
    );
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadConfig({ ...valid, JWT_SECRET: 'too-short' })).toThrow(/JWT_SECRET/);
  });

  it('refuses a weak bcrypt cost in production', () => {
    expect(() => loadConfig({ ...valid, NODE_ENV: 'production', BCRYPT_COST: '4' })).toThrow(
      /BCRYPT_COST/,
    );
  });
});
