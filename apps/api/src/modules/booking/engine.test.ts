import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  chooseStaff,
  getSlotsForDate,
  overlaps,
  subtract,
  transition,
  type StaffAvailability,
  type AvailabilityRules,
} from './engine.js';
const now = new Date('2026-10-05T00:00:00Z');
const rules: AvailabilityRules = {
  timezone: 'Asia/Kolkata',
  slotIntervalMinutes: 15,
  bookingLeadTimeMinutes: 0,
  maxAdvanceBookingDays: 60,
};
const staff: StaffAvailability = {
  id: 'a',
  durationMinutes: 30,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  priceMinor: 100,
  hours: [
    { weekday: 1, startTime: '09:00', endTime: '12:00' },
    { weekday: 1, startTime: '13:00', endTime: '17:00' },
  ],
  breaks: [{ weekday: 1, startTime: '10:00', endTime: '10:30' }],
  timeOff: [],
  busy: [],
};
const interval = (start: string, end: string) => ({ start: +new Date(start), end: +new Date(end) });
const slots = (
  overrides: Partial<StaffAvailability> = {},
  ruleOverrides: Partial<AvailabilityRules> = {},
  clock = now,
) =>
  getSlotsForDate('2026-10-05', { ...staff, ...overrides }, { ...rules, ...ruleOverrides }, clock);
describe('availability intervals', () => {
  it('permits adjacency and removes overlaps', () => {
    expect(overlaps({ start: 0, end: 30 }, { start: 30, end: 60 })).toBe(false);
    expect(subtract([{ start: 0, end: 60 }], [{ start: 20, end: 40 }])).toEqual([
      { start: 0, end: 20 },
      { start: 40, end: 60 },
    ]);
  });
  it('excludes breaks and split-shift gaps', () => {
    const result = slots();
    expect(result.some((slot) => slot.startsAt === '2026-10-05T04:30:00.000Z')).toBe(false);
    expect(result.some((slot) => slot.startsAt === '2026-10-05T06:30:00.000Z')).toBe(false);
    expect(result.some((slot) => slot.startsAt === '2026-10-05T05:00:00.000Z')).toBe(true);
  });
  it('requires buffers to fit in the working window', () => {
    const result = slots({ bufferBeforeMinutes: 15, bufferAfterMinutes: 15 });
    expect(result[0]?.startsAt).toBe('2026-10-05T03:45:00.000Z');
    for (const slot of result)
      expect(+new Date(slot.blockEndsAt) - +new Date(slot.blockStartsAt)).toBe(60 * 60000);
  });
  it('subtracts appointments and business-wide holidays', () => {
    const busy = [interval('2026-10-05T03:30Z', '2026-10-05T04:00Z')];
    expect(slots({ busy })[0]?.startsAt).toBe('2026-10-05T04:00:00.000Z');
    expect(slots({ timeOff: [interval('2026-10-04T18:30Z', '2026-10-05T18:30Z')] })).toEqual([]);
  });
  it('applies notice and advance limits', () => {
    expect(
      slots({}, { bookingLeadTimeMinutes: 60 }, new Date('2026-10-05T03:30Z'))[0]?.startsAt,
    ).toBe('2026-10-05T05:00:00.000Z');
    expect(slots({}, { maxAdvanceBookingDays: 1 }, new Date('2026-10-01T00:00Z'))).toEqual([]);
  });
  it('uses effective staff duration and price', () => {
    const result = slots({ durationMinutes: 60, priceMinor: 250 });
    expect(result[0]?.priceMinor).toBe(250);
    expect(result[0]?.endsAt).toBe('2026-10-05T04:30:00.000Z');
  });
  it('selects least busy staff, with deterministic rotation for ties', () => {
    const candidateA = slots()[0]!;
    const candidateB = { ...candidateA, staffProfileId: 'b' };
    const staffB = { ...staff, id: 'b' };
    expect(chooseStaff([candidateA, candidateB], [staff, staffB], 1).staffProfileId).toBe('b');
    expect(
      chooseStaff([candidateA, candidateB], [{ ...staff, busy: [{ start: 0, end: 1 }] }, staffB], 0)
        .staffProfileId,
    ).toBe('b');
  });
});
describe('DST', () => {
  it.each([
    ['Europe/London', '2026-03-29', 6],
    ['America/New_York', '2026-03-08', 6],
    ['Europe/London', '2026-10-25', 10],
    ['America/New_York', '2026-11-01', 10],
  ] as const)('%s %s retains the correct real-time capacity', (timezone, date, count) => {
    const result = getSlotsForDate(
      date,
      {
        ...staff,
        durationMinutes: 30,
        hours: [{ weekday: 0, startTime: '00:00', endTime: '04:00' }],
        breaks: [],
      },
      { ...rules, timezone, slotIntervalMinutes: 30, maxAdvanceBookingDays: 365 },
      new Date('2026-01-01T00:00Z'),
    );
    expect(result).toHaveLength(count);
    expect(new Set(result.map((slot) => slot.startsAt)).size).toBe(count);
  });
});
it('never offers a conflicting slot through random booking sequences', () => {
  fc.assert(
    fc.property(fc.array(fc.nat(), { maxLength: 30 }), (choices) => {
      const busy: { start: number; end: number }[] = [];
      for (const choice of choices) {
        const available = slots({ busy });
        if (!available.length) break;
        const selected = available[choice % available.length]!;
        const next = {
          start: +new Date(selected.blockStartsAt),
          end: +new Date(selected.blockEndsAt),
        };
        expect(busy.every((existing) => !overlaps(existing, next))).toBe(true);
        busy.push(next);
      }
    }),
    { numRuns: 100 },
  );
}, 20000);
it('rejects illegal state changes and terminal-state changes', () => {
  expect(transition('PENDING', 'CONFIRMED')).toBe('CONFIRMED');
  expect(transition('CONFIRMED', 'COMPLETED')).toBe('COMPLETED');
  expect(() => transition('PENDING', 'COMPLETED')).toThrow();
  expect(() => transition('CANCELLED', 'CONFIRMED')).toThrow();
});
