import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { rawDb, getTenantDb, signGateway } from '@bookwise/db';
import type { Actor } from '@bookwise/shared';
import { appRouter } from './router.js';
import { createApp } from './app.js';
import { redis } from './config.js';
import type { Context } from './trpc.js';
import { signSession } from './modules/auth/crypto.js';
import { env } from './config.js';
import { getInvoice, listInvoices, recordPayment } from './modules/invoice/service.js';
// Auth tests deliberately create identities across tenants using the unscoped fixture client.
const tenantIds = [randomUUID(), randomUUID()];
const userIds = [randomUUID(), randomUUID()];
const membershipIds = [randomUUID(), randomUUID()];
const services = [randomUUID(), randomUUID()];
const staffIds = [randomUUID(), randomUUID()];
const timeOffIds = [randomUUID(), randomUUID()];
const appointmentIds = [randomUUID(), randomUUID()];
const invoiceIds = [randomUUID(), randomUUID()];
const excludesOther = (result: unknown) =>
  expect(JSON.stringify(result)).not.toContain(tenantIds[1]);
const cases: Record<
  string,
  { input: unknown; expected?: string; inspect?: (result: unknown) => void }
> = {
  'apiKey.list': { input: { limit: 25 }, inspect: excludesOther },
  'apiKey.create': {
    input: { name: 'Foreign', scopes: ['services:read'], tenantId: tenantIds[1] },
    expected: 'BAD_REQUEST',
  },
  'apiKey.revoke': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'webhookEndpoint.list': { input: { limit: 25 }, inspect: excludesOther },
  'webhookEndpoint.create': {
    input: {
      url: 'http://localhost:4010/events',
      events: ['appointment.created'],
      tenantId: tenantIds[1],
    },
    expected: 'BAD_REQUEST',
  },
  'webhookEndpoint.setActive': {
    input: { id: services[1], isActive: false },
    expected: 'NOT_FOUND',
  },
  'webhookEndpoint.test': {
    input: { id: services[1], event: 'appointment.created' },
    expected: 'NOT_FOUND',
  },
  'webhookEndpoint.deliveries': {
    input: { endpointId: services[1], limit: 25 },
    expected: 'NOT_FOUND',
  },
  'webhookEndpoint.retry': { input: { id: timeOffIds[1] }, expected: 'NOT_FOUND' },
  'billing.current': { input: {}, inspect: excludesOther },
  'billing.plans': { input: { limit: 25 }, inspect: excludesOther },
  'billing.history': { input: { limit: 25 }, inspect: excludesOther },
  'billing.startCheckout': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'billing.checkout': { input: { id: services[1], token: 'x'.repeat(43) }, expected: 'NOT_FOUND' },
  'billing.checkoutAction': {
    input: { id: services[1], token: 'x'.repeat(43), action: 'success' },
    expected: 'NOT_FOUND',
  },
  'billing.cancel': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'billing.advance': {
    input: { id: services[1], scenario: 'renew', requestId: randomUUID() },
    expected: 'NOT_FOUND',
  },
  'analytics.report': {
    input: { from: '2026-01-05', to: '2026-01-06', serviceId: services[1] },
    expected: 'NOT_FOUND',
  },
  'invoice.list': {
    input: { limit: 25 },
    inspect: (result) => {
      excludesOther(result);
      expect(JSON.stringify(result)).not.toContain(invoiceIds[1]);
    },
  },
  'invoice.get': { input: { id: invoiceIds[1] }, expected: 'NOT_FOUND' },
  'invoice.recordPayment': { input: { id: invoiceIds[1], method: 'CASH' }, expected: 'NOT_FOUND' },
  'tenant.notifications': { input: { limit: 25 }, inspect: excludesOther },
  'tenant.unreadCount': { input: {}, inspect: (result) => expect(result).toEqual({ count: 0 }) },
  'tenant.readNotification': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'tenant.notificationLog': { input: { limit: 25 }, inspect: excludesOther },
  'tenant.retryNotification': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'tenant.public': {
    input: { slug: `isolation-${tenantIds[0]}` },
    inspect: (result) => expect(result).toMatchObject({ id: tenantIds[0] }),
  },
  'service.publicList': {
    input: { slug: `isolation-${tenantIds[0]}`, limit: 25 },
    inspect: excludesOther,
  },
  'staff.publicList': {
    input: { slug: `isolation-${tenantIds[0]}`, serviceId: services[1], limit: 25 },
    inspect: (result) => expect(result).toMatchObject({ items: [] }),
  },
  'availability.slots': {
    input: { serviceId: services[1], staffProfileId: 'ANY', from: '2026-10-20', to: '2026-10-20' },
    expected: 'NOT_FOUND',
  },
  'availability.publicSlots': {
    input: {
      slug: `isolation-${tenantIds[0]}`,
      search: {
        serviceId: services[1],
        staffProfileId: 'ANY',
        from: '2026-10-20',
        to: '2026-10-20',
      },
    },
    expected: 'NOT_FOUND',
  },
  'appointment.book': {
    input: {
      serviceId: services[1],
      staffProfileId: 'ANY',
      startsAt: '2026-10-20T09:00:00Z',
      idempotencyKey: randomUUID(),
      guestName: 'Test',
      guestEmail: 'test@test.local',
    },
    expected: 'NOT_FOUND',
  },
  'appointment.publicBook': {
    input: {
      slug: `isolation-${tenantIds[0]}`,
      booking: {
        serviceId: services[1],
        staffProfileId: 'ANY',
        startsAt: '2026-10-20T09:00:00Z',
        idempotencyKey: randomUUID(),
        guestName: 'Test',
        guestEmail: 'test@test.local',
      },
    },
    expected: 'NOT_FOUND',
  },
  'appointment.get': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'appointment.manage': {
    input: { slug: `isolation-${tenantIds[0]}`, id: services[1], token: randomUUID() },
    expected: 'NOT_FOUND',
  },
  'appointment.cancel': { input: { id: services[1], reason: 'Test' }, expected: 'NOT_FOUND' },
  'appointment.publicCancel': {
    input: {
      slug: `isolation-${tenantIds[0]}`,
      id: services[1],
      token: randomUUID(),
      reason: 'Test',
    },
    expected: 'NOT_FOUND',
  },
  'appointment.reschedule': {
    input: { id: services[1], staffProfileId: 'ANY', startsAt: '2026-10-20T09:00:00Z' },
    expected: 'NOT_FOUND',
  },
  'appointment.publicReschedule': {
    input: {
      slug: `isolation-${tenantIds[0]}`,
      id: services[1],
      token: randomUUID(),
      staffProfileId: 'ANY',
      startsAt: '2026-10-20T09:00:00Z',
    },
    expected: 'NOT_FOUND',
  },
  'appointment.status': { input: { id: services[1], status: 'COMPLETED' }, expected: 'NOT_FOUND' },
  'appointment.privateNote': { input: { id: services[1], note: 'Stolen' }, expected: 'NOT_FOUND' },
  'appointment.list': { input: { limit: 25 }, inspect: excludesOther },
  'service.list': { input: { limit: 25 }, inspect: excludesOther },
  'service.get': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'service.create': {
    input: { name: 'Cross tenant', durationMinutes: 30, priceMinor: 100, tenantId: tenantIds[1] },
    expected: 'BAD_REQUEST',
  },
  'service.update': {
    input: { id: services[1], name: 'Stolen', durationMinutes: 30, priceMinor: 100 },
    expected: 'NOT_FOUND',
  },
  'service.archive': { input: { id: services[1] }, expected: 'NOT_FOUND' },
  'staff.list': { input: { limit: 25 }, inspect: excludesOther },
  'staff.update': {
    input: {
      id: staffIds[1],
      displayName: 'Stolen',
      bio: null,
      color: '#123456',
      isBookable: true,
      canEditOwnHours: false,
    },
    expected: 'NOT_FOUND',
  },
  'staff.deactivate': { input: { id: staffIds[1] }, expected: 'NOT_FOUND' },
  'staff.assignService': {
    input: {
      staffProfileId: staffIds[1],
      serviceId: services[0],
      priceOverrideMinor: null,
      durationOverrideMinutes: null,
    },
    expected: 'NOT_FOUND',
  },
  'availability.schedule': { input: { staffProfileId: staffIds[1] }, expected: 'NOT_FOUND' },
  'availability.saveSchedule': {
    input: { staffProfileId: staffIds[1], hours: [], breaks: [] },
    expected: 'NOT_FOUND',
  },
  'availability.timeOff': { input: { limit: 25 }, inspect: excludesOther },
  'availability.addTimeOff': {
    input: {
      staffProfileId: staffIds[1],
      startsAt: '2026-11-01T09:00:00Z',
      endsAt: '2026-11-01T10:00:00Z',
    },
    expected: 'NOT_FOUND',
  },
  'availability.removeTimeOff': { input: { id: timeOffIds[1] }, expected: 'NOT_FOUND' },
  'tenant.settings': {
    input: {},
    inspect: (result) => expect(result).toMatchObject({ id: tenantIds[0] }),
  },
  'tenant.updateSettings': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'tenant.audit': { input: { limit: 25 }, inspect: excludesOther },
  'auth.customerSignup': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'auth.signup': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'auth.login': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'auth.requestToken': { input: { tenantId: tenantIds[1] }, expected: 'BAD_REQUEST' },
  'auth.consumeToken': {
    input: { token: randomUUID(), type: 'MAGIC_LINK' },
    expected: 'UNAUTHORIZED',
  },
  'auth.acceptInvite': {
    input: { token: randomUUID(), password: 'a-long-test-password' },
    expected: 'UNAUTHORIZED',
  },
  'auth.invite': {
    input: { email: 'invite@test.local', name: 'Other', tenantId: tenantIds[1] },
    expected: 'BAD_REQUEST',
  },
  'auth.switchTenant': { input: { tenantId: tenantIds[1] }, expected: 'NOT_FOUND' },
  'auth.memberships': {
    input: { limit: 25 },
    inspect: (result) => {
      expect(JSON.stringify(result)).toContain(tenantIds[0]);
      expect(JSON.stringify(result)).not.toContain(tenantIds[1]);
    },
  },
  'auth.me': {
    input: {},
    inspect: (result) => expect(result).toMatchObject({ tenantId: tenantIds[0] }),
  },
};
beforeAll(async () => {
  for (let index = 0; index < 2; index++) {
    const tenantId = tenantIds[index]!;
    const userId = userIds[index]!;
    await rawDb.tenant.create({
      data: {
        id: tenantId,
        slug: `isolation-${tenantId}`,
        name: 'Overlapping business name',
        businessType: 'OTHER',
      },
    });
    await rawDb.user.create({
      data: { id: userId, email: `${userId}@test.local`, name: 'Same name' },
    });
    await rawDb.membership.create({
      data: { id: membershipIds[index]!, userId, tenantId, role: 'ADMIN' },
    });
    await rawDb.service.create({
      data: {
        id: services[index]!,
        tenantId,
        name: 'Same service',
        durationMinutes: 30,
        priceMinor: 100,
      },
    });
    await rawDb.staffProfile.create({
      data: {
        id: staffIds[index]!,
        tenantId,
        membershipId: membershipIds[index]!,
        displayName: 'Same staff name',
      },
    });
    await rawDb.timeOff.create({
      data: {
        id: timeOffIds[index]!,
        tenantId,
        staffProfileId: staffIds[index]!,
        startsAt: new Date('2026-11-01T09:00Z'),
        endsAt: new Date('2026-11-01T10:00Z'),
      },
    });
    await rawDb.appointment.create({
      data: {
        id: appointmentIds[index]!,
        tenantId,
        staffProfileId: staffIds[index]!,
        serviceId: services[index]!,
        customerMembershipId: membershipIds[index]!,
        startsAt: new Date('2026-09-01T09:00Z'),
        endsAt: new Date('2026-09-01T09:30Z'),
        blockStartsAt: new Date('2026-09-01T09:00Z'),
        blockEndsAt: new Date('2026-09-01T09:30Z'),
        status: 'COMPLETED',
        priceMinor: 100,
        durationMinutes: 30,
        publicToken: randomUUID(),
      },
    });
    await rawDb.invoice.create({
      data: {
        id: invoiceIds[index]!,
        tenantId,
        appointmentId: appointmentIds[index]!,
        number: 'INV-2026-0001',
        subtotalMinor: 100,
        totalMinor: 100,
        currency: 'INR',
      },
    });
    await rawDb.apiKey.create({
      data: {
        id: services[index]!,
        tenantId,
        name: tenantId,
        prefix: 'bw_fixture',
        keyHash: randomUUID(),
        scopes: ['services:read'],
        createdByMembershipId: membershipIds[index]!,
      },
    });
    await rawDb.webhookEndpoint.create({
      data: {
        id: services[index]!,
        tenantId,
        url: 'http://localhost:4010/' + tenantId,
        secret: randomUUID(),
        events: ['appointment.created'],
      },
    });
    await rawDb.webhookDelivery.create({
      data: {
        id: timeOffIds[index]!,
        tenantId,
        endpointId: services[index]!,
        event: 'appointment.created',
        payload: {},
        status: 'FAILED',
        attempts: 8,
      },
    });
    await rawDb.gatewaySubscription.create({
      data: {
        id: services[index]!,
        tenantId,
        planKey: 'PRO',
        checkoutTokenHash: randomUUID(),
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 86400000),
      },
    });
    await rawDb.billingEvent.create({
      data: {
        tenantId,
        providerEventId: randomUUID(),
        type: `fixture.${tenantId}`,
        payload: {},
        processedAt: new Date(),
      },
    });
    await rawDb.auditLog.create({
      data: {
        tenantId,
        action: 'fixture.created',
        entityType: 'Tenant',
        entityId: tenantId,
        metadata: {},
      },
    });
  }
});
afterAll(async () => {
  await rawDb.webhookDelivery.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.webhookEndpoint.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.apiKey.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.billingEvent.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.gatewaySubscription.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.invoice.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.appointment.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.auditLog.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.timeOff.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.staffProfile.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.service.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.membership.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await rawDb.user.deleteMany({ where: { id: { in: userIds } } });
  await rawDb.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await rawDb.$disconnect();
  await redis.quit();
});
it('invoice download denies a foreign ID and streams the owning tenant PDF', async () => {
  const token = await signSession(
    { sub: userIds[0]!, tenantId: tenantIds[0]!, role: 'ADMIN' },
    env.AUTH_SECRET,
  );
  const app = createApp();
  const foreign = await supertest(app)
    .get(`/invoices/${invoiceIds[1]}/pdf`)
    .set('Authorization', `Bearer ${token}`);
  expect(foreign.status).toBe(404);
  const own = await supertest(app)
    .get(`/invoices/${invoiceIds[0]}/pdf`)
    .set('Authorization', `Bearer ${token}`);
  expect(own.status).toBe(200);
  expect(own.headers['content-type']).toContain('application/pdf');
  expect(own.headers['cache-control']).toContain('no-store');
});
it('enforces customer ownership and staff calendar scope on direct invoice service calls', async () => {
  const db = getTenantDb(tenantIds[0]!);
  const customer: Actor = {
    id: membershipIds[0]!,
    tenantId: tenantIds[0]!,
    role: 'CUSTOMER',
    isActive: true,
  };
  expect((await getInvoice(db, customer, invoiceIds[0]!)).id).toBe(invoiceIds[0]);
  const otherCustomer = { ...customer, id: randomUUID() };
  expect((await listInvoices(db, otherCustomer, { limit: 25 })).items).toEqual([]);
  await expect(getInvoice(db, otherCustomer, invoiceIds[0]!)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  await expect(
    recordPayment(db, customer, { id: invoiceIds[0]!, method: 'CASH' }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const staff: Actor = { ...customer, role: 'STAFF', staffProfileId: staffIds[0]! };
  await expect(getInvoice(db, staff, invoiceIds[0]!)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    recordPayment(
      db,
      { ...staff, staffProfileId: randomUUID() },
      { id: invoiceIds[0]!, method: 'CASH' },
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
it.each(['/exports/appointments.csv', '/exports/revenue.csv', '/exports/revenue.pdf'])(
  '%s rejects foreign report filters',
  async (path) => {
    const token = await signSession(
      { sub: userIds[0]!, tenantId: tenantIds[0]!, role: 'ADMIN' },
      env.AUTH_SECRET,
    );
    for (const filter of [{ serviceId: services[1] }, { staffProfileId: staffIds[1] }]) {
      const response = await supertest(createApp())
        .get(path)
        .query({ from: '2026-01-05', to: '2026-01-06', ...filter })
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  },
);
it('records one payment and one audit entry under concurrent retries', async () => {
  const actor: Actor = {
    id: membershipIds[0]!,
    tenantId: tenantIds[0]!,
    role: 'ADMIN',
    isActive: true,
  };
  const rows = await Promise.all(
    Array.from({ length: 8 }, () =>
      recordPayment(getTenantDb(actor.tenantId), actor, { id: invoiceIds[0]!, method: 'CASH' }),
    ),
  );
  expect(rows.every((row) => row.status === 'PAID')).toBe(true);
  expect(new Set(rows.map((row) => row.paidAt?.toISOString())).size).toBe(1);
  expect(
    await rawDb.auditLog.count({
      where: { tenantId: actor.tenantId, action: 'invoice.payment-recorded' },
    }),
  ).toBe(1);
  await expect(
    recordPayment(getTenantDb(actor.tenantId), actor, { id: invoiceIds[0]!, method: 'CARD' }),
  ).rejects.toMatchObject({ code: 'INVOICE_STATE' });
});
describe('enumerated procedure isolation', () => {
  const procedures = Object.keys(appRouter._def.procedures);
  it('requires a deliberate isolation fixture for every procedure', () =>
    expect(Object.keys(cases).sort()).toEqual(procedures.sort()));
  it.each(procedures)('%s rejects or excludes the second tenant', async (path) => {
    const testCase = cases[path];
    expect(testCase).toBeDefined();
    const actor: Actor = {
      id: membershipIds[0]!,
      tenantId: tenantIds[0]!,
      role: 'ADMIN',
      isActive: true,
    };
    const context = {
      identity: { userId: userIds[0]!, actor },
      ip: `test-${randomUUID()}`,
      requestId: randomUUID(),
      res: {},
    } as Context;
    const caller: unknown = appRouter.createCaller(context);
    let procedure = caller;
    for (const key of path.split('.')) procedure = (procedure as Record<string, unknown>)[key];
    const call = (procedure as (input: unknown) => Promise<unknown>)(testCase!.input);
    if (testCase!.expected) await expect(call).rejects.toMatchObject({ code: testCase!.expected });
    else testCase!.inspect?.(await call);
  });
});
it('rejects direct scoped read, update and delete', async () => {
  const db = getTenantDb(tenantIds[0]!);
  expect(await db.service.findUnique({ where: { id: services[1]! } })).toBeNull();
  await expect(
    db.service.update({ where: { id: services[1]! }, data: { name: 'Stolen' } }),
  ).rejects.toThrow();
  await expect(db.service.delete({ where: { id: services[1]! } })).rejects.toThrow();
  expect(await rawDb.service.findUnique({ where: { id: services[1]! } })).toMatchObject({
    name: 'Same service',
  });
});
it('health routes disclose no tenant records and unknown REST paths fail closed', async () => {
  const app = createApp();
  for (const path of ['/health', '/ready']) {
    const response = await supertest(app).get(path);
    expect(Object.keys(response.body)).toEqual(['status']);
  }
  const response = await supertest(app).get(`/v1/appointments/${services[1]}`);
  expect(response.status).toBe(404);
});

it('POST /webhooks/billing rejects cross-tenant substitution without writes', async () => {
  const before = await rawDb.billingEvent.count({ where: { tenantId: { in: tenantIds } } });
  const body = JSON.stringify({
    id: randomUUID(),
    tenantId: tenantIds[0],
    subscriptionId: services[1],
    type: 'subscription.activated',
    sequence: 1,
    planKey: 'PRO',
    status: 'ACTIVE',
    cancelAtPeriodEnd: false,
    currentPeriodStart: new Date().toISOString(),
    currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const result = await supertest(createApp())
    .post('/webhooks/billing')
    .set('Content-Type', 'application/json')
    .set('X-BookWise-Timestamp', timestamp)
    .set('X-BookWise-Signature', signGateway(body, timestamp, env.GATEWAY_SECRET))
    .send(body);
  expect(result.status).toBe(404);
  expect(await rawDb.billingEvent.count({ where: { tenantId: { in: tenantIds } } })).toBe(before);
});
