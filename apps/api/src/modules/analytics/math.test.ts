import { expect, it } from 'vitest';
import { reportFilterSchema, reportPreset } from '@bookwise/shared';
import { reportRange, utilization } from './math.js';
it('uses local calendar days and a same-length previous period across DST', () => {
  const spring = reportRange('2026-03-08', '2026-03-08', 'America/New_York');
  expect((+spring.end - +spring.start) / 3600000).toBe(23);
  expect(spring.previous).toEqual({ from: '2026-03-07', to: '2026-03-07' });
  const fall = reportRange('2026-10-25', '2026-10-25', 'Europe/London');
  expect((+fall.end - +fall.start) / 3600000).toBe(25);
  expect(reportPreset('month', 'Asia/Kolkata', new Date('2026-01-31T20:00:00Z'))).toEqual({
    from: '2026-02-01',
    to: '2026-02-01',
  });
});
it('counts repeated wall time once per actual UTC minute and subtracts overlapping time off', () => {
  const result = utilization(
    ['2026-10-25'],
    'Europe/London',
    [{ weekday: 0, startTime: '00:00', endTime: '03:00' }],
    [],
    [
      { start: Date.parse('2026-10-25T00:00Z'), end: Date.parse('2026-10-25T00:30Z') },
      { start: Date.parse('2026-10-25T00:15Z'), end: Date.parse('2026-10-25T00:45Z') },
    ],
    [{ start: Date.parse('2026-10-25T01:00Z'), end: Date.parse('2026-10-25T02:00Z') }],
  );
  expect(result.availableMinutes).toBe(195);
  expect(result.bookedMinutes).toBe(60);
  expect(result.percent).toBeCloseTo((60 / 195) * 100);
  expect(utilization([], 'UTC', [], [], [], []).percent).toBeNull();
});
it('rejects inverted, oversized and injected report filters', () => {
  for (const input of [
    { from: '2026-02-01', to: '2026-01-01' },
    { from: '2025-01-01', to: '2026-01-02' },
    { from: '2026-01-01', to: '2026-01-01', tenantId: 'foreign' },
  ])
    expect(reportFilterSchema.safeParse(input).success).toBe(false);
});
