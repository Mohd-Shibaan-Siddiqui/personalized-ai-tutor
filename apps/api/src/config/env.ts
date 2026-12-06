// Configuration is read once from environment variables and validated with Zod.
// A missing or invalid value stops the server at startup with a clear message,
// instead of failing later in the middle of a request.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** The repository's storage/ folder (git-ignored). This file is at apps/api/{src,dist}/config,
 * so the repository root is four levels up, both when run from source and when built. */
const DEFAULT_STORAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../storage');

const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'] as const;

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection URL');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  WEB_ORIGIN: z.url().default('http://localhost:5173'),
  DATABASE_URL: postgresUrl,
  // Signs access tokens (HS256). Must be long and random: `npm run setup:env` generates one.
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters (use npm run setup:env)'),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  // bcrypt work factor. 12 in real use; tests lower it to keep them fast.
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  // The internal Python AI service (localhost only) and the secret both sides share.
  AI_SERVICE_URL: z.url().default('http://127.0.0.1:8000'),
  AI_INTERNAL_TOKEN: z.string().min(32, 'must be at least 32 characters (use npm run setup:env)'),
  // Uploaded files. Node writes; the AI service only reads (same folder in services/ai/.env).
  STORAGE_DIR: z.string().min(1).optional(),
});

export type Config = {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  webOrigin: string;
  databaseUrl: string;
  jwtSecret: string;
  accessTokenTtlMinutes: number;
  refreshTokenTtlDays: number;
  bcryptCost: number;
  aiServiceUrl: string;
  aiInternalToken: string;
  /** Absolute path of the upload folder. */
  storageDir: string;
};

/** Validates an environment object (pure: easy to test with fake values). */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && e.BCRYPT_COST < 12) {
    throw new Error(
      'Invalid environment configuration:\n  - BCRYPT_COST: must be ≥ 12 in production',
    );
  }
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    webOrigin: e.WEB_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    jwtSecret: e.JWT_SECRET,
    accessTokenTtlMinutes: e.ACCESS_TOKEN_TTL_MINUTES,
    refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
    bcryptCost: e.BCRYPT_COST,
    aiServiceUrl: e.AI_SERVICE_URL,
    aiInternalToken: e.AI_INTERNAL_TOKEN,
    storageDir: resolve(e.STORAGE_DIR ?? DEFAULT_STORAGE_DIR),
  };
}
