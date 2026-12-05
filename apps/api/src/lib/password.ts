// Password hashing with bcrypt (docs/api-documentation.md § 7.1).
// Cost 12 ≈ 250 ms per hash on a laptop: slow enough to make guessing expensive,
// fast enough for logins. bcrypt only uses the first 72 BYTES of a password, which is
// why the API limits passwords to 64 characters (multi-byte characters stay under 72).
import bcrypt from 'bcrypt';

export const BCRYPT_COST = 12;

export function hashPassword(password: string, cost: number = BCRYPT_COST): Promise<string> {
  return bcrypt.hash(password, cost);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
