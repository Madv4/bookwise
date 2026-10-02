import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, expect, it } from 'vitest';
import supertest from 'supertest';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { rawDb, signGateway } from '@bookwise/db';
import { PRO_LIMITS, apiScopes, type Actor } from '@bookwise/shared';
import { createApp } from '../../app.js';
import { appRouter } from '../../router.js';
import { env, redis } from '../../config.js';
import type { Context } from '../../trpc.js';
import { processWebhookJob } from '../../../../worker/src/webhooks.js';
import { createWebhookReceiver } from '../../../../../scripts/webhook-receiver.js';
const ids = (): [string, string] => [randomUUID(), randomUUID()];
const tenants = ids(),
  users = ids(),
  members = ids(),
  staff = ids(),
  services = ids(),
  appointments = ids();
const actors: Actor[] = tenants.map((tenantId, i) => ({
  id: members[i]!,
  tenantId,
  role: 'ADMIN',
  isActive: true,
  staffProfileId: staff[i]!,
}));
const app = createApp();
const day = DateTime.now().setZone('UTC').plus({ days: 10 }).startOf('day');
const caller = (index = 0, role: Actor['role'] = 'ADMIN') =>
  appRouter.createCaller({
    identity: { userId: users[index]!, actor: { ...actors[index]!, role } },
    ip: randomUUID(),
    requestId: randomUUID(),
    res: {},
  } as Context);
const key = (scopes: (typeof apiScopes)[number][] = [...apiScopes], index = 0) =>
  caller(index).apiKey.create({ name: 'Integration key', scopes });
const booking = (hour = 10) => ({
  serviceId: services[0]!,
  staffProfileId: staff[0]!,
  startsAt: day.plus({ hours: hour }).toISO()!,
  guestName: 'API guest',
  guestEmail: 'api-guest@test.local',
});
beforeAll(async () => {
  // Test fixtures use the raw client solely to establish two unrelated tenants.
  await rawDb.plan.upsert({
    where: { key: 'PRO' },
    create: { key: 'PRO', name: 'PRO', priceMinor: 99900, limits: PRO_LIMITS },
    update: {},
  });
  for (let i = 0; i < 2; i++) {
    const tenantId = tenants[i]!;
    await rawDb.tenant.create({
      data: {
        id: tenantId,
        slug: `developers-${tenantId}`,
        name: `Tenant ${i}`,
        businessType: 'OTHER',
        timezone: 'UTC',
        bookingLeadTimeMinutes: 0,
        cancellationWindowHours: 0,
        autoInvoiceOnComplete: false,
      },
    });
    await rawDb.user.create({
      data: { id: users[i]!, email: `${users[i]}@test.local`, name: 'Owner' },
    });
    await rawDb.membership.create({
      data: { id: members[i]!, tenantId, userId: users[i]!, role: 'ADMIN' },
    });
    await rawDb.staffProfile.create({
      data: { id: staff[i]!, tenantId, membershipId: members[i]!, displayName: 'Staff' },
    });
    await rawDb.service.create({
      data: {
        id: services[i]!,
        tenantId,
        name: 'Shared name',
        durationMinutes: 30,
        priceMinor: 12345,
      },
    });
    await rawDb.staffService.create({
      data: { tenantId, staffProfileId: staff[i]!, serviceId: services[i]! },
    });
    await rawDb.workingHours.createMany({
      data: Array.from({ length: 7 }, (_, weekday) => ({
        tenantId,
        staffProfileId: staff[i]!,
        weekday,
        startTime: '09:00',
        endTime: '17:00',
      })),
    });
    await rawDb.subscription.create({
      data: {
        tenantId,
        planKey: 'PRO',
        currentPeriodStart: new Date(),
        currentPeriodEnd: day.plus({ months: 1 }).toJSDate(),
      },
    });
    await rawDb.appointment.create({
      data: {
        id: appointments[i]!,
        tenantId,
        staffProfileId: staff[i]!,
        serviceId: services[i]!,
        startsAt: day.plus({ hours: 9 }).toJSDate(),
        endsAt: day.plus({ hours: 9, minutes: 30 }).toJSDate(),
        blockStartsAt: day.plus({ hours: 9 }).toJSDate(),
        blockEndsAt: day.plus({ hours: 9, minutes: 30 }).toJSDate(),
        priceMinor: 12345,
        durationMinutes: 30,
        guestName: `Tenant ${i} guest`,
        guestEmail: `guest-${i}@test.local`,
        privateNotes: 'Never expose this private note',
        publicToken: randomUUID(),
      },
    });
  }
});
afterAll(async () => {
  const where = { tenantId: { in: tenants } };
  await rawDb.outbox.deleteMany({ where });
  await rawDb.auditLog.deleteMany({ where });
  await rawDb.apiKey.deleteMany({ where });
  await rawDb.webhookDelivery.deleteMany({ where });
  await rawDb.webhookEndpoint.deleteMany({ where });
  await rawDb.appointment.deleteMany({ where });
  await rawDb.usageCounter.deleteMany({ where });
  await rawDb.subscription.deleteMany({ where });
  await rawDb.workingHours.deleteMany({ where });
  await rawDb.staffService.deleteMany({ where });
  await rawDb.staffProfile.deleteMany({ where });
  await rawDb.service.deleteMany({ where });
  await rawDb.membership.deleteMany({ where });
  await rawDb.user.deleteMany({ where: { id: { in: users } } });
  await rawDb.tenant.deleteMany({ where: { id: { in: tenants } } });
  await rawDb.$disconnect();
  await redis.quit();
});
it('shows API key once, stores only SHA-256, tracks use and rejects revocation', async () => {
  const created = await key(['services:read']);
  expect(created.key).toMatch(/^bw_[A-Za-z0-9_-]{43}$/);
  const stored = await rawDb.apiKey.findUniqueOrThrow({ where: { id: created.record.id } });
  expect(stored.keyHash).toBe(createHash('sha256').update(created.key).digest('hex'));
  expect(stored.prefix).toBe(created.key.slice(0, 12));
  const listed = JSON.stringify(await caller().apiKey.list({ limit: 100 }));
  expect(listed).not.toContain(created.key);
  expect(listed).not.toContain(stored.keyHash);
  expect(
    (await supertest(app).get('/v1/services').set('Authorization', `Bearer ${created.key}`)).status,
  ).toBe(200);
  expect(
    (await rawDb.apiKey.findUniqueOrThrow({ where: { id: stored.id } })).lastUsedAt,
  ).not.toBeNull();
  await caller().apiKey.revoke({ id: stored.id });
  expect(
    (await supertest(app).get('/v1/services').set('Authorization', `Bearer ${created.key}`)).status,
  ).toBe(401);
  expect((await supertest(app).get('/v1/services')).status).toBe(401);
});
it.each([
  ['get', '/v1/services', 'services:read'],
  ['get', '/v1/availability', 'availability:read'],
  ['get', '/v1/appointments', 'appointments:read'],
  ['post', '/v1/appointments', 'appointments:write'],
  ['patch', `/v1/appointments/${appointments[0]}`, 'appointments:write'],
] as const)('%s %s enforces its exact scope', async (method, path, required) => {
  const created = await key(apiScopes.filter((scope) => scope !== required));
  expect(
    (await supertest(app)[method](path).set('Authorization', `Bearer ${created.key}`).send({}))
      .status,
  ).toBe(403);
});
it('all /v1 data routes reject foreign IDs and lists never expose another tenant or persistence secrets', async () => {
  const created = await key();
  const auth = `Bearer ${created.key}`;
  const foreignRoutes = [
    supertest(app).get('/v1/services').query({ id: services[1] }),
    supertest(app).get('/v1/availability').query({
      serviceId: services[1],
      staffProfileId: staff[1],
      from: day.toISODate(),
      to: day.toISODate(),
    }),
    supertest(app).get('/v1/appointments').query({ id: appointments[1] }),
    supertest(app)
      .post('/v1/appointments')
      .set('Idempotency-Key', randomUUID())
      .send({ ...booking(), serviceId: services[1], staffProfileId: staff[1] }),
    supertest(app)
      .patch(`/v1/appointments/${appointments[1]}`)
      .send({ action: 'cancel', reason: 'Foreign' }),
  ];
  for (const request of foreignRoutes)
    expect((await request.set('Authorization', auth)).status).toBe(404);
  for (const path of ['/v1/services', '/v1/appointments']) {
    const response = await supertest(app).get(path).set('Authorization', auth);
    expect(response.status).toBe(200);
    expect(JSON.stringify(response.body)).not.toContain(services[1]);
    expect(JSON.stringify(response.body)).not.toContain(appointments[1]);
    expect(JSON.stringify(response.body)).not.toMatch(
      /publicToken|requestHash|privateNotes|Never expose/,
    );
  }
});
it('POST reuses booking idempotency and PATCH reuses rescheduling, transitions and cancellation', async () => {
  const created = await key();
  const auth = `Bearer ${created.key}`;
  const idempotency = randomUUID();
  const first = await supertest(app)
    .post('/v1/appointments')
    .set('Authorization', auth)
    .set('Idempotency-Key', idempotency)
    .send(booking());
  expect(first.status).toBe(201);
  const replay = await supertest(app)
    .post('/v1/appointments')
    .set('Authorization', auth)
    .set('Idempotency-Key', idempotency)
    .send(booking());
  expect(replay.status).toBe(201);
  expect(replay.body.id).toBe(first.body.id);
  expect(
    (
      await supertest(app)
        .post('/v1/appointments')
        .set('Authorization', auth)
        .set('Idempotency-Key', idempotency)
        .send(booking(11))
    ).status,
  ).toBe(409);
  expect(
    (await supertest(app).post('/v1/appointments').set('Authorization', auth).send(booking(11)))
      .status,
  ).toBe(400);
  const moved = await supertest(app)
    .patch(`/v1/appointments/${first.body.id}`)
    .set('Authorization', auth)
    .send({ action: 'reschedule', startsAt: booking(11).startsAt, staffProfileId: staff[0] });
  expect(moved.status).toBe(200);
  expect(moved.body.startsAt).toBe(booking(11).startsAt);
  const cancelled = await supertest(app)
    .patch(`/v1/appointments/${first.body.id}`)
    .set('Authorization', auth)
    .send({ action: 'cancel', reason: 'API test' });
  expect(cancelled.status).toBe(200);
  expect(cancelled.body.status).toBe('CANCELLED');
  expect(
    (
      await supertest(app)
        .patch(`/v1/appointments/${first.body.id}`)
        .set('Authorization', auth)
        .send({ action: 'status', status: 'COMPLETED' })
    ).status,
  ).toBe(409);
  expect(
    await rawDb.appointment.count({ where: { tenantId: tenants[0], idempotencyKey: idempotency } }),
  ).toBe(1);
});
it('REST parallel bookings retain exactly one winner and return SLOT_TAKEN to the loser', async () => {
  const created = await key();
  const results = await Promise.all(
    Array.from({ length: 2 }, () =>
      supertest(app)
        .post('/v1/appointments')
        .set('Authorization', `Bearer ${created.key}`)
        .set('Idempotency-Key', randomUUID())
        .send(booking(12)),
    ),
  );
  expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
  expect(results.find((x) => x.status === 409)!.body.error.code).toBe('SLOT_TAKEN');
});
it('returns real HTTP quota headers, counts accepted usage, isolates keys and blocks downgraded tenants', async () => {
  const created = await key(['services:read']);
  const before =
    (
      await rawDb.usageCounter.findFirst({
        where: { tenantId: tenants[0], metric: 'API_REQUESTS' },
      })
    )?.count ?? 0;
  const response = await supertest(app)
    .get('/v1/services')
    .set('Authorization', `Bearer ${created.key}`);
  expect(response.headers['x-ratelimit-limit']).toBe('600');
  expect(response.headers['x-ratelimit-remaining']).toBe('599');
  expect(Number(response.headers['x-ratelimit-reset'])).toBeGreaterThan(Date.now() / 1000);
  await redis.zadd(
    `api-rate:${tenants[0]}:${created.record.id}`,
    ...Array.from({ length: 599 }, (_, i) => [Date.now(), `fixture-${i}`]).flat(),
  );
  const limited = await supertest(app)
    .get('/v1/services')
    .set('Authorization', `Bearer ${created.key}`);
  expect(limited.status).toBe(429);
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  expect(limited.headers['x-ratelimit-remaining']).toBe('0');
  expect(
    (
      await rawDb.usageCounter.findFirstOrThrow({
        where: { tenantId: tenants[0], metric: 'API_REQUESTS' },
      })
    ).count,
  ).toBe(before + 1);
  const other = await key(['services:read']);
  expect(
    (await supertest(app).get('/v1/services').set('Authorization', `Bearer ${other.key}`)).status,
  ).toBe(200);
  await rawDb.subscription.update({ where: { tenantId: tenants[0]! }, data: { planKey: 'FREE' } });
  try {
    expect(
      (await supertest(app).get('/v1/services').set('Authorization', `Bearer ${other.key}`)).status,
    ).toBe(403);
    await expect(key()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  } finally {
    await rawDb.subscription.update({ where: { tenantId: tenants[0]! }, data: { planKey: 'PRO' } });
    await redis.del(`api-rate:${tenants[0]}:${created.record.id}`);
  }
});
it('serves generated OpenAPI and all documentation assets locally without credentials or tenant data', async () => {
  for (const path of [
    '/v1/docs',
    '/v1/openapi.json',
    '/v1/docs/swagger-ui.css',
    '/v1/docs/swagger-ui-bundle.js',
    '/v1/docs/init.js',
  ])
    expect((await supertest(app).get(path)).status).toBe(200);
  const spec = (await supertest(app).get('/v1/openapi.json')).body;
  expect(spec.openapi).toBe('3.0.3');
  expect(Object.keys(spec.paths)).toHaveLength(4);
  expect(spec.paths['/appointments'].post.parameters).toContainEqual(
    expect.objectContaining({ name: 'Idempotency-Key', required: true }),
  );
  expect(
    spec.paths['/appointments'].post.requestBody.content['application/json'].schema.required,
  ).toContain('guestEmail');
  const html = (await supertest(app).get('/v1/docs')).text;
  expect(html).not.toMatch(/(?:src|href)="https?:/);
  expect((await supertest(app).get('/v1/docs/init.js')).text).toContain('validatorUrl:null');
});
it('admin-only management rejects staff and customers for every new procedure', async () => {
  for (const role of ['STAFF', 'CUSTOMER'] as const) {
    const c = caller(0, role);
    for (const call of [
      () => c.apiKey.list({ limit: 25 }),
      () => c.apiKey.create({ name: 'Test', scopes: ['services:read'] }),
      () => c.apiKey.revoke({ id: services[0]! }),
      () => c.webhookEndpoint.list({ limit: 25 }),
      () =>
        c.webhookEndpoint.create({
          url: 'http://localhost:4010/events',
          events: ['appointment.created'],
        }),
      () => c.webhookEndpoint.setActive({ id: services[0]!, isActive: true }),
      () => c.webhookEndpoint.test({ id: services[0]!, event: 'appointment.created' }),
      () => c.webhookEndpoint.deliveries({ endpointId: services[0]!, limit: 25 }),
      () => c.webhookEndpoint.retry({ id: services[0]! }),
    ])
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  }
});
it('creates one-time signing secrets, validates destinations, disables endpoints and queues tests', async () => {
  const c = caller();
  await expect(
    c.webhookEndpoint.create({
      url: 'http://127.0.0.1:5432/events',
      events: ['appointment.created'],
    }),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const result = await c.webhookEndpoint.create({
    url: 'http://127.0.0.1:4010/events',
    events: ['appointment.created'],
  });
  expect(result.secret.length).toBeGreaterThanOrEqual(32);
  expect(JSON.stringify(await c.webhookEndpoint.list({ limit: 100 }))).not.toContain(result.secret);
  await c.webhookEndpoint.test({ id: result.record.id, event: 'appointment.created' });
  const log = await c.webhookEndpoint.deliveries({ endpointId: result.record.id, limit: 25 });
  expect(log.items).toHaveLength(1);
  expect(log.items[0]!.status).toBe('QUEUED');
  await expect(c.webhookEndpoint.retry({ id: log.items[0]!.id })).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  await c.webhookEndpoint.setActive({ id: result.record.id, isActive: false });
  await expect(
    c.webhookEndpoint.test({ id: result.record.id, event: 'appointment.created' }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
});
it('fanout replay creates one delivery per endpoint and subscription events contain scoped data', async () => {
  const c = caller(1);
  const endpoint = await c.webhookEndpoint.create({
    url: 'http://127.0.0.1:4010/events',
    events: ['appointment.created', 'subscription.updated'],
  });
  const job = {
    id: randomUUID(),
    data: { tenantId: tenants[1], event: 'appointment.created', appointmentId: appointments[1] },
    attemptsMade: 0,
    opts: { attempts: 8 },
  };
  await processWebhookJob(job);
  await processWebhookJob(job);
  expect(await rawDb.webhookDelivery.count({ where: { endpointId: endpoint.record.id } })).toBe(1);
  await processWebhookJob({
    ...job,
    id: randomUUID(),
    data: { tenantId: tenants[1], event: 'subscription.updated' },
  });
  const row = await rawDb.webhookDelivery.findFirstOrThrow({
    where: { endpointId: endpoint.record.id, event: 'subscription.updated' },
  });
  expect(row.payload).toMatchObject({ event: 'subscription.updated', data: { planKey: 'PRO' } });
  expect(JSON.stringify(row.payload)).not.toContain(tenants[0]);
  await c.webhookEndpoint.setActive({ id: endpoint.record.id, isActive: false });
});
it('real BullMQ retries and signed HTTP delivery succeed; exhaustion records eight attempts and allows manual retry', async () => {
  const secret = 'test-only-webhook-secret-at-least-32-bytes';
  const received: unknown[] = [];
  const receiver = createWebhookReceiver(secret, (event) => received.push(event), 2);
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const address = receiver.address();
  if (!address || typeof address === 'string') throw new Error('Missing address');
  const originalOrigins = process.env.WEBHOOK_ALLOWED_ORIGINS;
  process.env.WEBHOOK_ALLOWED_ORIGINS = `http://127.0.0.1:${address.port}`;
  const endpoint = await rawDb.webhookEndpoint.create({
    data: {
      tenantId: tenants[0]!,
      url: `http://127.0.0.1:${address.port}/events`,
      secret,
      events: ['appointment.created'],
    },
  });
  const name = `outgoing-${randomUUID()}`;
  const redisUrl = new URL(env.REDIS_URL);
  const connection = {
    host: redisUrl.hostname,
    port: Number(redisUrl.port || 6379),
    password: decodeURIComponent(redisUrl.password),
    db: Number(redisUrl.pathname.slice(1) || 0),
  };
  const queue = new Queue(name, { connection });
  const signals = new QueueEvents(name, { connection });
  const worker = new Worker(name, processWebhookJob, { connection });
  const makeDelivery = () =>
    rawDb.webhookDelivery.create({
      data: {
        tenantId: tenants[0]!,
        endpointId: endpoint.id,
        event: 'appointment.created',
        payload: { id: randomUUID(), event: 'appointment.created', data: {} },
      },
    });
  try {
    await signals.waitUntilReady();
    const delivery = await makeDelivery();
    const job = await queue.add(
      'deliver',
      { tenantId: tenants[0], deliveryId: delivery.id, event: 'appointment.created' },
      { attempts: 8, backoff: { type: 'exponential', delay: 10 } },
    );
    await job.waitUntilFinished(signals, 15000);
    expect(await rawDb.webhookDelivery.findUnique({ where: { id: delivery.id } })).toMatchObject({
      status: 'SENT',
      attempts: 3,
      lastResponseCode: 200,
      nextRetryAt: null,
    });
    expect(received).toHaveLength(1);
    await rawDb.webhookEndpoint.update({
      where: { id: endpoint.id },
      data: { secret: 'incorrect-signing-secret-at-least-32-bytes' },
    });
    const failing = await makeDelivery();
    const failedJob = await queue.add(
      'deliver',
      { tenantId: tenants[0], deliveryId: failing.id, event: 'appointment.created' },
      { attempts: 8, backoff: { type: 'exponential', delay: 5 } },
    );
    await expect(failedJob.waitUntilFinished(signals, 15000)).rejects.toThrow();
    expect(await rawDb.webhookDelivery.findUnique({ where: { id: failing.id } })).toMatchObject({
      status: 'FAILED',
      attempts: 8,
      lastResponseCode: 401,
      nextRetryAt: null,
    });
    await caller().webhookEndpoint.retry({ id: failing.id });
    expect(await rawDb.webhookDelivery.findUnique({ where: { id: failing.id } })).toMatchObject({
      status: 'QUEUED',
      attempts: 0,
    });
    await rawDb.webhookEndpoint.update({ where: { id: endpoint.id }, data: { secret } });
    const retried = await queue.add(
      'deliver',
      { tenantId: tenants[0], deliveryId: failing.id, event: 'appointment.created' },
      { attempts: 8, backoff: { type: 'exponential', delay: 5 } },
    );
    await retried.waitUntilFinished(signals, 15000);
    expect(await rawDb.webhookDelivery.findUnique({ where: { id: failing.id } })).toMatchObject({
      status: 'SENT',
      attempts: 1,
    });
    const body = JSON.stringify({ id: randomUUID(), event: 'appointment.created' });
    const ts = String(Math.floor(Date.now() / 1000));
    expect(
      (
        await supertest(receiver)
          .post('/events')
          .set('X-BookWise-Timestamp', ts)
          .set('X-BookWise-Signature', `sha256=${signGateway(body, ts, secret)}`)
          .send(body + ' ')
      ).status,
    ).toBe(401);
  } finally {
    if (originalOrigins === undefined) delete process.env.WEBHOOK_ALLOWED_ORIGINS;
    else process.env.WEBHOOK_ALLOWED_ORIGINS = originalOrigins;
    await worker.close();
    await signals.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
  }
});
