import { assertStaffWritable } from '@bookwise/db';
import { transactionOptions } from '../../transactions.js';
import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { can, ForbiddenError, NotFoundError, ConflictError } from '@bookwise/shared';
import { equalToken } from '../auth/crypto.js';
import {
  loadDay,
  retryTransaction,
  invalidateBookings,
  hashToken,
  type BookingScope,
} from './service.js';
import { getSlotsForDate, chooseStaff, transition, type AppointmentState } from './engine.js';
type Appointment = Awaited<ReturnType<BookingScope['db']['appointment']['findFirstOrThrow']>>;
function authorize(
  scope: BookingScope,
  appointment: Appointment,
  action:
    | 'appointment:read'
    | 'appointment:cancel'
    | 'appointment:reschedule'
    | 'appointment:status',
  token?: string,
) {
  if (scope.actor && can(scope.actor, action, appointment)) return;
  if (
    action !== 'appointment:status' &&
    token &&
    equalToken(appointment.publicToken, hashToken(token))
  )
    return;
  throw new ForbiddenError();
}
export async function getAppointment(scope: BookingScope, id: string, token?: string) {
  const row = await scope.db.appointment.findUnique({ where: { id } });
  if (!row) throw new NotFoundError();
  authorize(scope, row, 'appointment:read', token);
  return row;
}
export async function cancelBooking(
  scope: BookingScope,
  id: string,
  reason: string,
  token?: string,
) {
  const row = await retryTransaction(() =>
    scope.db.$transaction(
      async (tx) => {
        const appointment = await tx.appointment.findUnique({ where: { id } });
        if (!appointment) throw new NotFoundError();
        authorize(scope, appointment, 'appointment:cancel', token);
        const tenant = await tx.tenant.findUnique({ where: { id: scope.tenantId } });
        if (!tenant) throw new NotFoundError();
        if (
          (!scope.actor || scope.actor.role === 'CUSTOMER') &&
          +appointment.startsAt - Date.now() < tenant.cancellationWindowHours * 3600000
        )
          throw new ForbiddenError();
        transition(appointment.status, 'CANCELLED');
        const row = await tx.appointment.update({
          where: { id },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelledBy: scope.actor?.id ?? null,
            cancellationReason: reason,
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'notifications',
            jobId: `cancelled-${id}`,
            payload: { kind: 'appointment', appointmentId: id, type: 'CANCELLATION' },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'maintenance',
            jobId: `remove-reminders-${id}`,
            payload: { kind: 'remove-reminders', appointmentId: id },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'webhooks',
            jobId: `cancel-event-${id}`,
            payload: { event: 'appointment.cancelled', appointmentId: id },
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: scope.tenantId,
            actorMembershipId: scope.actor?.id ?? null,
            action: 'appointment.cancelled',
            entityType: 'Appointment',
            entityId: id,
            metadata: { reason },
          },
        });
        return row;
      },
      { ...transactionOptions, isolationLevel: 'Serializable' },
    ),
  );
  await invalidateBookings(scope.tenantId);
  return row;
}
export async function rescheduleBooking(
  scope: BookingScope,
  id: string,
  startsAt: string,
  staffProfileId: string,
  token?: string,
) {
  const row = await retryTransaction(() =>
    scope.db.$transaction(
      async (tx) => {
        const appointment = await tx.appointment.findUnique({ where: { id } });
        if (!appointment) throw new NotFoundError();
        authorize(scope, appointment, 'appointment:reschedule', token);
        await assertStaffWritable(tx, scope.tenantId, appointment.staffProfileId);
        if (!['PENDING', 'CONFIRMED'].includes(appointment.status))
          throw new ConflictError('INVALID_TRANSITION', 'Only active bookings can be moved');
        const tenant = await tx.tenant.findUnique({ where: { id: scope.tenantId } });
        if (!tenant) throw new NotFoundError();
        if (
          (!scope.actor || scope.actor.role === 'CUSTOMER') &&
          +appointment.startsAt - Date.now() < tenant.cancellationWindowHours * 3600000
        )
          throw new ForbiddenError();
        if (scope.actor?.role === 'STAFF' && staffProfileId !== scope.actor.staffProfileId)
          throw new ForbiddenError();
        const date = DateTime.fromISO(startsAt).setZone(tenant.timezone).toISODate()!;
        const data = await loadDay(
          tx,
          scope.tenantId,
          appointment.serviceId,
          staffProfileId,
          date,
          id,
        );
        const candidates = data.staff
          .flatMap((staff) => getSlotsForDate(date, staff, tenant, new Date()))
          .filter((slot) => slot.startsAt === new Date(startsAt).toISOString());
        const slot = chooseStaff(candidates, data.staff, 0);
        const row = await tx.appointment.update({
          where: { id },
          data: {
            staffProfileId: slot.staffProfileId,
            startsAt: new Date(slot.startsAt),
            endsAt: new Date(slot.endsAt),
            blockStartsAt: new Date(slot.blockStartsAt),
            blockEndsAt: new Date(slot.blockEndsAt),
            durationMinutes: slot.durationMinutes,
          },
        });
        const eventId = randomUUID();
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'notifications',
            jobId: `reschedule-${eventId}`,
            payload: { kind: 'appointment', appointmentId: id, type: 'RESCHEDULE' },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'webhooks',
            jobId: `reschedule-event-${eventId}`,
            payload: { event: 'appointment.updated', appointmentId: id },
          },
        });
        return row;
      },
      { ...transactionOptions, isolationLevel: 'Serializable' },
    ),
  );
  await invalidateBookings(scope.tenantId);
  return row;
}
export async function changeStatus(scope: BookingScope, id: string, status: AppointmentState) {
  if (status === 'CANCELLED')
    throw new ConflictError('USE_CANCELLATION', 'Use cancellation and provide a reason');
  const row = await retryTransaction(() =>
    scope.db.$transaction(
      async (tx) => {
        const appointment = await tx.appointment.findUnique({ where: { id } });
        if (!appointment) throw new NotFoundError();
        authorize(scope, appointment, 'appointment:status');
        await assertStaffWritable(tx, scope.tenantId, appointment.staffProfileId);
        transition(appointment.status, status);
        const tenant = await tx.tenant.findUnique({ where: { id: scope.tenantId } });
        if (!tenant) throw new NotFoundError();
        const row = await tx.appointment.update({ where: { id }, data: { status } });
        if (status === 'COMPLETED' && tenant.autoInvoiceOnComplete) {
          const year = DateTime.now().setZone(tenant.timezone).year;
          // Atomic upsert's UPDATE holds the counter row lock until this transaction commits.
          const counter = await tx.invoiceCounter.upsert({
            where: { tenantId_year: { tenantId: scope.tenantId, year } },
            create: { tenantId: scope.tenantId, year, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
          });
          await tx.invoice.create({
            data: {
              tenantId: scope.tenantId,
              appointmentId: id,
              number: `INV-${year}-${String(counter.lastNumber).padStart(4, '0')}`,
              subtotalMinor: appointment.priceMinor,
              totalMinor: appointment.priceMinor,
              taxMinor: 0,
              currency: appointment.currency,
            },
          });
        }
        await tx.auditLog.create({
          data: {
            tenantId: scope.tenantId,
            actorMembershipId: scope.actor?.id ?? null,
            action: `appointment.${status.toLowerCase()}`,
            entityType: 'Appointment',
            entityId: id,
            metadata: { from: appointment.status, to: status },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'webhooks',
            jobId: `status-${randomUUID()}`,
            payload: {
              event: status === 'COMPLETED' ? 'appointment.completed' : 'appointment.updated',
              appointmentId: id,
            },
          },
        });
        return row;
      },
      { ...transactionOptions, isolationLevel: 'Serializable' },
    ),
  );
  await invalidateBookings(scope.tenantId);
  return row;
}
