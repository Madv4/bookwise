import { expect, it } from 'vitest';
import { scheduleInputSchema } from './setup.js';
const staffProfileId = '00000000-0000-4000-8000-000000000001';
const shift = (startTime: string, endTime: string) => ({ weekday: 1, startTime, endTime });
it('accepts split shifts and contained breaks', () => {
  expect(
    scheduleInputSchema.safeParse({
      staffProfileId,
      hours: [shift('09:00', '12:00'), shift('13:00', '17:00')],
      breaks: [shift('10:00', '10:15')],
    }).success,
  ).toBe(true);
});
it('rejects overlapping shifts and out-of-hours breaks', () => {
  expect(
    scheduleInputSchema.safeParse({
      staffProfileId,
      hours: [shift('09:00', '12:00'), shift('11:00', '17:00')],
      breaks: [],
    }).success,
  ).toBe(false);
  expect(
    scheduleInputSchema.safeParse({
      staffProfileId,
      hours: [shift('09:00', '12:00')],
      breaks: [shift('08:00', '08:15')],
    }).success,
  ).toBe(false);
});
