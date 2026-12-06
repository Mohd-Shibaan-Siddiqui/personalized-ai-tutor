import { describe, expect, it, vi } from 'vitest';
import { currentTimeZoneName, detectTimeZone, timeZoneOptions } from './profile';

/** Makes the browser report `zone` as its time zone, the way Chrome/Edge do in India. */
function browserZone(zone: string): void {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...real.call(this), timeZone: zone };
  });
}

describe('time zones', () => {
  it('maps old names that Chromium still reports to the current IANA name', () => {
    expect(currentTimeZoneName('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(currentTimeZoneName('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(currentTimeZoneName('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(currentTimeZoneName('UTC')).toBe('UTC');
  });

  it('detects the current name even when the browser reports the old one', () => {
    browserZone('Asia/Calcutta');
    expect(detectTimeZone()).toBe('Asia/Kolkata');
  });

  it('lists each zone once, under its current name', () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue(['Asia/Calcutta', 'Europe/Kiev', 'UTC']);
    expect(timeZoneOptions()).toEqual(['Asia/Kolkata', 'Europe/Kyiv', 'UTC']);
    // A detected zone that's already listed isn't added twice.
    expect(timeZoneOptions('Asia/Kolkata')).toEqual(['Asia/Kolkata', 'Europe/Kyiv', 'UTC']);
  });

  it('keeps a saved profile value as it is, so the form still shows it', () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue(['Asia/Calcutta', 'UTC']);
    expect(timeZoneOptions(undefined, 'Asia/Calcutta')).toEqual([
      'Asia/Calcutta',
      'Asia/Kolkata',
      'UTC',
    ]);
  });
});
