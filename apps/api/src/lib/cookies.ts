// The refresh-token cookie (docs/api-documentation.md § 3.1).
// httpOnly: page JavaScript can't read it, so an XSS bug can't steal it.
// SameSite=Strict + Path=/api/v1/auth: the browser only sends it to the auth endpoints,
// and never on requests started by another site.
// Secure: HTTPS only. Browsers make an exception for http://localhost during development.
import type { Request, Response } from 'express';

export const REFRESH_COOKIE = 'tutor_rt';
const COOKIE_PATH = '/api/v1/auth';

const baseOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: COOKIE_PATH,
} as const;

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, token, { ...baseOptions, expires: expiresAt });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, baseOptions);
}

/** Reads one cookie from the Cookie header (Express doesn't parse cookies itself). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
