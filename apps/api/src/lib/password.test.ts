import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

// Cost 4 keeps the tests fast; the algorithm is the same as with cost 12.
const COST = 4;

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery', COST);
    expect(hash).toMatch(/^\$2[aby]\$04\$/);
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('correct-horse-batterY', hash)).toBe(false);
  });

  it('salts every hash (same password, different hashes)', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same-password', COST),
      hashPassword('same-password', COST),
    ]);
    expect(a).not.toBe(b);
  });

  it('still sees the last character of a multi-byte password near bcrypt’s 72-byte limit', async () => {
    // 'é' is 2 bytes in UTF-8, so 35 of them is 70 bytes; changing the last one still matters.
    const password = 'é'.repeat(35);
    const hash = await hashPassword(password, COST);
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword('é'.repeat(34) + 'e', hash)).toBe(false);
  });

  it('uses the default cost of 12 when none is given', async () => {
    expect(await hashPassword('x'.repeat(10))).toMatch(/^\$2[aby]\$12\$/);
  });
});
