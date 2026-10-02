import { DateTime } from 'luxon';
import { wallTimeInstants, ValidationError } from '@bookwise/shared';
import { subtract, type Interval, type Shift } from '../booking/engine.js';

export function reportRange(from: string, to: string, timezone: string) {
  const start = DateTime.fromISO(from, { zone: timezone }).startOf('day');
  const last = DateTime.fromISO(to, { zone: timezone }).startOf('day');
  if (!start.isValid || !last.isValid) throw new ValidationError('Invalid report date');
  const days =
    Math.round(
      DateTime.fromISO(to, { zone: 'UTC' }).diff(DateTime.fromISO(from, { zone: 'UTC' }), 'days')
        .days,
    ) + 1;
  return {
    from,
    to,
    start: start.toJSDate(),
    end: last.plus({ days: 1 }).toJSDate(),
    dates: Array.from({ length: days }, (_, index) => start.plus({ days: index }).toISODate()!),
    previous: {
      from: start.minus({ days }).toISODate()!,
      to: start.minus({ days: 1 }).toISODate()!,
    },
  };
}
export function union(intervals: Interval[]) {
  const result: Interval[] = [];
  for (const item of [...intervals].sort((a, b) => a.start - b.start)) {
    const previous = result.at(-1);
    if (previous && item.start <= previous.end) previous.end = Math.max(previous.end, item.end);
    else if (item.end > item.start) result.push({ ...item });
  }
  return result;
}
function shiftsOn(date: string, shifts: Shift[], timezone: string): Interval[] {
  const weekday = DateTime.fromISO(date, { zone: timezone }).weekday % 7;
  return shifts
    .filter((shift) => shift.weekday === weekday)
    .flatMap((shift) => {
      const starts = wallTimeInstants(date, shift.startTime, timezone),
        ends = wallTimeInstants(date, shift.endTime, timezone);
      return starts.length && ends.length ? [{ start: +starts[0]!, end: +ends.at(-1)! }] : [];
    });
}
export function utilization(
  dates: string[],
  timezone: string,
  hours: Shift[],
  breaks: Shift[],
  timeOff: Interval[],
  booked: Interval[],
) {
  const available = union(
    dates.flatMap((date) =>
      subtract(shiftsOn(date, hours, timezone), [...shiftsOn(date, breaks, timezone), ...timeOff]),
    ),
  );
  const occupied = union(booked);
  const availableMinutes = available.reduce(
    (sum, span) => sum + (span.end - span.start) / 60000,
    0,
  );
  const bookedMinutes = available.reduce(
    (sum, span) =>
      sum +
      occupied.reduce(
        (value, booking) =>
          value +
          Math.max(0, Math.min(span.end, booking.end) - Math.max(span.start, booking.start)) /
            60000,
        0,
      ),
    0,
  );
  return {
    bookedMinutes,
    availableMinutes,
    percent: availableMinutes ? (bookedMinutes / availableMinutes) * 100 : null,
  };
}
