import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { rawDb, getTenantDb } from '@bookwise/db';
import { FREE_LIMITS } from '@bookwise/shared';
import { createBooking } from './service.js';
import { rescheduleBooking } from './manage.js';
import { redis } from '../../config.js';
// Real PostgreSQL fixtures intentionally bypass the service to establish isolated tenants.
const tenantId = randomUUID();
const userId = randomUUID();
const membershipId = randomUUID();
const staffId = randomUUID();
const serviceId = randomUUID();
const day = DateTime.now().setZone('UTC').plus({ days: 10 }).startOf('day');
const scope = { tenantId, db: getTenantDb(tenantId) };
const input = (hour = 9, key = randomUUID()) => ({
  serviceId,
  staffProfileId: staffId,
  startsAt: day.plus({ hours: hour }).toISO()!,
  idempotencyKey: key,
  guestName: 'Test guest',
  guestEmail: 'guest@test.local',
});
beforeAll(async () => {
  await rawDb.tenant.create({
    data: {
      id: tenantId,
      name: 'Booking test',
      slug: `booking-${tenantId}`,
      businessType: 'OTHER',
      timezone: 'UTC',
      bookingLeadTimeMinutes: 0,
      cancellationWindowHours: 0,
    },
  });
  await rawDb.user.create({ data: { id: userId, email: `${userId}@test.local`, name: 'Test' } });
  await rawDb.membership.create({ data: { id: membershipId, userId, tenantId, role: 'ADMIN' } });
  await rawDb.staffProfile.create({
    data: { id: staffId, tenantId, membershipId, displayName: 'Test staff' },
  });
  await rawDb.service.create({
    data: { id: serviceId, tenantId, name: 'Test service', durationMinutes: 30, priceMinor: 50000 },
  });
  await rawDb.staffService.create({ data: { tenantId, staffProfileId: staffId, serviceId } });
  await rawDb.workingHours.createMany({
    data: Array.from({ length: 7 }, (_value, weekday) => ({
      tenantId,
      staffProfileId: staffId,
      weekday,
      startTime: '09:00',
      endTime: '17:00',
    })),
  });
  await rawDb.plan.upsert({
    where: { key: 'FREE' },
    create: { key: 'FREE', name: 'Free', priceMinor: 0, limits: FREE_LIMITS },
    update: {},
  });
  await rawDb.subscription.create({
    data: {
      tenantId,
      planKey: 'FREE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: day.plus({ months: 1 }).toJSDate(),
    },
  });
});
beforeEach(async () => {
  await rawDb.outbox.deleteMany({ where: { tenantId } });
  await rawDb.appointment.deleteMany({ where: { tenantId } });
  await rawDb.usageCounter.deleteMany({ where: { tenantId } });
});
afterAll(async () => {
  await rawDb.outbox.deleteMany({ where: { tenantId } });
  await rawDb.auditLog.deleteMany({ where: { tenantId } });
  await rawDb.appointment.deleteMany({ where: { tenantId } });
  await rawDb.usageCounter.deleteMany({ where: { tenantId } });
  await rawDb.subscription.deleteMany({ where: { tenantId } });
  await rawDb.workingHours.deleteMany({ where: { tenantId } });
  await rawDb.staffService.deleteMany({ where: { tenantId } });
  await rawDb.staffProfile.deleteMany({ where: { tenantId } });
  await rawDb.service.deleteMany({ where: { tenantId } });
  await rawDb.membership.deleteMany({ where: { tenantId } });
  await rawDb.user.deleteMany({ where: { id: userId } });
  await rawDb.tenant.deleteMany({ where: { id: tenantId } });
  await rawDb.$disconnect();
  redis.disconnect();
});
it('returns exactly one booking and nineteen SLOT_TAKEN errors for 20 contenders', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () => createBooking(scope, input())),
  );
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  const failures = results.filter((result) => result.status === 'rejected');
  expect(failures).toHaveLength(19);
  for (const failure of failures) expect(failure.reason).toMatchObject({ code: 'SLOT_TAKEN' });
  expect(await rawDb.appointment.count({ where: { tenantId } })).toBe(1);
  expect(await rawDb.outbox.count({ where: { tenantId } })).toBe(2);
});
it('replays a request without charging usage twice or creating more outbox jobs', async () => {
  const data = input();
  const first = await createBooking(scope, data);
  const second = await createBooking(scope, data);
  expect(second.appointment.id).toBe(first.appointment.id);
  expect(second.manageToken).toBe(first.manageToken);
  expect((await rawDb.usageCounter.findFirst({ where: { tenantId } }))?.count).toBe(1);
  expect(await rawDb.outbox.count({ where: { tenantId } })).toBe(2);
});
it('leaves the original appointment unchanged on a failed reschedule', async () => {
  const first = await createBooking(scope, input(9));
  await createBooking(scope, input(10));
  await expect(
    rescheduleBooking(scope, first.appointment.id, input(10).startsAt, staffId, first.manageToken),
  ).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
  expect(
    (await rawDb.appointment.findUnique({ where: { id: first.appointment.id } }))?.startsAt,
  ).toEqual(first.appointment.startsAt);
});
it('rolls back the booking and outbox when the plan limit is exhausted', async () => {
  const periodStart = DateTime.now().setZone('UTC').startOf('month').toJSDate();
  await rawDb.usageCounter.create({
    data: { tenantId, metric: 'APPOINTMENTS_CREATED', periodStart, count: 50 },
  });
  await expect(createBooking(scope, input())).rejects.toMatchObject({ code: 'PLAN_LIMIT' });
  expect(await rawDb.appointment.count({ where: { tenantId } })).toBe(0);
  expect(await rawDb.outbox.count({ where: { tenantId } })).toBe(0);
});
