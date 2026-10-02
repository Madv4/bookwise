import { describe, expect, it } from 'vitest';
import { readEnv } from './env.js';
import { publicError, ConflictError } from './errors.js';
import { slugSchema, hoursInputSchema } from './schemas.js';
import { localDayRange, wallTimeInstants } from './time.js';
describe('foundation contracts', () => {
  it('runs with local defaults and rejects development keys in production', () => {
    expect(readEnv({}).API_PORT).toBe(4000);
    expect(() => readEnv({ NODE_ENV: 'production' })).toThrow();
    expect(() => readEnv({ API_PORT: '-1' })).toThrow();
  });
  it('does not expose internal errors', () => {
    expect(publicError(new Error('postgres password leaked'), 'r').body.error.message).toBe(
      'Something went wrong',
    );
    expect(publicError(new ConflictError('SLOT_TAKEN'), 'r').status).toBe(409);
  });
  it('rejects reserved and malformed slugs', () => {
    for (const slug of ['admin', 'api', 'app', 'b', '../abc', 'two--words'])
      expect(slugSchema.safeParse(slug).success).toBe(false);
    expect(slugSchema.parse('lotus-clinic')).toBe('lotus-clinic');
  });
  it('rejects reversed shifts', () =>
    expect(
      hoursInputSchema.safeParse({
        staffProfileId: '00000000-0000-4000-8000-000000000001',
        weekday: 1,
        startTime: '18:00',
        endTime: '09:00',
      }).success,
    ).toBe(false));
});
describe('DST boundaries', () => {
  it.each([
    ['Europe/London', '2026-03-29', '01:30'],
    ['America/New_York', '2026-03-08', '02:30'],
  ])('omits nonexistent times in %s', (zone, date, time) =>
    expect(wallTimeInstants(date, time, zone)).toEqual([]),
  );
  it.each([
    ['Europe/London', '2026-10-25', '01:30'],
    ['America/New_York', '2026-11-01', '01:30'],
  ])('preserves repeated times in %s', (zone, date, time) =>
    expect(wallTimeInstants(date, time, zone)).toHaveLength(2),
  );
  it('handles Kolkata without DST', () =>
    expect(wallTimeInstants('2026-10-01', '09:00', 'Asia/Kolkata')[0]?.toISOString()).toBe(
      '2026-10-01T03:30:00.000Z',
    ));
  it('uses calendar days rather than 24 hours', () => {
    const { start, end } = localDayRange('2026-03-29', 'Europe/London');
    expect((+end - +start) / 3600000).toBe(23);
  });
});
