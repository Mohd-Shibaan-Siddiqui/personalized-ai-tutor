// Dates and times in the STUDENT'S time zone (profile.timezone), not the browser's.
// The API stores instants in UTC (api-documentation § 2); forms show and accept wall-clock
// time in the student's zone. The browser's Intl API can format an instant in any zone,
// but has no "wall time in zone → instant" function, so zonedToUtc() derives it.

const partsFormatter = (zone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** The wall-clock fields of an instant in `zone`. */
function wallClock(utcMs: number, zone: string) {
  const parts = partsFormatter(zone).formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** How far `zone` is ahead of UTC at that instant, in ms (Kolkata: +5:30). */
function zoneOffset(utcMs: number, zone: string): number {
  const w = wallClock(utcMs, zone);
  const asIfUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asIfUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * "2026-12-01" + "10:00" on the wall clock in `zone` → the UTC instant as ISO-8601.
 * Guess with the offset at the wall time read as UTC, then correct once with the offset
 * at the guessed instant: that settles it even on a day the clocks change (DST).
 */
export function zonedToUtc(date: string, time: string, zone: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const guess = wall - zoneOffset(wall, zone);
  return new Date(wall - zoneOffset(guess, zone)).toISOString();
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A UTC instant → { date: "YYYY-MM-DD", time: "HH:mm" } on the wall clock in `zone`. */
export function utcToZoned(iso: string, zone: string): { date: string; time: string } {
  const w = wallClock(Date.parse(iso), zone);
  return {
    date: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
    time: `${pad(w.hour)}:${pad(w.minute)}`,
  };
}

/** "Tue, 1 Dec, 2026, 10:00" in the student's zone. */
export function formatDateTime(iso: string, zone: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/** "2026-27" from July 2026 to June 2027 (the usual Indian academic year). */
export function currentAcademicYear(now = new Date()): string {
  const start = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${pad((start + 1) % 100)}`;
}
