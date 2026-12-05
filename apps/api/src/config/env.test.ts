import { describe, expect, it } from 'vitest';
import { loadConfig } from './env.js';

const valid = { DATABASE_URL: 'postgresql://user:pw@localhost:5433/db' };

describe('loadConfig', () => {
  it('applies defaults for optional values', () => {
    const config = loadConfig(valid);
    expect(config).toEqual({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      webOrigin: 'http://localhost:5173',
      databaseUrl: valid.DATABASE_URL,
    });
  });

  it('converts PORT from a string', () => {
    expect(loadConfig({ ...valid, PORT: '4100' }).port).toBe(4100);
  });

  it('lists every invalid variable in one readable error', () => {
    const attempt = () => loadConfig({ PORT: 'abc', LOG_LEVEL: 'loud' });
    expect(attempt).toThrow(/Invalid environment configuration/);
    expect(attempt).toThrow(/DATABASE_URL/);
    expect(attempt).toThrow(/PORT/);
    expect(attempt).toThrow(/LOG_LEVEL/);
  });

  it('rejects a DATABASE_URL that is not a PostgreSQL URL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x@y/z' })).toThrow(/postgresql:\/\//);
  });
});
