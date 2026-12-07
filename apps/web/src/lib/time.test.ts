import { describe, expect, it } from 'vitest';
import { currentAcademicYear, formatDateTime, utcToZoned, zonedToUtc } from './time';

describe('time zone conversion', () => {
  it('converts wall time in the student zone to UTC and back', () => {
    expect(zonedToUtc('2026-12-01', '10:00', 'Asia/Kolkata')).toBe('2026-12-01T04:30:00.000Z');
    expect(zonedToUtc('2026-12-01', '02:00', 'Asia/Kolkata')).toBe('2026-11-30T20:30:00.000Z');
    expect(utcToZoned('2026-11-30T20:30:00.000Z', 'Asia/Kolkata')).toEqual({
      date: '2026-12-01',
      time: '02:00',
    });
  });

  it("uses the student's zone, whatever the browser's zone is", () => {
    expect(zonedToUtc('2026-12-01', '10:00', 'UTC')).toBe('2026-12-01T10:00:00.000Z');
    expect(zonedToUtc('2026-12-01', '10:00', 'America/New_York')).toBe('2026-12-01T15:00:00.000Z');
  });

  it('handles both sides of a daylight-saving change', () => {
    // New York switches to summer time on 8 March 2026 at 02:00.
    expect(zonedToUtc('2026-03-07', '10:00', 'America/New_York')).toBe('2026-03-07T15:00:00.000Z');
    expect(zonedToUtc('2026-03-09', '10:00', 'America/New_York')).toBe('2026-03-09T14:00:00.000Z');
    expect(utcToZoned('2026-03-09T14:00:00.000Z', 'America/New_York').time).toBe('10:00');
  });

  it('formats in the student zone', () => {
    expect(formatDateTime('2026-12-01T04:30:00.000Z', 'Asia/Kolkata')).toMatch(
      /1 Dec,? 2026, 10:00/,
    );
  });
});

describe('currentAcademicYear', () => {
  it('starts in July', () => {
    expect(currentAcademicYear(new Date(2026, 11, 6))).toBe('2026-27');
    expect(currentAcademicYear(new Date(2027, 2, 1))).toBe('2026-27');
    expect(currentAcademicYear(new Date(2026, 6, 1))).toBe('2026-27');
    expect(currentAcademicYear(new Date(2099, 6, 1))).toBe('2099-00');
  });
});
