import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function captureLogs() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const logger = createLogger({ logLevel: 'info', nodeEnv: 'test' }, stream);
  return { logger, output: () => lines.join('') };
}

describe('logger redaction', () => {
  it('never writes credentials, cookies or tokens', () => {
    const { logger, output } = captureLogs();
    logger.info(
      {
        req: { headers: { authorization: 'Bearer secret-jwt', cookie: 'rt=secret-cookie' } },
        res: { headers: { 'set-cookie': 'rt=secret-new-cookie' } },
        password: 'secret-password',
        body: { password: 'secret-nested', refreshToken: 'secret-rt' },
        user: { passwordHash: 'secret-hash', email: 'a@b.c' },
        accessToken: 'secret-access',
      },
      'request',
    );
    const text = output();
    expect(text).not.toMatch(/secret-/);
    expect(text).toContain('[Redacted]');
    // Non-sensitive fields are still logged.
    expect(text).toContain('a@b.c');
  });
});
