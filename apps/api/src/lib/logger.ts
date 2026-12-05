// Structured JSON logging with pino. Secrets are replaced by "[Redacted]" before
// anything is written, so tokens, cookies and passwords never reach a log file.
import { pino, type DestinationStream, type Logger } from 'pino';
import type { Config } from '../config/env.js';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  '*.password',
  'passwordHash',
  '*.passwordHash',
  'accessToken',
  '*.accessToken',
  'refreshToken',
  '*.refreshToken',
  'tokenHash',
  '*.tokenHash',
];

export function createLogger(
  config: Pick<Config, 'logLevel' | 'nodeEnv'>,
  destination?: DestinationStream,
): Logger {
  const options = {
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
  };
  if (destination) return pino(options, destination);
  // Human-readable colored output while developing; plain JSON everywhere else.
  if (config.nodeEnv === 'development') {
    return pino({ ...options, transport: { target: 'pino-pretty', options: { colorize: true } } });
  }
  return pino(options);
}

export type { Logger };
