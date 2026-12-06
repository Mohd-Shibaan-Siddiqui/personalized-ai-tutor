import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { createTokenService, generateRefreshToken, hashRefreshToken } from './token.service.js';

const secret = 's'.repeat(40);
const tokens = createTokenService({ secret, accessTtlMinutes: 15 });
const claims = { userId: '7d1f6a2e-5d0a-4c7b-9f43-1c2d3e4f5a6b', role: 'STUDENT' as const };

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

async function expectRejected(token: string, code: string) {
  await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code });
}

describe('access tokens', () => {
  it('round-trips user ID and role', async () => {
    const token = await tokens.signAccessToken(claims);
    expect(await tokens.verifyAccessToken(token)).toEqual(claims);
  });

  it('contains no personal data beyond the ID and role', async () => {
    const token = await tokens.signAccessToken(claims);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'role', 'sub']);
    expect(payload.exp - payload.iat).toBe(15 * 60);
  });

  it('reports an expired token as TOKEN_EXPIRED (the client should refresh)', async () => {
    const token = await tokens.signAccessToken(claims, new Date(Date.now() - 16 * 60 * 1000));
    await expectRejected(token, 'TOKEN_EXPIRED');
  });

  it('rejects a token signed with another secret', async () => {
    const other = createTokenService({ secret: 'x'.repeat(40), accessTtlMinutes: 15 });
    await expectRejected(await other.signAccessToken(claims), 'UNAUTHENTICATED');
  });

  it('rejects a tampered token (role changed to ADMIN)', async () => {
    const [header, payload, signature] = (await tokens.signAccessToken(claims)).split('.');
    const decoded = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    const forged = b64({ ...decoded, role: 'ADMIN' });
    await expectRejected(`${header}.${forged}.${signature}`, 'UNAUTHENTICATED');
  });

  it('rejects an unsigned token ("alg": "none")', async () => {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      sub: claims.userId,
      role: 'ADMIN',
      iss: 'ai-tutor-api',
      aud: 'ai-tutor-web',
      iat: now,
      exp: now + 600,
    })}.`;
    await expectRejected(unsigned, 'UNAUTHENTICATED');
  });

  it('rejects a correctly signed token meant for another audience', async () => {
    const key = new TextEncoder().encode(secret);
    const token = await new SignJWT({ role: 'STUDENT' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.userId)
      .setIssuer('ai-tutor-api')
      .setAudience('some-other-app')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key);
    await expectRejected(token, 'UNAUTHENTICATED');
  });

  it('rejects garbage', async () => {
    await expectRejected('not.a.jwt', 'UNAUTHENTICATED');
  });
});

describe('refresh tokens', () => {
  it('are long, random and URL-safe', () => {
    const a = generateRefreshToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateRefreshToken()).not.toBe(a);
  });

  it('are stored as a 64-character SHA-256 hex hash', () => {
    const hash = hashRefreshToken('abc');
    expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
