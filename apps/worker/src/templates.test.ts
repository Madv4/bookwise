import { expect, it } from 'vitest';
import { appointmentEmail, calendarFile, reminderSchedule } from './templates.js';
it('escapes untrusted HTML and renders dates in the tenant timezone', () => {
  const email = appointmentEmail({ name: '<script>bad</script>', business: 'A&B', service: '<b>Service</b>', startsAt: new Date('2026-10-10T09:00Z'), timezone: 'Asia/Kolkata', type: 'CONFIRMATION', manageUrl: 'http://localhost:3000/b/test' });
  expect(email.html).not.toContain('<script>'); expect(email.html).toContain('&lt;script&gt;'); expect(email.text).toContain('14:30');
});
it('escapes and folds UTC calendar attachments', () => {
  const ics = calendarFile({ id: 'test', title: 'Appointments, care; ' + 'अ'.repeat(60), description: 'First\nEND:VEVENT', startsAt: new Date('2026-10-10T09:00Z'), endsAt: new Date('2026-10-10T09:30Z'), now: new Date('2026-10-01T00:00Z') });
  expect(ics).toContain('DTSTART:20261010T090000Z'); expect(ics).toContain('First\\nEND:VEVENT');
  for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
});
it('uses deterministic reminder IDs and skips past reminders', () => {
  const start = new Date('2026-10-10T09:00Z');
  expect(reminderSchedule('a', start, new Date('2026-10-09T10:00Z'))).toEqual([{ type: 'REMINDER_2H', jobId: 'reminder-a-REMINDER_2H', delay: 21 * 3600000 }]);
  expect(reminderSchedule('a', start, new Date('2026-10-10T08:00Z'))).toEqual([]);
});
