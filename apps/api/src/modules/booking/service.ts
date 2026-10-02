import { createHash, createHmac, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { Prisma, type TenantDb } from '@bookwise/db';
import {
  ConflictError,
  NotFoundError,
  PlanLimitError,
  ValidationError,
  planLimitsSchema,
  FREE_LIMITS,
  slotSchema,
  bookingInputSchema,
  type Actor,
  type availabilityInputSchema,
} from '@bookwise/shared';
import { z } from 'zod';
import { env, logger, redis } from '../../config.js';
import { getSlotsForDate, chooseStaff, type StaffAvailability } from './engine.js';
type Tx = Omit<TenantDb, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;
export type BookingScope = { db: TenantDb; tenantId: string; actor?: Actor | undefined };
export function manageToken(tenantId: string, appointmentId: string) {
  return createHmac('sha256', env.AUTH_SECRET)
    .update(`manage:${tenantId}:${appointmentId}`)
    .digest('base64url');
}
export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
export async function loadDay(
  db: Tx,
  tenantId: string,
  serviceId: string,
  staffProfileId: string,
  date: string,
  excludeAppointmentId?: string,
) {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant || tenant.deletedAt) throw new NotFoundError();
  const day = DateTime.fromISO(date, { zone: tenant.timezone });
  const start = day.startOf('day').toJSDate();
  const end = day.plus({ days: 1 }).startOf('day').toJSDate();
  const service = await db.service.findFirst({
    where: { id: serviceId, isActive: true, deletedAt: null },
  });
  if (!service) throw new NotFoundError();
  const assigned = await db.staffService.findMany({
    where: {
      serviceId,
      ...(staffProfileId === 'ANY' ? {} : { staffProfileId }),
      staff: { isBookable: true, deletedAt: null, membership: { isActive: true } },
    },
    include: { staff: { include: { hours: true, breaks: true } } },
  });
  if (!assigned.length && staffProfileId !== 'ANY') throw new NotFoundError();
  const ids = assigned.map((row) => row.staffProfileId);
  const [appointments, timeOff] = await Promise.all([
    db.appointment.findMany({
      where: {
        staffProfileId: { in: ids },
        status: { in: ['PENDING', 'CONFIRMED'] },
        blockStartsAt: { lt: end },
        blockEndsAt: { gt: start },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { staffProfileId: true, blockStartsAt: true, blockEndsAt: true },
    }),
    db.timeOff.findMany({
      where: {
        OR: [{ staffProfileId: null }, { staffProfileId: { in: ids } }],
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
    }),
  ]);
  const staff: StaffAvailability[] = assigned.map((row) => ({
    id: row.staffProfileId,
    durationMinutes: row.durationOverrideMinutes ?? service.durationMinutes,
    priceMinor: row.priceOverrideMinor ?? service.priceMinor,
    bufferBeforeMinutes: service.bufferBeforeMinutes,
    bufferAfterMinutes: service.bufferAfterMinutes,
    hours: row.staff.hours,
    breaks: row.staff.breaks,
    busy: appointments
      .filter((value) => value.staffProfileId === row.staffProfileId)
      .map((value) => ({ start: +value.blockStartsAt, end: +value.blockEndsAt })),
    timeOff: timeOff
      .filter((value) => !value.staffProfileId || value.staffProfileId === row.staffProfileId)
      .map((value) => ({ start: +value.startsAt, end: +value.endsAt })),
  }));
  return { tenant, service, staff };
}
export async function available(
  scope: BookingScope,
  input: z.infer<typeof availabilityInputSchema>,
) {
  const tenant = await scope.db.tenant.findUnique({ where: { id: scope.tenantId } });
  if (!tenant || tenant.deletedAt) throw new NotFoundError();
  let cacheKey: string | null = null;
  try {
    const version = (await redis.get(`availability-version:${scope.tenantId}`)) ?? '0';
    cacheKey = `slots:${scope.tenantId}:${version}:${input.serviceId}:${input.staffProfileId}:${input.from}:${input.to}`;
    const cached = await redis.get(cacheKey);
    if (cached)
      return z
        .array(slotSchema)
        .parse(JSON.parse(cached))
        .filter(
          (slot) => Date.parse(slot.startsAt) >= Date.now() + tenant.bookingLeadTimeMinutes * 60000,
        );
  } catch (err) {
    logger.warn({ err }, 'Availability cache unavailable');
  }
  const all = [];
  for (
    let date = DateTime.fromISO(input.from, { zone: 'UTC' });
    date.toISODate()! <= input.to;
    date = date.plus({ days: 1 })
  ) {
    const localDate = date.toISODate()!;
    const data = await loadDay(
      scope.db,
      scope.tenantId,
      input.serviceId,
      input.staffProfileId,
      localDate,
    );
    all.push(
      ...data.staff.flatMap((staff) => getSlotsForDate(localDate, staff, data.tenant, new Date())),
    );
  }
  const sorted = all.sort(
    (a, b) =>
      a.startsAt.localeCompare(b.startsAt) || a.staffProfileId.localeCompare(b.staffProfileId),
  );
  const result =
    input.staffProfileId === 'ANY'
      ? [...new Map(sorted.map((slot) => [slot.startsAt, slot])).values()]
      : sorted;
  if (cacheKey) {
    try {
      await redis.set(cacheKey, JSON.stringify(result), 'EX', 45);
    } catch (err) {
      logger.warn({ err }, 'Availability cache write failed');
    }
  }
  return result;
}
export async function retryTransaction<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof Error && /appointment_no_overlap|23P01/.test(error.message))
        throw new ConflictError(
          'SLOT_TAKEN',
          'This time is no longer available. Please choose another.',
        );
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' &&
        attempt < 2
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, 15 + Math.floor(Math.random() * 30) * (attempt + 1)),
        );
        continue;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2004' || error.code === 'P2034') &&
        /appointment_no_overlap|23P01|write conflict|deadlock/i.test(error.message)
      )
        throw new ConflictError(
          'SLOT_TAKEN',
          'This time is no longer available. Please choose another.',
        );
      throw error;
    }
  }
  throw new ConflictError('SLOT_TAKEN');
}
export async function invalidateBookings(tenantId: string) {
  try {
    await redis.incr(`availability-version:${tenantId}`);
    await redis.incr(`analytics-version:${tenantId}`);
  } catch (err) {
    logger.error({ err, tenantId }, 'Cache invalidation failed');
  }
}
export async function createBooking(
  scope: BookingScope,
  input: z.infer<typeof bookingInputSchema>,
) {
  input = bookingInputSchema.parse(input);
  if (scope.actor?.role !== 'CUSTOMER' && (!input.guestName || !input.guestEmail))
    throw new ValidationError('Please enter your name and email');
  if (scope.actor?.role === 'STAFF' && input.staffProfileId !== scope.actor.staffProfileId)
    throw new ValidationError('Staff can only book their own calendar');
  const requestHash = hashToken(JSON.stringify({ ...input, actor: scope.actor?.id ?? null }));
  const appointment = await retryTransaction(() =>
    scope.db.$transaction(
      async (tx) => {
        const existing = await tx.appointment.findUnique({
          where: {
            tenantId_idempotencyKey: {
              tenantId: scope.tenantId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (existing) {
          if (existing.requestHash !== requestHash)
            throw new ConflictError(
              'IDEMPOTENCY_CONFLICT',
              'This request key was already used for different details',
            );
          return existing;
        }
        const tenant = await tx.tenant.findUnique({ where: { id: scope.tenantId } });
        if (!tenant) throw new NotFoundError();
        const date = DateTime.fromISO(input.startsAt).setZone(tenant.timezone).toISODate()!;
        const data = await loadDay(tx, scope.tenantId, input.serviceId, input.staffProfileId, date);
        const target = new Date(input.startsAt).toISOString();
        const candidates = data.staff
          .flatMap((staff) => getSlotsForDate(date, staff, tenant, new Date()))
          .filter((slot) => slot.startsAt === target);
        const turn = await tx.appointment.count({
          where: {
            startsAt: {
              gte: DateTime.fromISO(date, { zone: tenant.timezone }).startOf('day').toJSDate(),
              lt: DateTime.fromISO(date, { zone: tenant.timezone })
                .plus({ days: 1 })
                .startOf('day')
                .toJSDate(),
            },
          },
        });
        const slot = chooseStaff(candidates, data.staff, turn);
        const subscription = await tx.subscription.findUnique({
          where: { tenantId: scope.tenantId },
          include: { plan: true },
        });
        const limits =
          subscription &&
          ['ACTIVE', 'TRIALING'].includes(subscription.status) &&
          +subscription.currentPeriodEnd > Date.now()
            ? planLimitsSchema.parse(subscription.plan.limits)
            : FREE_LIMITS;
        const periodStart = DateTime.now().setZone(tenant.timezone).startOf('month').toJSDate();
        const usage = await tx.usageCounter.upsert({
          where: {
            tenantId_metric_periodStart: {
              tenantId: scope.tenantId,
              metric: 'APPOINTMENTS_CREATED',
              periodStart,
            },
          },
          create: {
            tenantId: scope.tenantId,
            metric: 'APPOINTMENTS_CREATED',
            periodStart,
            count: 1,
          },
          update: { count: { increment: 1 } },
        });
        if (usage.count > limits.appointments) throw new PlanLimitError();
        const id = randomUUID();
        const row = await tx.appointment.create({
          data: {
            id,
            tenantId: scope.tenantId,
            staffProfileId: slot.staffProfileId,
            serviceId: input.serviceId,
            customerMembershipId: scope.actor?.role === 'CUSTOMER' ? scope.actor.id : null,
            guestName: input.guestName ?? null,
            guestEmail: input.guestEmail?.toLowerCase() ?? null,
            guestPhone: input.guestPhone ?? null,
            startsAt: new Date(slot.startsAt),
            endsAt: new Date(slot.endsAt),
            blockStartsAt: new Date(slot.blockStartsAt),
            blockEndsAt: new Date(slot.blockEndsAt),
            status: tenant.autoConfirm ? 'CONFIRMED' : 'PENDING',
            priceMinor: slot.priceMinor,
            currency: data.service.currency,
            serviceName: data.service.name,
            durationMinutes: slot.durationMinutes,
            notes: input.notes ?? null,
            publicToken: hashToken(manageToken(scope.tenantId, id)),
            idempotencyKey: input.idempotencyKey,
            requestHash,
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'notifications',
            jobId: `booking-${id}`,
            payload: { kind: 'appointment', appointmentId: id, type: 'CONFIRMATION' },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: scope.tenantId,
            queue: 'webhooks',
            jobId: `created-${id}`,
            payload: { event: 'appointment.created', appointmentId: id },
          },
        });
        return row;
      },
      { isolationLevel: 'Serializable' },
    ),
  );
  await invalidateBookings(scope.tenantId);
  return { appointment, manageToken: manageToken(scope.tenantId, appointment.id) };
}
