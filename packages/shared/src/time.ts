import { DateTime } from 'luxon';
import { ValidationError } from './errors.js';
/** Nonexistent local times are omitted; repeated wall times yield both UTC instants. */
export function wallTimeInstants(date: string, time: string, zone: string): Date[] {
  const input = `${date}T${time}`;
  const local = DateTime.fromISO(input, { zone });
  if (!local.isValid || local.toFormat("yyyy-MM-dd'T'HH:mm") !== input) return [];
  return local
    .getPossibleOffsets()
    .map((value) => value.toUTC().toJSDate())
    .sort((a, b) => +a - +b);
}
export function localDayRange(date: string, zone: string) {
  const start = DateTime.fromISO(date, { zone }).startOf('day');
  if (!start.isValid) throw new ValidationError('Invalid local date or timezone');
  return { start: start.toUTC().toJSDate(), end: start.plus({ days: 1 }).toUTC().toJSDate() };
}
export function formatLocal(instant: Date, zone: string) {
  return DateTime.fromJSDate(instant).setZone(zone).toFormat('dd LLL yyyy, HH:mm ZZZZ');
}
