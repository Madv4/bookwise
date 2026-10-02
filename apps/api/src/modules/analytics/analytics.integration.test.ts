import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import supertest from 'supertest';
import { parseString } from 'fast-csv';
import { rawDb, getTenantDb } from '@bookwise/db';
import { PRO_LIMITS, reportPreset, settingsInputSchema, type Actor } from '@bookwise/shared';
import { createApp } from '../../app.js';
import { appRouter } from '../../router.js';
import type { Context } from '../../trpc.js';
import { env, redis } from '../../config.js';
import { signSession } from '../auth/crypto.js';
import { recordPayment } from '../invoice/service.js';
import { cancelBooking } from '../booking/manage.js';
import { saveSchedule, saveSettings } from '../setup/service.js';
import { analyticsReport } from './service.js';
import { exportPaths } from './exports.js';

// Real isolated fixture tenants; no mocks replace PostgreSQL aggregation or Redis.
const tenants = [randomUUID(), randomUUID()];
const users = Array.from({ length: 6 }, () => randomUUID());
const members = Array.from({ length: 6 }, () => randomUUID());
const staff = [randomUUID(), randomUUID(), randomUUID()];
const services = [randomUUID(), randomUUID(), randomUUID()];
const appointments = Array.from({ length: 8 }, () => randomUUID());
const invoices = Array.from({ length: 6 }, () => randomUUID());
const actor: Actor = { id: members[0]!, tenantId: tenants[0]!, role: 'ADMIN', isActive: true };
const db = getTenantDb(actor.tenantId);
const filter = { from: '2026-01-05', to: '2026-01-06', currency: 'INR' };
const app = createApp();
const tokens: string[] = [];
function csv(text: string) {
  return new Promise<Record<string, string>[]>((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    parseString(text, { headers: true })
      .on('data', (row) => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}
const caller = (index: number, role: Actor['role']) =>
  appRouter.createCaller({
    identity: {
      userId: users[index]!,
      actor: { id: members[index]!, tenantId: tenants[0]!, role, isActive: true },
    },
    ip: `analytics-${randomUUID()}`,
    requestId: randomUUID(),
    res: {},
  } as Context);
beforeAll(async () => {
  for (let index = 0; index < 2; index++)
    await rawDb.tenant.create({
      data: {
        id: tenants[index]!,
        name: `Report tenant ${index ? 'B' : 'A'}`,
        slug: `report-${tenants[index]}`,
        businessType: 'OTHER',
        timezone: 'Asia/Kolkata',
      },
    });
  for (let index = 0; index < 6; index++) {
    const tenantId = tenants[index === 5 ? 1 : 0]!;
    const role = index === 0 || index === 5 ? 'ADMIN' : index <= 2 ? 'STAFF' : 'CUSTOMER';
    await rawDb.user.create({
      data: { id: users[index]!, name: `Person ${index}`, email: `${users[index]}@test.local` },
    });
    await rawDb.membership.create({
      data: { id: members[index]!, userId: users[index]!, tenantId, role },
    });
    tokens[index] = await signSession({ sub: users[index]!, tenantId, role }, env.AUTH_SECRET);
  }
  for (let index = 0; index < 3; index++) {
    const tenantId = tenants[index === 2 ? 1 : 0]!;
    await rawDb.staffProfile.create({
      data: {
        id: staff[index]!,
        tenantId,
        membershipId: members[index === 2 ? 5 : index + 1]!,
        displayName: `Staff ${index}`,
      },
    });
    await rawDb.service.create({
      data: {
        id: services[index]!,
        tenantId,
        name: `Service ${index}`,
        durationMinutes: 60,
        priceMinor: 10000,
      },
    });
    await rawDb.staffService.create({
      data: { tenantId, staffProfileId: staff[index]!, serviceId: services[index]! },
    });
    await rawDb.workingHours.createMany({
      data: [1, 2].map((weekday) => ({
        tenantId,
        staffProfileId: staff[index]!,
        weekday,
        startTime: '09:00',
        endTime: '12:00',
      })),
    });
  }
  await rawDb.breakTime.createMany({
    data: [1, 2].map((weekday) => ({
      tenantId: actor.tenantId,
      staffProfileId: staff[0]!,
      weekday,
      startTime: '10:30',
      endTime: '11:00',
    })),
  });
  await rawDb.timeOff.createMany({
    data: [
      {
        tenantId: actor.tenantId,
        staffProfileId: null,
        startsAt: new Date('2026-01-05T05:30Z'),
        endsAt: new Date('2026-01-05T06:30Z'),
      },
      {
        tenantId: actor.tenantId,
        staffProfileId: staff[0]!,
        startsAt: new Date('2026-01-06T05:30Z'),
        endsAt: new Date('2026-01-06T06:30Z'),
      },
    ],
  });
  const rows = [
    {
      id: appointments[0]!,
      startsAt: '2026-01-05T03:30Z',
      minutes: 60,
      status: 'COMPLETED' as const,
      price: 10000,
      person: 3,
      staffIndex: 0,
    },
    {
      id: appointments[1]!,
      startsAt: '2026-01-05T04:30Z',
      minutes: 30,
      status: 'NO_SHOW' as const,
      price: 20000,
      person: null,
      staffIndex: 0,
    },
    {
      id: appointments[2]!,
      startsAt: '2026-01-06T03:30Z',
      minutes: 30,
      status: 'CONFIRMED' as const,
      price: 30000,
      person: null,
      staffIndex: 0,
    },
    {
      id: appointments[3]!,
      startsAt: '2026-01-06T05:30Z',
      minutes: 30,
      status: 'CANCELLED' as const,
      price: 40000,
      person: null,
      staffIndex: 0,
    },
    {
      id: appointments[4]!,
      startsAt: '2026-01-06T03:30Z',
      minutes: 60,
      status: 'COMPLETED' as const,
      price: 50000,
      person: 4,
      staffIndex: 1,
    },
    {
      id: appointments[5]!,
      startsAt: '2026-01-04T03:30Z',
      minutes: 60,
      status: 'COMPLETED' as const,
      price: 7000,
      person: 3,
      staffIndex: 0,
    },
    {
      id: appointments[6]!,
      startsAt: '2026-01-06T06:30Z',
      minutes: 30,
      status: 'COMPLETED' as const,
      price: 90000,
      person: 3,
      staffIndex: 0,
    },
    {
      id: appointments[7]!,
      startsAt: '2026-01-05T03:30Z',
      minutes: 60,
      status: 'COMPLETED' as const,
      price: 999999,
      person: 5,
      staffIndex: 2,
    },
  ];
  for (const [index, row] of rows.entries())
    await rawDb.appointment.create({
      data: {
        id: row.id,
        tenantId: tenants[row.staffIndex === 2 ? 1 : 0]!,
        staffProfileId: staff[row.staffIndex]!,
        serviceId: services[row.staffIndex]!,
        serviceName: `Service ${row.staffIndex}`,
        startsAt: new Date(row.startsAt),
        blockStartsAt: new Date(row.startsAt),
        endsAt: new Date(Date.parse(row.startsAt) + row.minutes * 60000),
        blockEndsAt: new Date(Date.parse(row.startsAt) + row.minutes * 60000),
        durationMinutes: row.minutes,
        priceMinor: row.price,
        currency: index === 6 ? 'USD' : 'INR',
        status: row.status,
        customerMembershipId: row.person === null ? null : members[row.person]!,
        guestName: row.person === null ? '=2+3' : null,
        guestEmail: row.person === null ? 'new-guest@test.local' : null,
        privateNotes: 'PRIVATE_DO_NOT_EXPORT',
        publicToken: randomUUID(),
      },
    });
  const receipts = [
    { appointment: 0, amount: 11000, tax: 1000, paid: '2026-01-04T18:45Z' },
    { appointment: 4, amount: 50000, tax: 0, paid: '2026-01-06T18:29:59Z' },
    { appointment: 5, amount: 7000, tax: 0, paid: '2026-01-04T18:29:59Z' },
    { appointment: 3, amount: 40000, tax: 0, paid: '2026-01-06T18:30Z' },
    { appointment: 7, amount: 999999, tax: 0, paid: '2026-01-05T10:00Z' },
    { appointment: 2, amount: 30000, tax: 0, paid: null },
  ];
  for (const [index, row] of receipts.entries())
    await rawDb.invoice.create({
      data: {
        id: invoices[index]!,
        tenantId: tenants[row.appointment === 7 ? 1 : 0]!,
        appointmentId: appointments[row.appointment]!,
        number: `REPORT-${index}`,
        subtotalMinor: row.amount - row.tax,
        taxMinor: row.tax,
        totalMinor: row.amount,
        currency: 'INR',
        status: row.paid ? 'PAID' : 'ISSUED',
        paidAt: row.paid ? new Date(row.paid) : null,
        paymentMethod: row.paid ? 'CASH' : null,
      },
    });
  await rawDb.plan.upsert({
    where: { key: 'PRO' },
    create: { key: 'PRO', name: 'Pro', priceMinor: 100000, limits: PRO_LIMITS },
    update: {},
  });
  await rawDb.subscription.create({
    data: {
      tenantId: actor.tenantId,
      planKey: 'PRO',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date('2099-01-01'),
    },
  });
});
afterAll(async () => {
  const where = { tenantId: { in: tenants } };
  await rawDb.outbox.deleteMany({ where });
  await rawDb.auditLog.deleteMany({ where });
  await rawDb.invoice.deleteMany({ where });
  await rawDb.appointment.deleteMany({ where });
  await rawDb.subscription.deleteMany({ where });
  await rawDb.timeOff.deleteMany({ where });
  await rawDb.breakTime.deleteMany({ where });
  await rawDb.workingHours.deleteMany({ where });
  await rawDb.staffService.deleteMany({ where });
  await rawDb.staffProfile.deleteMany({ where });
  await rawDb.service.deleteMany({ where });
  await rawDb.membership.deleteMany({ where });
  await rawDb.user.deleteMany({ where: { id: { in: users } } });
  await rawDb.tenant.deleteMany({ where: { id: { in: tenants } } });
  for (const tenantId of tenants) {
    const keys = await redis.keys(`analytics:${tenantId}:*`);
    if (keys.length) await redis.del(...keys);
    await redis.del(`analytics-version:${tenantId}`, `availability-version:${tenantId}`);
  }
  await rawDb.$disconnect();
  redis.disconnect();
});
it('matches every hand-calculated KPI and chart, timezone boundaries and previous period', async () => {
  const report = await caller(0, 'ADMIN').analytics.report(filter);
  expect(report.current.kpis).toMatchObject({
    revenueMinor: 61000,
    appointments: 5,
    newCustomers: 2,
    returningCustomers: 1,
    averageBookingValueMinor: 27500,
  });
  expect(report.current.kpis.completionRate).toBeCloseTo(200 / 3);
  expect(report.current.kpis.noShowRate).toBeCloseTo(100 / 3);
  expect(report.current.revenueByDay).toEqual([
    { date: '2026-01-05', revenueMinor: 11000 },
    { date: '2026-01-06', revenueMinor: 50000 },
  ]);
  expect(report.previous).toMatchObject({
    from: '2026-01-03',
    to: '2026-01-04',
    kpis: {
      revenueMinor: 7000,
      appointments: 1,
      completionRate: 100,
      noShowRate: 0,
      newCustomers: 1,
      returningCustomers: 0,
      averageBookingValueMinor: 7000,
    },
  });
  expect(report.current.byStatus.map((row) => [row.status, row.count])).toEqual([
    ['PENDING', 0],
    ['CONFIRMED', 1],
    ['COMPLETED', 2],
    ['CANCELLED', 1],
    ['NO_SHOW', 1],
  ]);
  expect(report.current.heatmap.filter((row) => row.count)).toEqual([
    { weekday: 1, hour: 9, count: 1 },
    { weekday: 1, hour: 10, count: 1 },
    { weekday: 2, hour: 9, count: 2 },
  ]);
  expect(report.current.topServices.map((row) => [row.id, row.count])).toEqual([
    [services[0], 3],
    [services[1], 1],
  ]);
  expect(report.current.utilization[0]).toMatchObject({
    bookedMinutes: 120,
    availableMinutes: 180,
  });
  expect(report.current.utilization[0]!.percent).toBeCloseTo(200 / 3);
  expect(report.current.utilization[1]).toMatchObject({
    bookedMinutes: 60,
    availableMinutes: 300,
    percent: 20,
  });
  expect(JSON.stringify(report)).not.toContain(services[2]);
});
it('applies staff, service, status and currency filters consistently', async () => {
  const selected = await analyticsReport(db, actor, {
    ...filter,
    serviceId: services[0]!,
    staffProfileId: staff[0]!,
    status: 'NO_SHOW',
  });
  expect(selected.current.kpis).toMatchObject({
    appointments: 1,
    revenueMinor: 0,
    noShowRate: 100,
    averageBookingValueMinor: 20000,
  });
  expect(
    (await analyticsReport(db, actor, { ...filter, currency: 'USD' })).current.kpis.appointments,
  ).toBe(1);
  expect(
    (await analyticsReport(db, actor, { from: '2025-01-01', to: '2025-01-01' })).current.kpis
      .revenueMinor,
  ).toBe(0);
});
it.each([
  ['STAFF', 1],
  ['CUSTOMER', 3],
] as const)('denies %s both analytics and every export route', async (role, index) => {
  await expect(caller(index, role).analytics.report(filter)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  for (const path of exportPaths)
    expect(
      (await supertest(app).get(path).query(filter).set('Authorization', `Bearer ${tokens[index]}`))
        .status,
    ).toBe(403);
});
it.each(exportPaths)(
  '%s rejects unauthenticated, malformed and cross-tenant requests',
  async (path) => {
    expect((await supertest(app).get(path).query(filter)).status).toBe(401);
    for (const injected of [{ serviceId: services[2]! }, { staffProfileId: staff[2]! }])
      expect(
        (
          await supertest(app)
            .get(path)
            .query({ ...filter, ...injected })
            .set('Authorization', `Bearer ${tokens[0]}`)
        ).status,
      ).toBe(404);
    expect(
      (
        await supertest(app)
          .get(path)
          .query({ ...filter, tenantId: tenants[1] })
          .set('Authorization', `Bearer ${tokens[0]}`)
      ).status,
    ).toBe(400);
  },
);
it('exports only matching tenant rows and neutralizes spreadsheet formulas', async () => {
  const response = await supertest(app)
    .get('/exports/appointments.csv')
    .query(filter)
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  const rows = await csv(response.text);
  expect(rows).toHaveLength(5);
  expect(rows.some((row) => row.customer === "'=2+3")).toBe(true);
  expect(response.text).not.toContain('PRIVATE_DO_NOT_EXPORT');
  expect(response.text).not.toContain(appointments[7]);
  const selected = await supertest(app)
    .get('/exports/appointments.csv')
    .query({ ...filter, staffProfileId: staff[0], serviceId: services[0], status: 'NO_SHOW' })
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect((await csv(selected.text)).map((row) => row.id)).toEqual([appointments[1]]);
});
it('exports revenue matching the dashboard totals and a complete tenant-specific PDF', async () => {
  const response = await supertest(app)
    .get('/exports/revenue.csv')
    .query(filter)
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect(response.status).toBe(200);
  const rows = await csv(response.text);
  expect(rows).toHaveLength(2);
  expect(rows.reduce((sum, row) => sum + Number(row.total_minor), 0)).toBe(61000);
  expect(rows.map((row) => row.paid_date_local).sort()).toEqual(['2026-01-05', '2026-01-06']);
  const selected = await supertest(app)
    .get('/exports/revenue.csv')
    .query({ ...filter, staffProfileId: staff[1], serviceId: services[1], status: 'COMPLETED' })
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect((await csv(selected.text)).map((row) => row.invoice_id)).toEqual([invoices[1]]);
  const pdf = await supertest(app)
    .get('/exports/revenue.pdf')
    .query(filter)
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect(pdf.status).toBe(200);
  expect(pdf.headers['content-type']).toContain('application/pdf');
  expect(Buffer.isBuffer(pdf.body)).toBe(true);
  expect(pdf.body.subarray(0, 8).toString()).toMatch(/^%PDF-/);
  expect(pdf.body.toString('latin1')).toContain('Report tenant A');
  expect(pdf.body.toString('latin1')).not.toContain('Report tenant B');
  expect(pdf.body.subarray(-6).toString()).toContain('%%EOF');
});
it('streams both CSV exports across the 500-row page boundary without omissions', async () => {
  const ids = Array.from({ length: 501 }, () => randomUUID());
  await rawDb.appointment.createMany({
    data: ids.map((id) => ({
      id,
      customerMembershipId: members[3]!,
      tenantId: actor.tenantId,
      staffProfileId: staff[0]!,
      serviceId: services[0]!,
      startsAt: new Date('2026-02-01T04:00Z'),
      endsAt: new Date('2026-02-01T04:30Z'),
      blockStartsAt: new Date('2026-02-01T04:00Z'),
      blockEndsAt: new Date('2026-02-01T04:30Z'),
      status: 'COMPLETED',
      priceMinor: 100,
      durationMinutes: 30,
      publicToken: randomUUID(),
    })),
  });
  await rawDb.invoice.createMany({
    data: ids.map((id, index) => ({
      tenantId: actor.tenantId,
      appointmentId: id,
      number: `PAGE-${index}`,
      subtotalMinor: 100,
      totalMinor: 100,
      currency: 'INR',
      status: 'PAID',
      paidAt: new Date('2026-02-01T05:00Z'),
    })),
  });
  for (const path of ['/exports/appointments.csv', '/exports/revenue.csv']) {
    const response = await supertest(app)
      .get(path)
      .query({ from: '2026-02-01', to: '2026-02-01' })
      .set('Authorization', `Bearer ${tokens[0]}`);
    expect(response.status).toBe(200);
    const rows = await csv(response.text);
    expect(rows).toHaveLength(501);
    expect(new Set(rows.map((row) => row.id ?? row.appointment_id)).size).toBe(501);
  }
});
it('caches for five minutes and invalidates after booking, schedule and payment writes', async () => {
  const first = await analyticsReport(db, actor, filter);
  expect((await analyticsReport(db, actor, filter)).generatedAt).toBe(first.generatedAt);
  const keys = await redis.keys(`analytics:${actor.tenantId}:*`);
  expect(keys.length).toBeGreaterThan(0);
  for (const key of keys) {
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
  }
  await cancelBooking(
    { db, actor, tenantId: actor.tenantId },
    appointments[2]!,
    'Fixture cancellation',
  );
  expect(
    (await analyticsReport(db, actor, filter)).current.byStatus.find(
      (row) => row.status === 'CANCELLED',
    )!.count,
  ).toBe(2);
  await saveSchedule(
    { db, actor },
    {
      staffProfileId: staff[1]!,
      hours: [{ weekday: 2, startTime: '09:00', endTime: '10:00' }],
      breaks: [],
    },
  );
  expect(
    (await analyticsReport(db, actor, filter)).current.utilization.find(
      (row) => row.id === staff[1],
    )!.availableMinutes,
  ).toBe(60);
  const version = await redis.get(`analytics-version:${actor.tenantId}`);
  const today = reportPreset('today', 'Asia/Kolkata');
  expect((await analyticsReport(db, actor, today)).current.kpis.revenueMinor).toBe(0);
  await recordPayment(db, actor, { id: invoices[5]!, method: 'CASH' });
  expect(Number(await redis.get(`analytics-version:${actor.tenantId}`))).toBeGreaterThan(
    Number(version),
  );
  expect((await analyticsReport(db, actor, today)).current.kpis.revenueMinor).toBe(30000);
  const settings = settingsInputSchema
    .strip()
    .parse(await db.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } }));
  await saveSettings({ db, actor }, { ...settings, timezone: 'America/New_York' });
  const changedZone = await analyticsReport(db, actor, filter);
  expect(changedZone.timezone).toBe('America/New_York');
  expect(changedZone.current.kpis.revenueMinor).toBe(90000);
  await saveSettings({ db, actor }, settings);
});
it('denies exports after plan expiry', async () => {
  await rawDb.subscription.update({
    where: { tenantId: actor.tenantId },
    data: { currentPeriodEnd: new Date('2020-01-01') },
  });
  const response = await supertest(app)
    .get('/exports/revenue.csv')
    .query(filter)
    .set('Authorization', `Bearer ${tokens[0]}`);
  expect(response.status).toBe(403);
  expect(response.body.error.code).toBe('PLAN_LIMIT');
});
