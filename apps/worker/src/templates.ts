import { formatLocal } from '@bookwise/shared';
export function escapeHtml(value: string) { return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!); }
const icsEscape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
function fold(line: string) { const output: string[] = []; let part = ''; for (const char of line) { if (Buffer.byteLength(part + char, 'utf8') > 74) { output.push(part); part = ' '; } part += char; } output.push(part); return output.join('\r\n'); }
export function calendarFile(input: { id: string; title: string; startsAt: Date; endsAt: Date; description: string; now: Date }) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BookWise//Appointments//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${icsEscape(input.id)}@bookwise.local`, `DTSTAMP:${stamp(input.now)}`, `DTSTART:${stamp(input.startsAt)}`, `DTEND:${stamp(input.endsAt)}`, `SUMMARY:${icsEscape(input.title)}`, `DESCRIPTION:${icsEscape(input.description)}`, 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
export function appointmentEmail(input: { name: string; business: string; service: string; startsAt: Date; timezone: string; type: string; manageUrl: string }) {
  const title = input.type === 'CANCELLATION' ? 'Appointment cancelled' : input.type === 'RESCHEDULE' ? 'Appointment rescheduled' : input.type.startsWith('REMINDER') ? 'Your appointment is coming up' : 'Your appointment is booked';
  const text = `Hello ${input.name},\n\n${title}.\n${input.service} at ${input.business}\n${formatLocal(input.startsAt, input.timezone)}\n\nManage your booking: ${input.manageUrl}`;
  return { subject: `${title} · ${input.business}`, text, html: `<main style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#17313b"><p style="color:#0d9488;font-weight:bold">${escapeHtml(input.business)}</p><h1>${escapeHtml(title)}</h1><p>Hello ${escapeHtml(input.name)},</p><p>${escapeHtml(input.service)}</p><p>${escapeHtml(formatLocal(input.startsAt, input.timezone))}</p><p><a href="${escapeHtml(input.manageUrl)}">Manage your booking</a></p></main>` };
}
export function reminderSchedule(appointmentId: string, startsAt: Date, now: Date) {
  return ([['REMINDER_24H', 24], ['REMINDER_2H', 2]] as const).map(([type, hours]) => ({ type, jobId: `reminder-${appointmentId}-${type}`, delay: +startsAt - hours * 3600000 - +now })).filter(job => job.delay > 0);
}
