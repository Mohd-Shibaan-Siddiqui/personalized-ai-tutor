import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { readCookie } from './cookies.js';

const req = (cookie?: string) => ({ headers: cookie ? { cookie } : {} }) as unknown as Request;

describe('readCookie', () => {
  it('finds a cookie among several', () => {
    expect(readCookie(req('a=1; tutor_rt=abc-123; b=2'), 'tutor_rt')).toBe('abc-123');
  });

  it('does not match a cookie whose name only ends with the name', () => {
    expect(readCookie(req('evil_tutor_rt=x'), 'tutor_rt')).toBeUndefined();
  });

  it('returns undefined when absent, and for malformed encoding', () => {
    expect(readCookie(req(), 'tutor_rt')).toBeUndefined();
    expect(readCookie(req('tutor_rt=%E0%A4%A'), 'tutor_rt')).toBeUndefined();
  });
});
