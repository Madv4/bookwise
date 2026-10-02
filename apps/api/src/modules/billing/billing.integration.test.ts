import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import supertest from 'supertest';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { DateTime } from 'luxon';
import {
  rawDb,
  getTenantDb,
  planAccess,
  requireFeature,
  assertWithinLimit,
  signGateway,
} from '@bookwise/db';
import {
  FREE_LIMITS,
  PRO_LIMITS,
  gatewayEventSchema,
  type Actor,
  type GatewayEvent,
} from '@bookwise/shared';
import { SimulatedGatewayProvider } from '../mock-gateway/provider.js';
import { applyBillingEvent } from './webhook.js';
import { enforceApiLimit } from './api-limit.js';
import { createApp } from '../../app.js';
import { appRouter } from '../../router.js';
import { env, redis } from '../../config.js';
import type { Context } from '../../trpc.js';
import { saveStaff, saveSchedule } from '../setup/service.js';
import { inviteStaff } from '../auth/invites.js';
import { createBooking } from '../booking/service.js';
import { deliverGatewayEvents, expireSubscriptions } from '../../../../worker/src/gateway.js';
const tenants: string[] = [];
const users: string[] = [];
let tenantId: string;
let actor: Actor;
let staffId: string;
let provider: SimulatedGatewayProvider;
const app = createApp();
beforeAll(async () => {
  for (const [key, limits] of [
    ['FREE', FREE_LIMITS],
    ['PRO', PRO_LIMITS],
  ] as const)
    await rawDb.plan.upsert({
      where: { key },
      create: { key, name: key, priceMinor: key === 'PRO' ? 99900 : 0, limits },
      update: {},
    });
});
beforeEach(async () => {
  // Fixtures deliberately use raw access to establish independent tenants and identities.
  tenantId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  staffId = randomUUID();
  tenants.push(tenantId);
  users.push(userId);
  await rawDb.tenant.create({
    data: {
      id: tenantId,
      slug: `billing-${tenantId}`,
      name: 'Billing fixture',
      businessType: 'OTHER',
      timezone: 'Asia/Kolkata',
      bookingLeadTimeMinutes: 0,
    },
  });
  await rawDb.user.create({ data: { id: userId, email: `${userId}@test.local`, name: 'Owner' } });
  await rawDb.membership.create({ data: { id: memberId, userId, tenantId, role: 'ADMIN' } });
  await rawDb.staffProfile.create({
    data: {
      id: staffId,
      tenantId,
      membershipId: memberId,
      displayName: 'Owner',
      createdAt: new Date('2020-01-01'),
    },
  });
  actor = { id: memberId, tenantId, role: 'ADMIN', isActive: true, staffProfileId: staffId };
  provider = new SimulatedGatewayProvider(getTenantDb(tenantId), tenantId);
});
afterAll(async () => {
  const where = { tenantId: { in: tenants } };
  await rawDb.outbox.deleteMany({ where });
  await rawDb.auditLog.deleteMany({ where });
  await rawDb.billingEvent.deleteMany({ where });
  await rawDb.gatewayEvent.deleteMany({ where });
  await rawDb.gatewayPayment.deleteMany({ where });
  await rawDb.gatewaySubscription.deleteMany({ where });
  await rawDb.subscription.deleteMany({ where });
  await rawDb.usageCounter.deleteMany({ where });
  await rawDb.appointment.deleteMany({ where });
  await rawDb.workingHours.deleteMany({ where });
  await rawDb.staffService.deleteMany({ where });
  await rawDb.staffProfile.deleteMany({ where });
  await rawDb.service.deleteMany({ where });
  await rawDb.authToken.deleteMany({ where });
  await rawDb.membership.deleteMany({ where });
  await rawDb.user.deleteMany({ where: { id: { in: users } } });
  await rawDb.tenant.deleteMany({ where: { id: { in: tenants } } });
  await rawDb.$disconnect();
  await redis.quit();
});
const events = async () =>
  (await rawDb.gatewayEvent.findMany({ where: { tenantId }, orderBy: { sequence: 'asc' } })).map(
    (row) => gatewayEventSchema.parse(row.payload),
  );
async function checkout() {
  const result = await provider.createSubscription();
  return { id: result.id, token: new URL(result.checkoutUrl).searchParams.get('token')! };
}
async function activate() {
  const input = await checkout();
  await provider.simulate(input.id, input.token, 'success');
  for (const event of await events()) await applyBillingEvent(event);
  return input;
}
function post(
  event: GatewayEvent,
  secret = env.GATEWAY_SECRET,
  timestamp = String(Math.floor(Date.now() / 1000)),
) {
  const body = JSON.stringify(event);
  return supertest(app)
    .post('/webhooks/billing')
    .set('Content-Type', 'application/json')
    .set('X-BookWise-Timestamp', timestamp)
    .set('X-BookWise-Signature', signGateway(body, timestamp, secret))
    .send(body);
}
it('rejects bad and stale raw-body signatures with 401 and no billing writes', async () => {
  const input = await checkout();
  await provider.simulate(input.id, input.token, 'success');
  const event = (await events())[0]!;
  expect((await post(event, 'wrong-secret')).status).toBe(401);
  expect(
    (await post(event, env.GATEWAY_SECRET, String(Math.floor(Date.now() / 1000) - 301))).status,
  ).toBe(401);
  expect((await supertest(app).post('/webhooks/billing').send(event)).status).toBe(401);
  expect(await rawDb.billingEvent.count({ where: { tenantId } })).toBe(0);
  expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('FREE');
});
it('rejects a correctly signed event whose tenant or subscription was substituted', async () => {
  const input = await checkout();
  await provider.simulate(input.id, input.token, 'success');
  const event = (await events())[0]!;
  expect((await post({ ...event, tenantId: randomUUID() })).status).toBe(404);
  expect((await post({ ...event, subscriptionId: randomUUID() })).status).toBe(404);
  expect(await rawDb.billingEvent.count({ where: { tenantId } })).toBe(0);
});
it('reuses pending checkout and records exactly one payment choice under eight concurrent retries', async () => {
  const input = await checkout();
  expect(await checkout()).toEqual(input);
  await Promise.all(
    Array.from({ length: 8 }, () => provider.simulate(input.id, input.token, 'success')),
  );
  expect(await checkout()).toEqual(input);
  await provider.simulate(input.id, input.token, 'cancel');
  expect(await rawDb.gatewayPayment.count({ where: { tenantId } })).toBe(1);
  expect(await rawDb.gatewayPayment.findFirst({ where: { tenantId } })).toMatchObject({
    status: 'SUCCEEDED',
    amountMinor: 99900,
  });
  expect(await events()).toHaveLength(2);
  expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('FREE');
});
it('replays concurrently as a no-op and ignores older complete snapshots', async () => {
  const input = await checkout();
  await provider.simulate(input.id, input.token, 'success');
  const [first, last] = await events();
  const results = await Promise.all(Array.from({ length: 8 }, () => post(last!)));
  expect(results.every((result) => result.status === 200)).toBe(true);
  expect(results.filter((result) => result.body.applied)).toHaveLength(1);
  expect((await post(first!)).body).toMatchObject({ applied: false });
  expect(await rawDb.billingEvent.count({ where: { tenantId } })).toBe(2);
  expect(await rawDb.auditLog.count({ where: { tenantId, action: 'subscription.updated' } })).toBe(
    1,
  );
  expect(await rawDb.subscription.findUnique({ where: { tenantId } })).toMatchObject({
    planKey: 'PRO',
    status: 'ACTIVE',
    lastGatewaySequence: 2,
  });
});
it.each(['decline', 'cancel'] as const)(
  '%s never grants PRO and a fresh checkout can succeed',
  async (choice) => {
    const input = await checkout();
    await provider.simulate(input.id, input.token, choice);
    for (const event of await events()) expect((await post(event)).status).toBe(200);
    expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('FREE');
    const next = await activate();
    expect(next.id).not.toBe(input.id);
    // A valid old event arriving after a new subscription cannot replace it.
    expect(
      (await post((await events()).find((event) => event.subscriptionId === input.id)!)).body
        .applied,
    ).toBe(false);
    expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('PRO');
  },
);
it('schedules cancellation, then expiry wins over late activation and failed-renewal events', async () => {
  const input = await activate();
  await provider.cancelSubscription(input.id);
  await provider.cancelSubscription(input.id);
  let all = await events();
  await applyBillingEvent(all.at(-1)!);
  expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('PRO');
  expect(await rawDb.subscription.findUnique({ where: { tenantId } })).toMatchObject({
    cancelAtPeriodEnd: true,
  });
  await provider.advance(input.id, 'fail', randomUUID());
  await provider.advance(input.id, 'expire', randomUUID());
  all = await events();
  await applyBillingEvent(all.at(-1)!);
  for (const event of all.slice(0, -1).reverse()) await applyBillingEvent(event);
  expect(await rawDb.subscription.findUnique({ where: { tenantId } })).toMatchObject({
    planKey: 'FREE',
    status: 'EXPIRED',
    lastGatewaySequence: 5,
  });
});
it('renews once per dev request and applies the failed-payment grace boundary', async () => {
  const input = await activate();
  const requestId = randomUUID();
  const initial = (await rawDb.subscription.findUniqueOrThrow({ where: { tenantId } }))
    .currentPeriodEnd;
  await provider.advance(input.id, 'renew', requestId);
  await provider.advance(input.id, 'renew', requestId);
  await applyBillingEvent((await events()).at(-1)!);
  expect(
    +(await rawDb.subscription.findUniqueOrThrow({ where: { tenantId } })).currentPeriodEnd,
  ).toBeGreaterThan(+initial);
  expect(await rawDb.gatewayPayment.count({ where: { tenantId, status: 'SUCCEEDED' } })).toBe(2);
  await provider.advance(input.id, 'fail', randomUUID());
  await applyBillingEvent((await events()).at(-1)!);
  expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('PRO');
  const sub = await rawDb.subscription.findUniqueOrThrow({ where: { tenantId } });
  expect(
    (
      await planAccess(
        getTenantDb(tenantId),
        tenantId,
        new Date(+sub.currentPeriodEnd + env.SUBSCRIPTION_GRACE_HOURS * 3600000 + 1),
      )
    ).key,
  ).toBe('FREE');
});
it('retains excess staff as read-only and enforces staff, monthly booking, exports and API limits after downgrade', async () => {
  const input = await activate();
  const userId = randomUUID();
  const memberId = randomUUID();
  const extra = randomUUID();
  users.push(userId);
  await rawDb.user.create({ data: { id: userId, email: `${userId}@test.local`, name: 'Extra' } });
  await rawDb.membership.create({ data: { id: memberId, tenantId, userId, role: 'STAFF' } });
  await rawDb.staffProfile.create({
    data: { id: extra, tenantId, membershipId: memberId, displayName: 'Extra' },
  });
  await provider.advance(input.id, 'expire', randomUUID());
  await applyBillingEvent((await events()).at(-1)!);
  const db = getTenantDb(tenantId);
  await expect(
    saveStaff(
      { db, actor },
      {
        id: extra,
        displayName: 'Changed',
        bio: null,
        color: '#123456',
        isBookable: true,
        canEditOwnHours: false,
      },
    ),
  ).rejects.toMatchObject({ code: 'PLAN_LIMIT' });
  await expect(
    saveSchedule({ db, actor }, { staffProfileId: extra, hours: [], breaks: [] }),
  ).rejects.toMatchObject({ code: 'PLAN_LIMIT' });
  await expect(
    inviteStaff(actor.id, tenantId, `${randomUUID()}@test.local`, 'New'),
  ).rejects.toMatchObject({ code: 'PLAN_LIMIT' });
  for (const feature of ['exports', 'api', 'webhooks', 'advancedAnalytics'] as const)
    await expect(requireFeature(db, tenantId, feature)).rejects.toMatchObject({
      code: 'PLAN_LIMIT',
    });
  await expect(assertWithinLimit(db, tenantId, 'appointments', 51)).rejects.toMatchObject({
    code: 'PLAN_LIMIT',
  });
  const service = await db.service.create({
    data: { tenantId, name: 'Fixture', durationMinutes: 30, priceMinor: 100 },
  });
  await db.staffService.create({
    data: { tenantId, staffProfileId: staffId, serviceId: service.id },
  });
  const day = DateTime.now().setZone('Asia/Kolkata').plus({ days: 5 }).startOf('day');
  await db.workingHours.create({
    data: {
      tenantId,
      staffProfileId: staffId,
      weekday: day.weekday % 7,
      startTime: '09:00',
      endTime: '17:00',
    },
  });
  const periodStart = DateTime.now().setZone('Asia/Kolkata').startOf('month').toJSDate();
  await db.usageCounter.create({
    data: { tenantId, metric: 'APPOINTMENTS_CREATED', periodStart, count: 50 },
  });
  await expect(
    createBooking(
      { db, tenantId },
      {
        serviceId: service.id,
        staffProfileId: staffId,
        startsAt: day.plus({ hours: 10 }).toISO()!,
        idempotencyKey: randomUUID(),
        guestName: 'Guest',
        guestEmail: 'guest@test.local',
      },
    ),
  ).rejects.toMatchObject({ code: 'PLAN_LIMIT' });
  expect(await db.appointment.count()).toBe(0);
  expect(
    (await db.usageCounter.findFirstOrThrow({ where: { metric: 'APPOINTMENTS_CREATED' } })).count,
  ).toBe(50);
  expect(await db.staffProfile.count()).toBe(2);
});
it('per-key Redis sliding window returns headers, counts accepted usage, and blocks FREE', async () => {
  await activate();
  const db = getTenantDb(tenantId);
  const keyId = randomUUID();
  const headers: Record<string, string | number | readonly string[]> = {};
  const res = {
    setHeader: (name: string, value: string | number | readonly string[]) => {
      headers[name] = value;
      return res;
    },
  };
  await enforceApiLimit(db, tenantId, keyId, res);
  expect(headers['X-RateLimit-Limit']).toBe(600);
  expect(headers['X-RateLimit-Remaining']).toBe(599);
  const score = Date.now();
  await redis.zadd(
    `api-rate:${tenantId}:${keyId}`,
    ...Array.from({ length: 599 }, (_, i) => [score, `fixture-${i}`]).flat(),
  );
  await expect(enforceApiLimit(db, tenantId, keyId, res)).rejects.toMatchObject({
    code: 'RATE_LIMIT',
    httpStatus: 429,
  });
  expect(headers['Retry-After']).toBeGreaterThan(0);
  expect(headers['X-RateLimit-Remaining']).toBe(0);
  await enforceApiLimit(db, tenantId, randomUUID(), res);
  expect(
    (await db.usageCounter.findFirstOrThrow({ where: { metric: 'API_REQUESTS' } })).count,
  ).toBe(2);
  await rawDb.subscription.update({ where: { tenantId }, data: { planKey: 'FREE' } });
  await expect(enforceApiLimit(db, tenantId, randomUUID(), res)).rejects.toMatchObject({
    code: 'PLAN_LIMIT',
  });
  await redis.del(`api-rate:${tenantId}:${keyId}`);
});
it('expires due cancellations without deleting staff or overwriting future subscriptions', async () => {
  await activate();
  await rawDb.subscription.update({
    where: { tenantId },
    data: { currentPeriodEnd: new Date(Date.now() - 1000), cancelAtPeriodEnd: true },
  });
  await expireSubscriptions(env.SUBSCRIPTION_GRACE_HOURS, tenantId);
  expect(await rawDb.subscription.findUnique({ where: { tenantId } })).toMatchObject({
    planKey: 'FREE',
    status: 'EXPIRED',
  });
  expect(await rawDb.staffProfile.count({ where: { tenantId } })).toBe(1);
});
it('delivers real BullMQ jobs with retry, duplicate and reversed event delivery over HTTP', async () => {
  const input = await checkout();
  await provider.simulate(input.id, input.token, 'success');
  const all = await events();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server port');
  const name = `billing-test-${randomUUID()}`;
  const url = new URL(env.REDIS_URL);
  const connection = {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: decodeURIComponent(url.password),
    db: Number(url.pathname.slice(1) || 0),
  };
  const queue = new Queue(name, { connection });
  const signals = new QueueEvents(name, { connection });
  let attempts = 0;
  const worker = new Worker(
    name,
    async (job) => {
      attempts++;
      if (attempts === 1) throw new Error('Injected transient delivery failure');
      await deliverGatewayEvents(job.data, {
        apiUrl: `http://127.0.0.1:${address.port}`,
        secret: env.GATEWAY_SECRET,
        duplicate: true,
        reverse: true,
      });
    },
    { connection },
  );
  try {
    await signals.waitUntilReady();
    const job = await queue.add(
      'deliver',
      { tenantId, eventIds: all.map((x) => x.id) },
      { attempts: 3, backoff: { type: 'fixed', delay: 20 } },
    );
    await job.waitUntilFinished(signals, 15000);
    expect(attempts).toBe(2);
    expect(await rawDb.billingEvent.count({ where: { tenantId } })).toBe(2);
    expect(
      await rawDb.auditLog.count({ where: { tenantId, action: 'subscription.updated' } }),
    ).toBe(1);
    expect(
      await rawDb.gatewayEvent.count({ where: { tenantId, deliveredAt: { not: null } } }),
    ).toBe(2);
    expect((await planAccess(getTenantDb(tenantId), tenantId)).key).toBe('PRO');
  } finally {
    await worker.close();
    await signals.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
it('every billing procedure denies staff and customers before reading or mutating', async () => {
  const inputs: Record<string, unknown> = {
    current: {},
    plans: { limit: 25 },
    history: { limit: 25 },
    startCheckout: {},
    checkout: { id: randomUUID(), token: 'x'.repeat(43) },
    checkoutAction: { id: randomUUID(), token: 'x'.repeat(43), action: 'success' },
    cancel: { id: randomUUID() },
    advance: { id: randomUUID(), scenario: 'renew', requestId: randomUUID() },
  };
  for (const role of ['STAFF', 'CUSTOMER'] as const) {
    const caller = appRouter.createCaller({
      identity: { userId: users.at(-1)!, actor: { ...actor, role } },
      ip: randomUUID(),
      requestId: randomUUID(),
      res: {},
    } as Context);
    for (const [name, input] of Object.entries(inputs))
      await expect(
        (caller.billing as unknown as Record<string, (input: unknown) => Promise<unknown>>)[name]!(
          input,
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  }
});
