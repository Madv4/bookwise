import { DateTime } from 'luxon';
import { wallTimeInstants, ConflictError, ValidationError } from '@bookwise/shared';
export interface Interval {
  start: number;
  end: number;
}
export interface Shift {
  weekday: number;
  startTime: string;
  endTime: string;
}
export interface StaffAvailability {
  id: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  priceMinor: number;
  hours: Shift[];
  breaks: Shift[];
  timeOff: Interval[];
  busy: Interval[];
}
export interface AvailabilityRules {
  timezone: string;
  slotIntervalMinutes: number;
  bookingLeadTimeMinutes: number;
  maxAdvanceBookingDays: number;
}
export interface Slot {
  startsAt: string;
  endsAt: string;
  blockStartsAt: string;
  blockEndsAt: string;
  staffProfileId: string;
  priceMinor: number;
  durationMinutes: number;
  localDate: string;
}
export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
export function subtract(windows: Interval[], occupied: Interval[]): Interval[] {
  return occupied.reduce(
    (free, block) =>
      free.flatMap((window) =>
        !overlaps(window, block)
          ? [window]
          : [
              ...(window.start < block.start
                ? [{ start: window.start, end: Math.min(block.start, window.end) }]
                : []),
              ...(block.end < window.end
                ? [{ start: Math.max(block.end, window.start), end: window.end }]
                : []),
            ],
      ),
    windows,
  );
}
function windowsFor(date: string, shifts: Shift[], timezone: string) {
  const weekday = DateTime.fromISO(date, { zone: timezone }).weekday % 7;
  return shifts
    .filter((shift) => shift.weekday === weekday)
    .flatMap((shift) => {
      const starts = wallTimeInstants(date, shift.startTime, timezone);
      const ends = wallTimeInstants(date, shift.endTime, timezone);
      // A shift spanning a repeated hour covers the entire repeated interval. Invalid boundaries close the shift.
      if (!starts.length || !ends.length) return [];
      return [{ start: +starts[0]!, end: +ends.at(-1)! }];
    });
}
export function getSlotsForDate(
  date: string,
  staff: StaffAvailability,
  rules: AvailabilityRules,
  now: Date,
): Slot[] {
  const day = DateTime.fromISO(date, { zone: rules.timezone });
  if (!day.isValid || day.toISODate() !== date) throw new ValidationError('Invalid date');
  const lastDate = DateTime.fromJSDate(now, { zone: rules.timezone })
    .startOf('day')
    .plus({ days: rules.maxAdvanceBookingDays })
    .toISODate()!;
  if (date > lastDate) return [];
  const free = subtract(windowsFor(date, staff.hours, rules.timezone), [
    ...windowsFor(date, staff.breaks, rules.timezone),
    ...staff.timeOff,
    ...staff.busy,
  ]);
  const slots: Slot[] = [];
  const seen = new Set<number>();
  const min = +now + rules.bookingLeadTimeMinutes * 60000;
  // Generate on the local wall-clock grid; retain both UTC instances of repeated wall times.
  for (let minute = 0; minute < 1440; minute += rules.slotIntervalMinutes) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    for (const instant of wallTimeInstants(date, time, rules.timezone)) {
      const start = +instant;
      if (start < min || seen.has(start)) continue;
      const end = start + staff.durationMinutes * 60000;
      const block = {
        start: start - staff.bufferBeforeMinutes * 60000,
        end: end + staff.bufferAfterMinutes * 60000,
      };
      if (!free.some((window) => block.start >= window.start && block.end <= window.end)) continue;
      seen.add(start);
      slots.push({
        startsAt: instant.toISOString(),
        endsAt: new Date(end).toISOString(),
        blockStartsAt: new Date(block.start).toISOString(),
        blockEndsAt: new Date(block.end).toISOString(),
        staffProfileId: staff.id,
        priceMinor: staff.priceMinor,
        durationMinutes: staff.durationMinutes,
        localDate: date,
      });
    }
  }
  return slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
export function chooseStaff(candidates: Slot[], staff: StaffAvailability[], turn: number): Slot {
  if (!candidates.length)
    throw new ConflictError(
      'SLOT_TAKEN',
      'This time is no longer available. Please choose another.',
    );
  const loads = new Map(
    staff.map((person) => [
      person.id,
      person.busy.reduce((sum, interval) => sum + interval.end - interval.start, 0),
    ]),
  );
  const leastBusy = Math.min(...candidates.map((slot) => loads.get(slot.staffProfileId) ?? 0));
  const tied = candidates
    .filter((slot) => (loads.get(slot.staffProfileId) ?? 0) === leastBusy)
    .sort((a, b) => a.staffProfileId.localeCompare(b.staffProfileId));
  return tied[((turn % tied.length) + tied.length) % tied.length]!;
}
export type AppointmentState = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
export function transition(from: AppointmentState, to: AppointmentState) {
  const allowed: Record<AppointmentState, AppointmentState[]> = {
    PENDING: ['CONFIRMED', 'CANCELLED'],
    CONFIRMED: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: [],
    NO_SHOW: [],
  };
  if (!allowed[from].includes(to))
    throw new ConflictError('INVALID_TRANSITION', `Cannot change ${from} to ${to}`);
  return to;
}
